# THINK: m1-language-picker

## Evidence (2026-12-12, `env/dev` cccd971)

- Documents carry `language` and `languageBy` (T23); `detectDocumentLanguage(path, text)` (`src/lib/editor/documents.ts`) runs `detectLanguage` then `learning.apply` and logs `doc.language {id, by}`. It runs on open, reload from disk, Save As and for new files.
- `detectLanguage` already has an `override` step that wins over every other (`src/lib/languages/detect.ts`, `DetectedBy` includes `"override"`); nothing sets it yet.
- The editor re-highlights when `doc.language` changes (T24 `$effect` in `CodeEditor.svelte`); the status bar shows the language name with "how detected" in the tooltip (`Workbench.svelte`), but the item has no command.
- `QuickPick.svelte` filters with the palette's fuzzy matcher (description searched too); `ctx.quickPick(title, items, activeId)` is the command API (used by encoding and the clear-learning command).
- Settings: layers default < user < workspace < "[lang]" blocks; `settings.update(key, value)` writes the user `settings.json`; the workspace layer comes from the `.semola-workspace` file's `settings` object, which the workspace store keeps in `raw` and writes back with `save()`. There is no workspace layer without a workspace file.
- The learning API: `recordCorrection(learningKey(path, text), detected, chosen, text)`; `learningKey` is the extension, else the name, else the interpreter.
- Outline, autocomplete and the save-format suggestion do not exist yet; they will read `doc.language`.
- There is no e2e harness (`npm run test:e2e` is not defined); the roadmap's e2e line was a proposal.

## Decisions

1. **Command and entry points.** `workbench.action.editor.changeLanguageMode` ("Change Language Mode…" / "Cambia linguaggio…") in the command palette and on a click of the status-bar language item; enabled when a document is shown. Not for the settings tab.
2. **The pick.** A quick pick: "Auto Detect" first, then every registry language (869) by name, with its first extensions as description (searched); the current language active. Choosing the current language with no override changes nothing.
3. **Where it is remembered (owner: three options).** After a language is chosen, a second pick: "Only now" (the open document, kept on reload from disk, dropped on Save As to another path and when the tab closes), "Always for this file" (only for a saved file), "All .ext files" (only when the file has an extension). The last two write `files.associations`.
4. **`files.associations`.** A new setting (scope `window`, type object, default `{}`): keys are an absolute file path or a `*.ext` pattern (extension compared without case), values registry language ids. The workspace layer when a `.semola-workspace` file is open (its `settings` object, saved with the file), otherwise the user `settings.json`. Lookup: the session override, then the exact path, then the longest matching `*.ext`; unknown ids are ignored (and reported by validation as an issue). A change of the setting re-detects open documents.
5. **Override wins everywhere.** The association or session choice is passed as `override` to `detectLanguage`, so `doc.language` is the choice and `languageBy` is `"override"`; highlighting follows (T24) and later features read `doc.language`. The learned step does not run over an override.
6. **Auto Detect.** Drops the session override and this file's path entry; if a `*.ext` rule still applies, the language stays and a message says which rule (removing it is a settings edit).
7. **Learning (owner: only when remembered).** When the choice is remembered (this file or the extension) and differs from what detection says without overrides, `learning.recordCorrection(learningKey(path, text), detected, chosen, text)` runs. "Only now" teaches nothing.
8. **Logging.** `language.pick {id, scope, by}` with scope `now` / `file` / `extension` / `auto` and the previous `by`; no path, no text. The settings write is logged by the settings code as today.
9. **UI.** IT/EN strings (parity test); the status-bar language item gets the command and its tooltip says "Click to change".
10. **Checks.** Vitest: association matching (path, `*.ext`, case, longest, unknown id), detection with override, the command flow with a stubbed context (three scopes, auto detect, learning only when remembered, writes to the workspace layer or the user file), status-bar command. `npm run verify`. No e2e harness exists: the owner's check in the debug build replaces the roadmap's e2e line (a `.txt` file set to JSON, highlighted, remembered after reopening).
