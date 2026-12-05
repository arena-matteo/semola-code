# m0-portable-data-dir: THINK (decision record)

## Evidence (collected 2026-12-05)

| Item | Value | Source |
| --- | --- | --- |
| Resolution order | `--data-dir` → `SEMOLA_DATA_DIR` → exe-adjacent `data/` (AppImage: beside the `.AppImage`; macOS: `semola-code-data/` beside the `.app`) → OS config dir with a non-portable warning | docs/ROADMAP.md §Portable settings layout |
| AppImage location | `APPIMAGE` = "(Absolute) path to AppImage file (with symlinks resolved)"; `APPDIR` is the mount point, not the file's directory | https://docs.appimage.org/packaging-guide/environment-variables.html |
| Executable path | `std::env::current_exe()` returns the full path of the running executable. Symlink handling is platform-dependent, and the result must be treated with care (on some Unix systems it is derived from argv[0]) | https://doc.rust-lang.org/std/env/fn.current_exe.html |
| OS config dir | Tauri 2.13 `PathResolver::config_dir()`: Linux `$XDG_CONFIG_HOME` or `$HOME/.config`; macOS `$HOME/Library/Application Support`; Windows `{FOLDERID_RoamingAppData}`. `app_config_dir()` appends the bundle identifier, so it is **not** used (the roadmap names `SemolaCode` / `semola-code`) | https://docs.rs/tauri/2.13.0/tauri/path/struct.PathResolver.html |
| macOS | VS Code keeps portable data beside the `.app`; quarantine can block it (`xattr -dr com.apple.quarantine`) | KB §a [S69] |
| Dev runs | `tauri dev` runs `src-tauri/target/debug/semola-code`, so the dev data dir is `src-tauri/target/debug/data/` (git-ignored) | m0-tauri-scaffold launch log |
| IPC contract | `get_app_info` → `{version, os, dataDir, dataDirIsPortable}`; `read_settings` / `write_settings` `{file}` / `{file, json}`, atomic; errors `IpcError {code, message, path?}` with camelCase serde | docs/ROADMAP.md §IPC contract |

## Decisions

1. **Pure resolver.** `resolve_data_dir(inputs)` takes every input explicitly: CLI value, env value, exe path, `APPIMAGE`, target OS, OS config dir, and a probe that says whether a directory is usable. Every branch, macOS included, can then be unit-tested on Linux with temp dirs and synthetic paths. A thin wrapper reads the real environment.
2. **"Usable"** = the directory exists or can be created, and a probe file can be written and removed in it.
   - An explicit `--data-dir` or `SEMOLA_DATA_DIR` that is unusable is **not** silently skipped: the next candidate is used, and a warning naming the rejected path is returned and shown.
   - The two explicit options never fall back silently to the OS profile.
3. **Fallback** = `config_dir()/SemolaCode` on Windows and macOS, `config_dir()/semola-code` on Linux, with `portable = false` and a visible warning. It is the only case that writes to the user profile (task constraint).
4. **Paths** are made absolute (relative `--data-dir` is relative to the working directory) and canonicalized after creation.
5. **Settings files.** `read_settings`/`write_settings` accept only an allowlist of file names (now: `settings.json`). Any other name, including `../x` or absolute paths, gets `OutOfScope`. A missing file reads as `{}`; invalid JSON is an `Io`-class error with the path; nothing is overwritten on read.
6. **Atomic write:** write to `<name>.tmp-<pid>` in the same directory, flush and `sync_all`, then `rename` over the target. The temp file is removed on error.
7. **No new dependencies.** std, serde, serde_json and the Tauri path API are enough. Tests use a small temp-dir helper instead of the `tempfile` crate.
8. **Logging (D13)** starts with `m0-activity-log` (T03). Until then the resolved directory is printed once at startup (`semola: data dir <path> (portable|fallback)`), like `semola: ready`.
9. **UI:** the placeholder shows the data dir and, if not portable, the warning text. The real status bar comes with `m1-status-bar`.

## Risk

Approval-gate candidate **HIGH**: file-system writes (data dir creation, probe file, settings.json; the OS profile only in the fallback). Mitigations:
- writes are confined to the resolved data dir;
- only allowlisted file names are written;
- writes are atomic;
- every branch is unit-tested;
- the smoke test checks that nothing appears in the OS config dir.

**Rollback:** `git revert` of the task's commits. Any `data/` folders created during tests are git-ignored and can be deleted.

Contingencies: K1..K12 apply as written in change-assurance
