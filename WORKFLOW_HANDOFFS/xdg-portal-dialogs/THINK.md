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

## Revision 2 (owner's change after S2)

6. **Ask to install zenity, at the first question.** The first time a question is needed (a tab or the window closed with changes) and the system cannot ask it natively, the app first shows its own install question (in-app, since the OS cannot ask):
   - it says what zenity is for and shows the command for this system, from `/etc/os-release` (`ID`, `ID_LIKE`): Fedora and RHEL family `sudo dnf install zenity`, Debian and Ubuntu family `sudo apt install zenity`, openSUSE `sudo zypper install zenity`, Arch family `sudo pacman -S zenity`; otherwise a sentence asking to install the `zenity` package with the system's package manager. The app runs no command.
   - **Copy** copies the command; **Check again** asks Rust again (`PATH` lookup): when zenity is now there, the pending question is asked natively, and every later one; **No** records the refusal: the setting `dialogs.zenity` becomes `"declined"` in the user's settings and the log gets `dialog.zenityPrompt {choice: "declined"}`; then the in-app question of decisions 3 runs; Esc or a click outside means "not now": the in-app question runs and the install question comes back at the next question.
   - Every answer is logged (`dialog.zenityPrompt {choice: copied | checked | installed | declined | later}`).
7. **Changing one's mind from the settings:** the setting `dialogs.zenity` (`"ask"`, default, or `"declined"`; application scope, user settings only) is in the Settings tab with the other settings. Set back to `"ask"`, the install question comes again at the next question; once zenity is installed, nothing is asked and the system's questions are used, whatever the setting.
8. **Every system, when needed:** the flow depends only on "native questions available" and on the install hint. Windows and macOS always have native questions today, so nothing is shown there; a future missing dependency on any system gets the same flow by giving its own hint.
9. **IPC:** a command `question_support` returns `{ native, installCommand }` (Rust looks again each time, so an install is seen without a restart); `AppInfo.nativeQuestions` stays the value at start.

## Revision 3 (owner's change after S3)

10. **A setting name that search does not confuse.** `dialogs.zenity` is renamed `zenity.prompt` (same values `ask | declined`, same texts), because the Settings search matches substrings and "dialogs" contains "log". A test on the merged schema keeps it so: no setting's prefix (the part before the first dot) appears inside another setting's key. Every later mention of `dialogs.zenity` in this plan means `zenity.prompt`.

## Risk

HIGH: the dialog back end changes on Linux, the IPC contract changes (a field, an event, a command), and a window-close path is added.

## Contingencies

- If the `xdg-portal` build needs a system package CI lacks, the CI step installs it and the plan names it (BLOCKED until then).
- If a check on KDE fails (a dialog not shown, a wrong answer), the step stops (BLOCKED) with the owner's report.
