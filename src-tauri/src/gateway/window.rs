//! The main window comes back as it was left (m1-remember-session, THINK decisions 1 to 7): its
//! size, place and state are read before it is made and written a moment after they change. No
//! command: the front end has no part in it. The rules are in `semola_settings::window`.

use semola_core::logging;
use semola_settings::window::{fit, read_window, write_window, Screen, Seen, Tracker, WindowState};
use std::path::{Path, PathBuf};
use std::sync::{mpsc, Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};
use tauri::utils::config::WindowConfig;
use tauri::{Manager, Monitor, Runtime, Window, WindowEvent};

/// The window is still when nothing has changed for this long.
const STILL: Duration = Duration::from_millis(500);
/// Closing the app waits at most this long for the last write.
const LAST_WRITE: Duration = Duration::from_secs(1);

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

fn screen(monitor: &Monitor) -> Screen {
    let area = monitor.work_area();
    let scale = monitor.scale_factor();
    Screen {
        x: f64::from(area.position.x) / scale,
        y: f64::from(area.position.y) / scale,
        width: f64::from(area.size.width) / scale,
        height: f64::from(area.size.height) / scale,
    }
}

/// The screens connected now, the main one first.
fn screens(app: &tauri::App) -> Vec<Screen> {
    let first = app.primary_monitor().ok().flatten();
    let all = app.available_monitors().unwrap_or_default();
    first.iter().chain(all.iter()).map(screen).collect()
}

/// Puts the remembered size, place and state in the configuration of the window, and manages what
/// follows it.
pub fn restore(app: &tauri::App, data_dir: &Path, config: &mut WindowConfig) {
    let read = read_window(data_dir);
    let mut opened = WindowState {
        width: config.width,
        height: config.height,
        place: None,
        maximized: false,
    };
    if let Ok(saved) = read {
        let least = (
            config.min_width.unwrap_or(0.0),
            config.min_height.unwrap_or(0.0),
        );
        opened = fit(saved, &screens(app), least);
        if !places_are_known() {
            opened.place = None;
        }
        config.width = opened.width;
        config.height = opened.height;
        config.maximized = opened.maximized;
        if let Some((x, y)) = opened.place {
            config.x = Some(x);
            config.y = Some(y);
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
}

/// What the window is now; None when the system does not say.
fn look<R: Runtime>(window: &Window<R>) -> Option<Seen> {
    if window.is_minimized().ok()? || window.is_fullscreen().ok()? {
        return Some(Seen::Hidden);
    }
    if window.is_maximized().ok()? {
        return Some(Seen::Maximized);
    }
    let scale = window.scale_factor().ok()?;
    let size = window.inner_size().ok()?;
    let place = places_are_known()
        .then(|| window.outer_position().ok())
        .flatten();
    Some(Seen::Normal {
        width: f64::from(size.width) / scale,
        height: f64::from(size.height) / scale,
        place: place.map(|p| (f64::from(p.x) / scale, f64::from(p.y) / scale)),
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
    }

    #[test]
    fn closing_writes_the_last_change() {
        let tmp = semola_core::data_dir::test_support::TempDir::new("window-flush");
        let opened = WindowState {
            width: 1280.0,
            height: 800.0,
            place: None,
            maximized: false,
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
        memory.inner().tracker.see(Seen::Maximized);
        memory.flush();
        assert!(read_window(tmp.path()).unwrap().maximized);
    }
}
