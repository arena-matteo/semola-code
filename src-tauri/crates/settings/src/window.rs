//! Size and place of the main window (m1-remember-session, THINK decisions 1 to 6):
//! `<data>/window.json`, one for the app. Rust alone writes and reads it. No window here: the
//! gateway tells what it sees, and gets back what to keep and how to open the next one.
//!
//! Lengths are logical pixels. A place is the one of the window divided by the scale of its screen,
//! and the screens are measured in the same way.

use semola_core::fsutil::atomic_write;
use semola_core::ipc_error::IpcError;
use semola_core::scope::WINDOW_FILE;
use serde_json::{json, Value};
use std::fs;
use std::io::{self, Read};
use std::path::Path;

/// A larger file is not one of ours.
const MAX_WINDOW_BYTES: u64 = 4 * 1024;
/// No screen is larger; a number beyond it is a damaged file.
const MAX_LENGTH: f64 = 100_000.0;
/// The part of the window that must be on a screen to move it: this high, from its top.
const TITLE_HEIGHT: f64 = 30.0;
/// And this wide.
const TITLE_WIDTH: f64 = 120.0;
/// Windows counts an invisible border in the place of a window: its top may be this much out.
const BORDER: f64 = 10.0;

/// What is remembered: the normal window, also while it is maximized.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct WindowState {
    pub width: f64,
    pub height: f64,
    /// None: the system chooses (nothing known yet, or Wayland).
    pub place: Option<(f64, f64)>,
    pub maximized: bool,
}

/// The part of a screen a window may use.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Screen {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

/// What the window is now.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Seen {
    Normal {
        width: f64,
        height: f64,
        place: Option<(f64, f64)>,
    },
    Maximized,
    /// Minimized or full screen: neither is remembered.
    Hidden,
}

fn length(json: &Value, name: &str) -> Option<f64> {
    let value = json.get(name)?.as_f64()?;
    (value.abs() <= MAX_LENGTH).then_some(value)
}

/// The window of the last time, with the reason when there is none (for the log).
pub fn read_window(data_dir: &Path) -> Result<WindowState, &'static str> {
    let file = match fs::File::open(data_dir.join(WINDOW_FILE)) {
        Ok(file) => file,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Err("missing"),
        Err(_) => return Err("unreadable"),
    };
    let mut bytes = Vec::new();
    if file
        .take(MAX_WINDOW_BYTES + 1)
        .read_to_end(&mut bytes)
        .is_err()
    {
        return Err("unreadable");
    }
    if bytes.len() as u64 > MAX_WINDOW_BYTES {
        return Err("damaged");
    }
    let json: Value = serde_json::from_slice(&bytes).map_err(|_| "damaged")?;
    let (width, height) = length(&json, "width")
        .zip(length(&json, "height"))
        .filter(|(width, height)| *width > 0.0 && *height > 0.0)
        .ok_or("damaged")?;
    Ok(WindowState {
        width,
        height,
        place: length(&json, "x").zip(length(&json, "y")),
        maximized: json.get("maximized") == Some(&Value::Bool(true)),
    })
}

pub fn write_window(data_dir: &Path, state: &WindowState) -> Result<(), IpcError> {
    let mut json = json!({
        "version": 1,
        "width": state.width.round(),
        "height": state.height.round(),
        "maximized": state.maximized,
    });
    if let Some((x, y)) = state.place {
        json["x"] = x.round().into();
        json["y"] = y.round().into();
    }
    let path = data_dir.join(WINDOW_FILE);
    atomic_write(&path, format!("{json:#}\n").as_bytes()).map_err(|e| IpcError::from_io(&e, &path))
}

impl Screen {
    /// Whether the user can take a window of this width, here, by its title bar.
    fn holds_title(&self, (x, y): (f64, f64), width: f64) -> bool {
        let shown = (x + width).min(self.x + self.width) - x.max(self.x);
        shown >= TITLE_WIDTH.min(width)
            && y >= self.y - BORDER
            && y + TITLE_HEIGHT <= self.y + self.height
    }
}

