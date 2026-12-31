//! The main window comes back as it was left (m1-remember-session, THINK decisions 1 to 7): its
//! size, place and state are read before it is made and written a moment after they change. No
//! command: the front end has no part in it. The rules are in `semola_settings::window`.

use semola_core::logging;
use semola_settings::window::{fit, read_window, write_window, Screen, Seen, Tracker, WindowState};
use std::path::{Path, PathBuf};
use std::sync::{mpsc, Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};
use tauri::utils::config::WindowConfig;
use tauri::{
    LogicalSize, Manager, Monitor, PhysicalPosition, Runtime, WebviewWindow, Window, WindowEvent,
};

/// The window is still when nothing has changed for this long.
const STILL: Duration = Duration::from_millis(500);
/// Closing the app waits at most this long for the last write.
const LAST_WRITE: Duration = Duration::from_secs(1);
/// Room for the system's title bar, which the size of a window leaves out; none is higher.
const NATIVE_BAR: f64 = 40.0;

struct Inner {
    tracker: Tracker,
    changed: Instant,
    /// A thread waits for the window to be still.
    waiting: bool,
}

/// What is known of the window; managed by the app.
#[derive(Clone)]
pub struct WindowMemory {
    data_dir: PathBuf,
    inner: Arc<Mutex<Inner>>,
    /// One write at a time, the last one last.
    writing: Arc<Mutex<()>>,
}

/// Under Wayland an app neither knows nor chooses the place of its window.
fn wayland(display: Option<&str>, backend: Option<&str>) -> bool {
    display.is_some_and(|d| !d.is_empty()) && !backend.is_some_and(|b| b.starts_with("x11"))
}

fn places_are_known() -> bool {
    let var = |name| std::env::var(name).ok();
    !(cfg!(target_os = "linux")
        && wayland(
            var("WAYLAND_DISPLAY").as_deref(),
            var("GDK_BACKEND").as_deref(),
        ))
}

/// How many units of the desktop a logical pixel is, at this scale (`semola_settings::window`).
fn unit(scale: f64) -> f64 {
    if cfg!(windows) {
        scale
    } else {
        1.0
    }
}

fn screen(monitor: &Monitor) -> Screen {
    let area = monitor.work_area();
    let unit = unit(monitor.scale_factor());
    let length = |physical: f64| physical / monitor.scale_factor() * unit;
    Screen {
        x: length(area.position.x.into()),
        y: length(area.position.y.into()),
        width: length(area.size.width.into()),
        height: length(area.size.height.into()),
        unit,
        bounds: [
            length(monitor.position().x.into()).round(),
            length(monitor.position().y.into()).round(),
            length(monitor.size().width.into()).round(),
            length(monitor.size().height.into()).round(),
            unit,
        ],
    }
}

/// The screens connected now, the main one first.
fn screens(app: &tauri::App) -> Vec<Screen> {
    let first = app.primary_monitor().ok().flatten();
    let all = app.available_monitors().unwrap_or_default();
    first.iter().chain(all.iter()).map(screen).collect()
}

/// Puts the remembered size, place and state in the configuration of the window, and manages what
/// follows it. `native_bar`: the system draws the title bar over the size of the window. The window
/// to give to [`show`] once it is made, if any.
///
/// On Windows a place in the configuration is in logical pixels, which are ambiguous between screens
/// of different scales, and is ignored when its corner is on none: there the window is made hidden
/// and put in its place before it is shown.
pub fn restore(
    app: &tauri::App,
    data_dir: &Path,
    config: &mut WindowConfig,
    native_bar: bool,
) -> Option<WindowState> {
    let read = read_window(data_dir);
    let mut opened = WindowState {
        width: config.width,
        height: config.height,
        place: None,
        maximized: false,
        screen: None,
    };
    if let Ok(saved) = read {
        let least = (
            config.min_width.unwrap_or(0.0),
            config.min_height.unwrap_or(0.0),
        );
        opened = fit(
            saved,
            &screens(app),
            least,
            if native_bar { NATIVE_BAR } else { 0.0 },
        );
        if !places_are_known() {
            opened.place = None;
            opened.screen = None;
        }
        config.width = opened.width;
        config.height = opened.height;
        if cfg!(windows) {
            config.visible = false;
        } else {
            config.maximized = opened.maximized;
            (config.x, config.y) = opened.place.unzip();
        }
    }
    logging::log_event(
        "window.restore",
        serde_json::json!({
            "outcome": read.err().unwrap_or("found"),
            "placed": opened.place.is_some(),
            "maximized": opened.maximized,
        }),
    );
    app.manage(WindowMemory {
        data_dir: data_dir.to_path_buf(),
        inner: Arc::new(Mutex::new(Inner {
            tracker: Tracker::new(opened, read.ok()),
            changed: Instant::now(),
            waiting: false,
        })),
        writing: Arc::default(),
    });
    (cfg!(windows) && read.is_ok()).then_some(opened)
}

/// Puts a window made hidden in its place, then shows it, whatever happens.
pub fn show<R: Runtime>(window: &WebviewWindow<R>, state: WindowState) -> tauri::Result<()> {
    let put = || {
        if let Some((x, y)) = state.place {
            window.set_position(PhysicalPosition::new(x, y))?;
        }
        // Again, now that the scale is the one of its screen.
        window.set_size(LogicalSize::new(state.width, state.height))?;
        if state.maximized {
            window.maximize()?;
        }
        Ok(())
    };
    let done: tauri::Result<()> = put();
    window.show()?;
    done
}

