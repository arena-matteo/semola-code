//! Size and place of the main window (m1-remember-session, THINK decisions 1 to 6):
//! `<data>/window.json`, one for the app. Rust alone writes and reads it. No window here: the
//! gateway tells what it sees, and gets back what to keep and how to open the next one.
//!
//! Sizes are logical pixels. Places are in the units of the desktop, the only ones in which screens
//! of different scales do not overlap: physical pixels on Windows, logical ones elsewhere.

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
    /// The screen it is on, by its [`Screen::bounds`]; None when it is not known.
    pub screen: Option<[f64; 5]>,
}

/// The part of a screen a window may use, in the units of the desktop.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Screen {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    /// How many of those units a logical pixel is.
    pub unit: f64,
    /// The whole screen, x, y, width and height in whole numbers, and its `unit`. Tells one screen
    /// from another, and from itself with another scale.
    pub bounds: [f64; 5],
}

/// What the window is now.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Seen {
    Normal {
        /// None: the system does not say the size it would open it with.
        size: Option<(f64, f64)>,
        place: Option<(f64, f64)>,
        screen: Option<Screen>,
    },
    /// On this screen, when it is known.
    Maximized(Option<Screen>),
    /// Minimized or full screen: neither is remembered.
    Hidden,
}

fn length(json: &Value, name: &str) -> Option<f64> {
    let value = json.get(name)?.as_f64()?;
    (value.abs() <= MAX_LENGTH).then_some(value)
}

fn read_screen(json: &Value) -> Option<[f64; 5]> {
    let screen = json.get("screen")?;
    Some([
        length(screen, "x")?,
        length(screen, "y")?,
        length(screen, "width")?,
        length(screen, "height")?,
        length(screen, "unit")?,
    ])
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
        screen: read_screen(&json),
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
    if let Some([x, y, width, height, unit]) = state.screen {
        json["screen"] = json!({ "x": x, "y": y, "width": width, "height": height, "unit": unit });
    }
    let path = data_dir.join(WINDOW_FILE);
    atomic_write(&path, format!("{json:#}\n").as_bytes()).map_err(|e| IpcError::from_io(&e, &path))
}

impl Screen {
    /// How much of the title bar of a window of this width, here, the user can take: 0 when it is
    /// not enough, or not at all.
    fn title_shown(&self, (x, y): (f64, f64), width: f64) -> f64 {
        let width = width * self.unit;
        let shown = (x + width).min(self.x + self.width) - x.max(self.x);
        let enough = shown >= width.min(TITLE_WIDTH * self.unit)
            && y >= self.y - BORDER * self.unit
            && y + TITLE_HEIGHT * self.unit <= self.y + self.height;
        if enough {
            shown
        } else {
            0.0
        }
    }

    /// The middle of the screen, for a window of this size.
    fn middle(&self, width: f64, height: f64) -> (f64, f64) {
        let along = |start: f64, room: f64, length: f64| {
            (start + ((room - length * self.unit) / 2.0).max(0.0)).round()
        };
        (
            along(self.x, self.width, width),
            along(self.y, self.height, height),
        )
    }

    /// The place of a window, else the middle when it is not on this screen.
    fn keep(&self, state: &WindowState) -> (f64, f64) {
        state
            .place
            .filter(|at| self.title_shown(*at, state.width) > 0.0)
            .unwrap_or_else(|| self.middle(state.width, state.height))
    }
}

/// A size saved without its fraction may be this much over the one of the screen.
const ROUNDING: f64 = 1.0;

/// A length between `least` and the room there is.
fn within(length: f64, least: f64, room: f64) -> f64 {
    let cut = if length > room + ROUNDING {
        room
    } else {
        length
    };
    cut.max(least).round()
}

