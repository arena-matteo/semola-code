# THINK: xdg-portal-dialogs

## Evidence (2026-12-11, `env/dev` 9b059d2)

- `tauri-plugin-dialog` 2.9.0: features `default = ["gtk3"]`, `gtk3 = ["rfd/gtk3"]`, `xdg-portal = ["rfd/xdg-portal", "rfd/wayland"]`. Both the app (`src-tauri/Cargo.toml`, for `tauri_plugin_dialog::init()`) and `semola-dialogs` depend on it, so Cargo unifies their features: both must drop the default.
- `rfd` 0.18.0, xdg-portal back end (`src/backend/xdg_desktop_portal.rs`):
  - file and folder pickers and the Save dialog use the desktop portal (`org.freedesktop.portal.FileChooser`); when the portal call fails, `rfd` falls back to `zenity` for them;
  - message dialogs (our two questions) always run `zenity` (`--question`, custom buttons). When `zenity` cannot run, `rfd` logs the error and answers `Cancel`.
- Our two questions (`semola-dialogs`): `confirm_save` (a tab with changes is closed: Save / Don't Save / Cancel; the front end's `documents.settle`) and the close guard (`on_window_event`: the window is closed with changes: Discard / Cancel). Answering Cancel loses no data, but without `zenity` the window cannot be closed while a document has changes, and a tab with changes cannot be closed.
- On the owner's machine (Fedora, KDE): `zenity` and `kdialog` installed; portals `kde`, `gtk`, `gnome` running.
- Windows and macOS do not use `rfd`'s Linux back ends: no change there.

## Decisions

1. **Portal on Linux:** `tauri-plugin-dialog = { version = "=2.9.0", default-features = false, features = ["xdg-portal"] }` in the app and in `semola-dialogs`. The `gtk3` file chooser goes away; KDE shows its own dialogs.
2. **zenity is recommended (owner's option 2):** `semola_dialogs::native_questions()` is true on Windows and macOS, and on Linux when an executable `zenity` is on `PATH`. At start the app logs `dialog.backend {fileChooser, questions}` (`questions` is `native`, `zenity` or `inApp`); when `zenity` is missing it also writes a warning that names the package. README states the requirement.
3. **In-app questions when zenity is missing (owner's option 1):** `AppInfo` gets `nativeQuestions` (generated bindings and contract test follow; an approved change of the IPC contract).
   - Tab close: a platform contribution point `src/lib/questions` (`askSave(prompt)`, default: the native `confirm_save`) replaces the direct call in `documents.settle`; the shell installs an in-app asker when `nativeQuestions` is false. The question is a shell component (`src/app/QuestionDialog.svelte`): same title, message and buttons as the native one, keyboard reachable, Esc = Cancel, focus returned.
   - Window close: when the guard is dirty and native questions are not available, `on_window_event` keeps the window open and the gateway emits `close-requested` with the prompt; the front end shows the in-app Discard / Cancel question and, on Discard, calls a new command `discard_and_close` (gateway → `semola-dialogs`: clear the guard, log `app.closeGuard {choice}`, close the window), as the native path does.
4. **Systems without a portal:** `rfd` falls back to `zenity` for the pickers. Without both, a picker returns nothing: the app logs the error (`rfd` already does) and the action is cancelled; README says so.
5. **Checks:** unit tests (zenity lookup with a fake `PATH`, the asker switch, the component, the close event); the contract test covers `discard_and_close` and `nativeQuestions`; the explorer end-to-end check; and the **owner's check on KDE**: Open, Save As, Add Folder, Open Workspace and Save Workspace As show KDE's dialogs; the two questions with `zenity`, then without it (the app started with a `PATH` that lacks it) as in-app questions.

## Risk

HIGH: the dialog back end changes on Linux, the IPC contract changes (a field, an event, a command), and a window-close path is added.

## Contingencies

- If the `xdg-portal` build needs a system package CI lacks, the CI step installs it and the plan names it (BLOCKED until then).
- If a check on KDE fails (a dialog not shown, a wrong answer), the step stops (BLOCKED) with the owner's report.
