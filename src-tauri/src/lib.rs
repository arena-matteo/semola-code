use tauri::Manager;

/// Title of the main window, shared with the front end's placeholder.
pub const APP_TITLE: &str = "Semola Code";

/// Label of the main window declared in tauri.conf.json.
pub const MAIN_WINDOW: &str = "main";

pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            match app.get_webview_window(MAIN_WINDOW) {
                // Used by the launch smoke check (m0-tauri-scaffold S6) and later perf tooling.
                Some(_) => println!("semola: ready"),
                None => eprintln!("semola: main window missing"),
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Semola Code");
}
