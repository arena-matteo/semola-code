# Original request: m1-log-access

Source: Claude Code session, owner message of 2026-12-08 (verbatim): "avvia T14", after T13 was merged (PR #23).

Owner decisions taken before the plan (2026-12-08):

- Open logs folder: "Official opener plugin (Recommended)": `tauri-plugin-opener` used only from a Rust command with no arguments (path fixed to `<data>/logs`); the web page gets no opener permission; new runtime dependency recorded in `docs/DEPENDENCIES.md`.
- Marker input: "Palette-style input box (Recommended)": the palette's overlay with a prompt; Enter writes `log.marker {text}` (redacted, at most 1000 characters), Esc cancels; a short confirmation in the status bar.
- Copy current log path: "Web clipboard API (Recommended)": `navigator.clipboard.writeText`, no dependency; if the webview refuses, the path is shown in the status-bar message.
- "Full log" indicator: "Open Settings at the log rows (Recommended)": a click opens the Settings tab searching "log"; the tooltip says changes apply at the next start.

Task request, as written in `docs/ROADMAP.md` (block T14, pasted verbatim):

```text
TASK REQUEST — paste into Promptizer
Slug: m1-log-access
Intent: Commands "Open logs folder", "Copy current log path" and "Add log marker…" (user text written to the current log, for manual test sessions); "Full log" status-bar indicator while content capture is on; log level and content capture in the settings UI.
Task class: substantial
Context: KB §o decision 8; DG-02; docs/ROADMAP.md §Logging. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m1-log-access/.
Constraints: Markers go through the logging module (redaction applies); opening the folder uses the OS opener on the data-dir path only; labels in EN and IT catalogs. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m1-log-access, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Vitest for the commands; e2e: marker appears in the current log file.
Out of scope: An in-app log viewer. Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m1-settings-ui, m1-command-palette
Narrowest verification: npm run test -- --run log-access (PROPOSED; real command per project-context.md after M0)
HIGH-risk triggers: file-system writes (log markers)
```