/// The window to open: the remembered one, never larger than its screen nor smaller than `least`,
/// and in its place only when its title bar is on a screen that is connected now. `screens` has the
/// main one first.
pub fn fit(saved: WindowState, screens: &[Screen], least: (f64, f64)) -> WindowState {
    let place = saved.place;
    let home = place.and_then(|at| screens.iter().find(|s| s.holds_title(at, saved.width)));
    let room = home.or(screens.first());
    let within = |value: f64, least: f64, most: Option<f64>| {
        value.min(most.unwrap_or(value)).max(least).round()
    };
    WindowState {
        width: within(saved.width, least.0, room.map(|s| s.width)),
        height: within(saved.height, least.1, room.map(|s| s.height)),
        place: place.filter(|_| home.is_some()),
        maximized: saved.maximized,
    }
}

/// Follows the window. While it becomes maximized or full screen the system may tell its new size
/// before its new state: a size counts only once the window has been still for a moment, and until
/// then the one of before is kept.
#[derive(Debug)]
pub struct Tracker {
    still: WindowState,
    latest: WindowState,
    saved: Option<WindowState>,
}

impl Tracker {
    /// `opened` is the window as it was made; `saved` what the file holds.
    pub fn new(opened: WindowState, saved: Option<WindowState>) -> Self {
        Tracker {
            still: opened,
            latest: opened,
            saved,
        }
    }

    /// The window moved, or changed its size or state.
    pub fn see(&mut self, seen: Seen) {
        self.latest = match seen {
            Seen::Normal {
                width,
                height,
                place,
            } => WindowState {
                width,
                height,
                place,
                maximized: false,
            },
            Seen::Maximized => WindowState {
                maximized: true,
                ..self.still
            },
            Seen::Hidden => self.still,
        };
    }

    /// The window has been still for a moment, and this is what it is.
    pub fn settle(&mut self, seen: Seen) {
        self.see(seen);
        self.still = self.latest;
    }