/// Under Wayland, with the title bar of the system, GTK may draw it and a shadow, and tell the size
/// with both: a window opened with that size would be larger at each start.
fn size_is_known(places: bool, decorated: bool) -> bool {
    places || !decorated
}

/// What the window is now; None when the system does not say.
fn look<R: Runtime>(window: &Window<R>) -> Option<Seen> {
    if window.is_minimized().ok()? || window.is_fullscreen().ok()? {
        return Some(Seen::Hidden);
    }
    let places = places_are_known();
    let monitor = places.then(|| window.current_monitor().ok().flatten());
    let screen = monitor.flatten().as_ref().map(self::screen);
    if window.is_maximized().ok()? {
        return Some(Seen::Maximized(screen));
    }
    let scale = window.scale_factor().ok()?;
    let size = window.inner_size().ok()?;
    let size = size_is_known(places, window.is_decorated().ok()?).then_some(size);
    let place = places.then(|| window.outer_position().ok()).flatten();
    let desktop = |physical: i32| f64::from(physical) / scale * unit(scale);
    Some(Seen::Normal {
        size: size.map(|s| (f64::from(s.width) / scale, f64::from(s.height) / scale)),
        place: place.map(|p| (desktop(p.x), desktop(p.y))),
        screen,
    })
}

/// Follows the main window; called on its thread.
pub fn on_main_window_event<R: Runtime>(window: &Window<R>, event: &WindowEvent) {
    let follows = matches!(
        event,
        WindowEvent::Resized(_)
            | WindowEvent::Moved(_)
            | WindowEvent::ScaleFactorChanged { .. }
            | WindowEvent::CloseRequested { .. }
    );
    if !follows {
        return;
    }
    if let Some(memory) = window.try_state::<WindowMemory>() {
        memory.changed(window);
    }
}

impl WindowMemory {
    fn inner(&self) -> MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn changed<R: Runtime>(&self, window: &Window<R>) {
        let Some(seen) = look(window) else { return };
        let mut inner = self.inner();
        inner.tracker.see(seen);
        inner.changed = Instant::now();
        if inner.waiting {
            return;
        }
        inner.waiting = true;
        drop(inner);
        let (memory, window) = (self.clone(), window.clone());
        std::thread::spawn(move || memory.write_when_still(&window));
    }

    /// Waits until the window is still, looks at it again on its own thread, then writes.
    fn write_when_still<R: Runtime>(&self, window: &Window<R>) {
        loop {
            let quiet = self.inner().changed.elapsed();
            if quiet >= STILL {
                break;
            }
            std::thread::sleep(STILL - quiet);
        }
        // From here a new change starts its own wait.
        self.inner().waiting = false;
        let (done, wait) = mpsc::channel();
        let (memory, seen_from) = (self.clone(), window.clone());
        let asked = window.run_on_main_thread(move || {
            let seen = look(&seen_from);
            let mut inner = memory.inner();
            // Moving again: the next wait looks at it.
            if let Some(seen) = seen.filter(|_| !inner.waiting) {
                inner.tracker.settle(seen);
            }
            drop(inner);
            let _ = done.send(());
        });
        // Not answered: the app is closing, and `flush` writes.
        if asked.is_ok() && wait.recv_timeout(LAST_WRITE).is_ok() {
            self.write();
        }
    }

    fn write(&self) {
        let _one = self.writing.lock().unwrap_or_else(|e| e.into_inner());
        let unsaved = self.inner().tracker.take_unsaved();
        let Some(state) = unsaved else { return };
        if let Err(e) = write_window(&self.data_dir, &state) {
            log::warn!(
                target: logging::EVENT_TARGET,
                "{}",
                logging::event("window.write", &serde_json::json!({ "error": e.code }))
            );
        }
    }

    /// Writes what is not written yet, when the app closes; a disk that does not answer keeps it
    /// open for [`LAST_WRITE`] at most.
    pub fn flush(&self) {
        let (done, wait) = mpsc::channel();
        let memory = self.clone();
        std::thread::spawn(move || {
            memory.write();
            let _ = done.send(());
        });
        let _ = wait.recv_timeout(LAST_WRITE);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_wayland_hides_the_place_of_a_window() {
        assert!(wayland(Some("wayland-0"), None));
        assert!(wayland(Some("wayland-0"), Some("wayland,x11")));
        assert!(!wayland(Some("wayland-0"), Some("x11")));
        assert!(!wayland(Some(""), None));
        assert!(!wayland(None, None));
        // Only there, and with the system's title bar, the size is not known either.
        assert!(size_is_known(true, true) && size_is_known(false, false));
        assert!(!size_is_known(false, true));
    }

    #[test]
    fn closing_writes_the_last_change() {
        let tmp = semola_core::data_dir::test_support::TempDir::new("window-flush");
        let opened = WindowState {
            width: 1280.0,
            height: 800.0,
            place: None,
            maximized: false,
            screen: None,
        };
        let memory = WindowMemory {
            data_dir: tmp.path().to_path_buf(),
            inner: Arc::new(Mutex::new(Inner {
                tracker: Tracker::new(opened, Some(opened)),
                changed: Instant::now(),
                waiting: false,
            })),
            writing: Arc::default(),
        };
        memory.flush();
        assert_eq!(read_window(tmp.path()), Err("missing"));
        memory.inner().tracker.see(Seen::Maximized(None));
        memory.flush();
        assert!(read_window(tmp.path()).unwrap().maximized);
    }
}