/// The window to open: the remembered one, never larger than its screen nor smaller than `least`,
/// and in its place only when its title bar is on a screen that is connected now, else in the middle
/// of the main one. On the screen it was on, it is as the user left it, and one that is cut moves
/// only as far as it must; on another that took the place of that one, it is brought wholly inside.
/// `screens` has the main one first; `bar` is the height of a title bar that the size of a window
/// leaves out.
pub fn fit(saved: WindowState, screens: &[Screen], least: (f64, f64), bar: f64) -> WindowState {
    let Some(main) = screens.first() else {
        return WindowState {
            place: None,
            ..saved
        };
    };
    let Some((x, y)) = saved.place else {
        // Wayland: it may open on any of them, and the system chooses the place.
        let most = |length: fn(&Screen) -> f64| screens.iter().map(length).fold(0.0, f64::max);
        return WindowState {
            width: within(saved.width, least.0, most(|s| s.width / s.unit)),
            height: within(saved.height, least.1, most(|s| s.height / s.unit)),
            ..saved
        };
    };
    let shown = |s: &&Screen| s.title_shown((x, y), saved.width);
    let home = screens.iter().filter(|s| shown(s) > 0.0).max_by(|a, b| {
        // Its own screen first, else the one with most of the title bar.
        let own = |s: &Screen| Some(s.bounds) == saved.screen;
        own(a).cmp(&own(b)).then(shown(a).total_cmp(&shown(b)))
    });
    let screen = home.unwrap_or(main);
    // Still connected, even when the title bar is on the one beside it.
    let same = screens.iter().any(|s| Some(s.bounds) == saved.screen);
    let width = within(saved.width, least.0, screen.width / screen.unit);
    // On its own screen the user had it as high as this, with its bar.
    let bar = if home.is_some() && same { 0.0 } else { bar };
    let height = within(saved.height, least.1, screen.height / screen.unit - bar);
    let inside = |at: f64, start: f64, room: f64, length: f64| {
        at.min(start + room - length * screen.unit).max(start)
    };
    let place = if home.is_none() {
        screen.middle(width, height + bar)
    } else {
        (
            if !same || width < saved.width.round() {
                inside(x, screen.x, screen.width, width)
            } else {
                x
            },
            if !same || height < saved.height.round() {
                inside(y, screen.y, screen.height, height + bar)
            } else {
                y
            },
        )
    };
    WindowState {
        width,
        height,
        place: Some(place),
        maximized: saved.maximized,
        screen: Some(screen.bounds),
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
                size,
                place,
                screen,
            } => {
                let (width, height) = size.unwrap_or((self.still.width, self.still.height));
                WindowState {
                    width,
                    height,
                    place,
                    maximized: false,
                    screen: screen.map(|s| s.bounds),
                }
            }
            Seen::Maximized(screen) => WindowState {
                maximized: true,
                place: match screen {
                    Some(screen) => Some(screen.keep(&self.still)),
                    None => self.still.place,
                },
                screen: screen.map_or(self.still.screen, |s| Some(s.bounds)),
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
        unit: 1.0,
        bounds: [0.0, 0.0, 1440.0, 900.0, 1.0],
    };
    const RIGHT: Screen = Screen {
        x: 1440.0,
        y: 0.0,
        width: 1920.0,
        height: 1080.0,
        unit: 1.0,
        bounds: [1440.0, 0.0, 1920.0, 1080.0, 1.0],
    };

    fn state(width: f64, height: f64, place: Option<(f64, f64)>) -> WindowState {
        WindowState {
            width,
            height,
            place,
            maximized: false,
            screen: None,
        }
    }

    fn on(screen: Screen, state: WindowState) -> WindowState {
        WindowState {
            screen: Some(screen.bounds),
            ..state
        }
    }

    fn normal(width: f64, height: f64, at: (f64, f64)) -> Seen {
        Seen::Normal {
            size: Some((width, height)),
            place: Some(at),
            screen: None,
        }
    }

    #[test]
    fn window_round_trip_with_and_without_a_place() {
        let tmp = TempDir::new("window-round");
        assert_eq!(read_window(tmp.path()), Err("missing"));
        for saved in [
            on(RIGHT, state(900.0, 700.0, Some((-1200.0, 40.0)))),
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

    fn open(saved: WindowState, screens: &[Screen]) -> WindowState {
        fit(saved, screens, LEAST, 0.0)
    }

    #[test]
    fn window_goes_back_to_its_screen() {
        for at in [
            (100.0, 100.0),
            (1500.0, 50.0),
            (-700.0, 25.0),
            (1300.0, 30.0),
        ] {
            let found = open(on(MAIN, state(900.0, 700.0, Some(at))), &[MAIN, RIGHT]);
            assert_eq!(found.place, Some(at));
            assert_eq!((found.width, found.height), (900.0, 700.0));
        }
        // The invisible border of Windows.
        let border = on(MAIN, state(900.0, 700.0, Some((-8.0, 17.0))));
        assert_eq!(open(border, &[MAIN]).place, border.place);
        // Mostly on the second screen: its size counts.
        let tall = on(RIGHT, state(900.0, 1050.0, Some((1300.0, 20.0))));
        assert_eq!(open(tall, &[MAIN, RIGHT]), tall);
    }

    #[test]
    fn window_between_screens_of_different_scales() {
        // Windows: 1920 x 1080 at 100 %, then 3840 x 2160 at 150 %, in physical pixels.
        let first = Screen {
            x: 0.0,
            y: 0.0,
            width: 1920.0,
            height: 1040.0,
            unit: 1.0,
            bounds: [0.0, 0.0, 1920.0, 1080.0, 1.0],
        };
        let second = Screen {
            x: 1920.0,
            y: 0.0,
            width: 3840.0,
            height: 2100.0,
            unit: 1.5,
            bounds: [1920.0, 0.0, 3840.0, 2160.0, 1.5],
        };
        for saved in [
            on(first, state(900.0, 700.0, Some((1400.0, 200.0)))),
            on(second, state(1200.0, 1390.0, Some((1930.0, 0.0)))),
        ] {
            assert_eq!(open(saved, &[first, second]), saved);
        }
        // Its size is 2560 x 1400 logical pixels.
        let large = open(
            on(second, state(5000.0, 5000.0, Some((2000.0, 0.0)))),
            &[first, second],
        );
        let cut = state(2560.0, 1400.0, Some((1920.0, 0.0)));
        assert_eq!(large, on(second, cut));
    }

    #[test]
    fn window_that_nobody_could_take_goes_to_the_middle_of_the_main_screen() {
        // The second screen is gone; above, below and beside the only one.
        for at in [
            (1500.0, 50.0),
            (100.0, -300.0),
            (100.0, 890.0),
            (-850.0, 100.0),
            (1400.0, 100.0),
        ] {
            let found = open(state(900.0, 700.0, Some(at)), &[MAIN]);
            let middle = state(900.0, 700.0, Some((270.0, 113.0)));
            assert_eq!(found, on(MAIN, middle), "{at:?}");
        }
        // The screens are not known.
        let found = open(state(900.0, 700.0, Some((10.0, 30.0))), &[]);
        assert_eq!(found, state(900.0, 700.0, None));
    }

    #[test]
    fn window_size_stays_between_the_least_and_the_screen() {
        let large = on(RIGHT, state(3000.0, 2000.0, Some((1450.0, 10.0))));
        // Cut to its screen, it is wholly inside.
        let found = open(large, &[MAIN, RIGHT]);
        assert_eq!(found, on(RIGHT, state(1920.0, 1080.0, Some((1440.0, 0.0)))));
        // From a screen that is gone: the size of the main one.
        let found = open(large, &[MAIN]);
        assert_eq!(found, on(MAIN, state(1440.0, 875.0, Some((0.0, 25.0)))));
        // The system's title bar has room too, on a screen that is not its own.
        let found = fit(large, &[MAIN], LEAST, 40.0);
        assert_eq!(found, on(MAIN, state(1440.0, 835.0, Some((0.0, 25.0)))));
        let own = on(MAIN, state(700.0, 870.0, Some((700.0, 25.0))));
        assert_eq!(fit(own, &[MAIN], LEAST, 40.0), own);
        let small = open(state(10.0, 10.0, None), &[MAIN]);
        assert_eq!((small.width, small.height), LEAST);
        // A screen smaller than the least window.
        let tiny = Screen {
            width: 320.0,
            ..MAIN
        };
        let found = open(large, &[tiny]);
        assert_eq!((found.width, found.place), (640.0, Some((0.0, 25.0))));
    }

    #[test]
    fn window_as_high_as_the_screen_stays_where_it_is() {
        // Behind the Dock: cut, on the same side.
        let tall = on(MAIN, state(700.0, 950.0, Some((700.0, 60.0))));
        let found = open(tall, &[MAIN]);
        assert_eq!(found, on(MAIN, state(700.0, 875.0, Some((700.0, 25.0)))));
        // Snapped at 150 %: 1528 pixels are 1018.67, saved as 1019.
        let screen = Screen {
            x: 0.0,
            y: 0.0,
            width: 2560.0,
            height: 1528.0,
            unit: 1.5,
            bounds: [0.0, 0.0, 2560.0, 1600.0, 1.5],
        };
        let snapped = on(screen, state(853.0, 1019.0, Some((1280.0, 0.0))));
        assert_eq!(open(snapped, &[screen]), snapped);
        // Hanging over the side, not cut: as the user left it.
        let hanging = on(MAIN, state(900.0, 700.0, Some((1200.0, 500.0))));
        assert_eq!(open(hanging, &[MAIN]), hanging);
    }

    #[test]
    fn window_whose_screen_became_another_is_brought_wholly_inside() {
        // A larger main screen, 2560 x 1440, is gone: the other one has its corner too.
        let gone = Screen {
            width: 2560.0,
            height: 1415.0,
            bounds: [0.0, 0.0, 2560.0, 1440.0, 1.0],
            ..MAIN
        };
        for (saved, place, height) in [
            ((1400.0, 1000.0, (800.0, 100.0)), (40.0, 25.0), 875.0),
            ((900.0, 800.0, (100.0, 600.0)), (100.0, 100.0), 800.0),
            ((900.0, 700.0, (50.0, 60.0)), (50.0, 60.0), 700.0),
        ] {
            let (width, tall, at) = saved;
            let found = open(on(gone, state(width, tall, Some(at))), &[MAIN]);
            assert_eq!(found, on(MAIN, state(width, height, Some(place))));
        }
        // With room for the system's title bar.
        let saved = on(gone, state(900.0, 800.0, Some((100.0, 600.0))));
        assert_eq!(fit(saved, &[MAIN], LEAST, 40.0).place, Some((100.0, 60.0)));
    }

    #[test]
    fn window_on_a_screen_with_another_scale_is_brought_wholly_inside() {
        // Windows: 1920 x 1080 at 100 %, then at 150 %, in the same position.
        let at = |unit: f64| Screen {
            x: 0.0,
            y: 0.0,
            width: 1920.0,
            height: 1040.0,
            unit,
            bounds: [0.0, 0.0, 1920.0, 1080.0, unit],
        };
        let saved = on(at(1.0), state(1200.0, 600.0, Some((600.0, 200.0))));
        assert_eq!(open(saved, &[at(1.0)]), saved);
        let found = open(saved, &[at(1.5)]);
        let inside = state(1200.0, 600.0, Some((120.0, 140.0)));
        assert_eq!(found, on(at(1.5), inside));
    }

    #[test]
    fn window_without_a_place_may_be_as_large_as_any_screen() {
        let large = state(1900.0, 1000.0, None);
        assert_eq!(open(large, &[MAIN, RIGHT]), large);
        let larger = open(state(5000.0, 5000.0, None), &[MAIN, RIGHT]);
        assert_eq!(larger, state(1920.0, 1080.0, None));
    }

    #[test]
    fn tracker_remembers_the_screen_the_window_is_maximized_on() {
        let kept = state(900.0, 700.0, Some((10.0, 30.0)));
        let mut window = Tracker::new(kept, Some(kept));
        // Dragged to the top of the other screen: never normal and still there.
        window.settle(Seen::Maximized(Some(RIGHT)));
        let found = window.take_unsaved().unwrap();
        assert_eq!(found.place, Some((1950.0, 190.0)));
        assert!(found.maximized);
        assert_eq!(open(found, &[MAIN, RIGHT]), found);
        // On its own screen the place stays.
        let mut window = Tracker::new(kept, None);
        window.settle(Seen::Maximized(Some(MAIN)));
        assert_eq!(window.take_unsaved().unwrap().place, kept.place);
    }

    #[test]
    fn tracker_keeps_the_size_the_system_does_not_say() {
        let kept = state(900.0, 700.0, None);
        let mut window = Tracker::new(kept, Some(kept));
        window.settle(Seen::Normal {
            size: None,
            place: None,
            screen: None,
        });
        assert_eq!(window.take_unsaved(), None);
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
        window.see(Seen::Maximized(None));
        window.settle(Seen::Maximized(None));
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