    /// What is to be written, if anything; it counts as written from now on.
    pub fn take_unsaved(&mut self) -> Option<WindowState> {
        let changed = self.saved != Some(self.latest);
        self.saved = Some(self.latest);
        changed.then_some(self.latest)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use semola_core::data_dir::test_support::TempDir;

    const LEAST: (f64, f64) = (640.0, 400.0);
    const MAIN: Screen = Screen {
        x: 0.0,
        y: 25.0,
        width: 1440.0,
        height: 875.0,
    };
    const RIGHT: Screen = Screen {
        x: 1440.0,
        y: 0.0,
        width: 1920.0,
        height: 1080.0,
    };

    fn state(width: f64, height: f64, place: Option<(f64, f64)>) -> WindowState {
        WindowState {
            width,
            height,
            place,
            maximized: false,
        }
    }

    fn normal(width: f64, height: f64, at: (f64, f64)) -> Seen {
        Seen::Normal {
            width,
            height,
            place: Some(at),
        }
    }

    #[test]
    fn window_round_trip_with_and_without_a_place() {
        let tmp = TempDir::new("window-round");
        assert_eq!(read_window(tmp.path()), Err("missing"));
        for saved in [
            state(900.0, 700.0, Some((-1200.0, 40.0))),
            WindowState {
                maximized: true,
                ..state(800.0, 600.0, None)
            },
        ] {
            write_window(tmp.path(), &saved).unwrap();
            assert_eq!(read_window(tmp.path()), Ok(saved));
        }
        assert_eq!(fs::read_dir(tmp.path()).unwrap().count(), 1);
    }

    #[test]
    fn window_damaged_files_are_no_window() {
        let tmp = TempDir::new("window-damaged");
        let path = tmp.path().join(WINDOW_FILE);
        let large = format!(r#"{{"width":900,"height":700,"x":"{}"}}"#, "x".repeat(5000));
        for text in [
            "",
            "[]",
            "{}",
            r#"{"width": 900}"#,
            r#"{"width": "900", "height": 700}"#,
            r#"{"width": 0, "height": 700}"#,
            r#"{"width": -5, "height": 700}"#,
            r#"{"width": 1e300, "height": 700}"#,
            large.as_str(),
        ] {
            fs::write(&path, text).unwrap();
            assert_eq!(read_window(tmp.path()), Err("damaged"), "{text:.60}");
        }
        // A wrong place or state is dropped alone.
        let text = r#"{"width": 900, "height": 700, "x": 5, "y": null, "maximized": "yes"}"#;
        fs::write(&path, text).unwrap();
        assert_eq!(read_window(tmp.path()), Ok(state(900.0, 700.0, None)));
        fs::remove_file(&path).unwrap();
        fs::create_dir(&path).unwrap();
        assert!(read_window(tmp.path()).is_err());
    }

    #[test]
    fn window_goes_back_to_its_screen() {
        for at in [
            (100.0, 100.0),
            (1500.0, 50.0),
            (-700.0, 25.0),
            (1300.0, 30.0),
        ] {
            let saved = state(900.0, 700.0, Some(at));
            assert_eq!(fit(saved, &[MAIN, RIGHT], LEAST), saved, "{at:?}");
        }
        // The invisible border of Windows.
        let border = state(900.0, 700.0, Some((-8.0, 17.0)));
        assert_eq!(fit(border, &[MAIN], LEAST).place, border.place);
    }

    #[test]
    fn window_that_nobody_could_take_gets_another_place() {
        // The second screen is gone; above, below and beside the only one.
        for at in [
            (1500.0, 50.0),
            (100.0, -300.0),
            (100.0, 890.0),
            (-850.0, 100.0),
            (1400.0, 100.0),
        ] {
            let found = fit(state(900.0, 700.0, Some(at)), &[MAIN], LEAST);
            assert_eq!(found, state(900.0, 700.0, None), "{at:?}");
        }
        // The screens are not known.
        let found = fit(state(900.0, 700.0, Some((10.0, 30.0))), &[], LEAST);
        assert_eq!(found, state(900.0, 700.0, None));
    }

    #[test]
    fn window_size_stays_between_the_least_and_the_screen() {
        let large = state(3000.0, 2000.0, Some((1450.0, 10.0)));
        let found = fit(large, &[MAIN, RIGHT], LEAST);
        assert_eq!(found, state(1920.0, 1080.0, large.place));
        // From a screen that is gone: the size of the main one.
        let found = fit(large, &[MAIN], LEAST);
        assert_eq!(found, state(1440.0, 875.0, None));
        assert_eq!(
            fit(state(10.0, 10.0, None), &[MAIN], LEAST),
            state(640.0, 400.0, None)
        );
        // A screen smaller than the least window.
        let tiny = Screen {
            width: 320.0,
            ..MAIN
        };
        assert_eq!(fit(large, &[tiny], LEAST).width, 640.0);
    }

    #[test]
    fn tracker_keeps_the_normal_window_while_maximized_or_hidden() {
        let opened = state(1280.0, 800.0, None);
        let mut window = Tracker::new(opened, None);
        window.settle(normal(900.0, 700.0, (10.0, 30.0)));
        let kept = state(900.0, 700.0, Some((10.0, 30.0)));
        assert_eq!(window.take_unsaved(), Some(kept));
        assert_eq!(window.take_unsaved(), None);
        // Maximized: its size comes before its state.
        window.see(normal(1440.0, 875.0, (0.0, 25.0)));
        window.see(Seen::Maximized);
        window.settle(Seen::Maximized);
        let maximized = WindowState {
            maximized: true,
            ..kept
        };
        assert_eq!(window.take_unsaved(), Some(maximized));
        // Full screen, or minimized, from there: nothing new.
        window.see(normal(1440.0, 900.0, (0.0, 0.0)));
        window.settle(Seen::Hidden);
        assert_eq!(window.take_unsaved(), None);
        // Restored down.
        window.settle(normal(900.0, 700.0, (10.0, 30.0)));
        assert_eq!(window.take_unsaved(), Some(kept));
    }

    #[test]
    fn tracker_writes_nothing_for_a_window_that_did_not_change() {
        let opened = state(900.0, 700.0, Some((10.0, 30.0)));
        let mut window = Tracker::new(opened, Some(opened));
        window.settle(normal(900.0, 700.0, (10.0, 30.0)));
        assert_eq!(window.take_unsaved(), None);
        // Closed in the moment after a change: what was seen last is written.
        window.see(normal(901.0, 700.0, (10.0, 30.0)));
        assert_eq!(window.take_unsaved().unwrap().width, 901.0);
    }
}
