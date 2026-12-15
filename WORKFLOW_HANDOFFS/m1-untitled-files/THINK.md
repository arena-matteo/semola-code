# THINK: m1-untitled-files

## Evidence (2026-12-15, `env/dev` ff4f98b)

- Every document has a path (`OpenDocument.path: string`, `src/lib/editor/documents.ts`). The path is used to write, read again, rename, detect the language, find an open tab and follow changes on disk.
- Parts of the app already accept a document without a path as `path === ""`: `detectLanguage` ("null or empty for an untitled document"), `learningKey`, `activeRoot` (terminal folder) and Change Language Mode, which then offers "only now" alone (`src/app/commands/language-mode.ts`).
- Places that would treat `""` as a real path: the watched files (`src/app/watch.ts`), `filesChanged(…, all)` (a rescan reads every document), `saves`/`writeTo` (a plain save writes `doc.path`), `settle` (Save in the close question), `saveWithEncoding`, Reopen with Encoding, the Keep and Never lists of save-format, the batch of edits for the activity log (one batch per path: two untitled documents would share one), the tab's tooltip.
- `sniff` (`src/lib/languages/detect.ts`) recognises JSON only when the whole text parses, XML, HTML and YAML by their first characters; a `#!` line gives the shell and other interpreters. While JSON is typed the text is invalid most of the time, so detection alone would go back and forth between JSON and plain text.
- `languageAfterSave` drops the session choice on a save to another path; `renameDocument` keeps it unless the new name gives that language by itself.
- `suggestName` (`src/lib/editor/save-format.ts`) gives the name with the language's extension; `pickSaveFile(title, suggestedName)` pre-fills the dialog; the picked file joins the back end's scope. No back-end change is needed.
- The close question of the app lists dirty documents by name (`reportDirty`), from the store: untitled ones are included once they are dirty.
- Ctrl/Cmd+N is free in the keymaps. In the terminal only the commands of `APP_COMMANDS_IN_TERMINAL` work; Ctrl+N stays with the shell (next command in history).
- The owner did not find a "new file" button during T30's check: New File… is only in the explorer and needs a workspace folder.
- What is typed goes to the local activity log (the owner's decision of m0-activity-log, with redaction), for every document.

## Decisions

1. **An untitled document** is an `OpenDocument` with `path: ""` (the value the rest of the app already understands), told by one helper `isUntitled(doc)`. `documents.newUntitled()` opens it right of the active tab and activates it.
   - Name `Untitled-N`, N the lowest number free among the open untitled tabs. The same in Italian: it is also the proposed file name, without spaces.
   - UTF-8 without BOM, LF, 4 spaces, as a new file created from the explorer; changeable from the status bar.
   - Never a preview tab. Dirty when its text is not empty; an empty one closes without a question, also after its line breaks were changed.
   - Excluded while untitled: watched files, rescans, reload, rename, Keep/Never, Reopen with Encoding (Change File Encoding offers Save with Encoding only). Its tooltip is its name.
2. **Where it starts:** the command **New Untitled File** (`workbench.action.files.newUntitledFile`, category File; Ctrl+N, Cmd+N on macOS), a **+** button after the last tab, and a **New File** button in Welcome beside Open File…. The editor gets the focus. New File… of the explorer is unchanged.
3. **Language while typing:** 300 ms after the last change, an untitled document without a session choice is detected from its text with the existing steps (learned, `#!`, first characters).
   - **It sticks:** a detected language stays while the text gives no language (JSON half typed), and changes when the text gives another one; an emptied document goes back to plain text. The same rule applies when `files.associations` changes.
   - A language chosen with Change Language Mode is never replaced; Auto Detect gives it back to detection.
   - Files with a path keep today's rule (on open, on save).
   - This is what T54 `m2-untitled-detection` (SX-04) asks for: T54 is marked as delivered by this task.
4. **Saving:** every save of an untitled document (Ctrl+S, Save As, Save with Encoding, Save in the close question) asks for the file with the Save As dialog.
   - The name is the suggested one (`Untitled-1.json`) when `files.suggestSaveFormat` is on and the language is known for sure, as in T30; else `Untitled-1`.
   - Cancel: nothing is written and the tab stays (a close stops). A second save while the dialog is open waits for the same answer: one dialog per document.
   - The text written is the one when the dialog opened (the owner's decision, as for files with a path). Text typed meanwhile stays in the editor and the tab shows ● until the next save.
   - After the save the tab keeps its place, cursor and undo history, and is a file like the others (watched, renamed, reloaded). The session choice is kept unless the new name gives that language by itself, as in a rename. No save-format bar right after: the user has just typed the name.
   - If the write fails the document stays untitled with its text, and the error is shown.
5. **Never written before a save:** no hot exit, no temporary copy. The typed text still goes to the local activity log as for every document (existing owner's decision), with `Untitled-N` as the source; each document has its own batch.
6. **Logs:** `file.new {source}` (keyboard, palette, button), `file.dialog` as today, `doc.language` when the language changes. No text.
7. **Checks:** Vitest on the store (numbering, dirty, close with Save / Don't Save / Cancel, dialog cancelled, double Ctrl+S, text typed while the dialog is open left out of the save and the tab still modified, failed write, sticky detection, session choice, associations), on the watcher and on the activity batch; end to end in the workbench (Ctrl+N, JSON, Ctrl+S, the dialog pre-filled with `Untitled-1.json`, the tab becomes the file). Then the owner's check in the app.
8. **Docs:** README (Editor: Files, Tabs, Saving), CHANGELOG, docs/ARCHITECTURE.md if it describes the documents store, docs/FEATURES.md (SF-01, SX-04), docs/ROADMAP.md (T72 and T54 notes).

## Text typed while the Save As dialog is open

Today `saveAs` writes the text as it was when the dialog opened; a simulated test confirmed it (text typed meanwhile is not written, and the tab shows as saved). Whether KDE lets the user type meanwhile was not checked in the app. The owner decided (2026-12-15) that not saving that text is the intended behavior: no change request, `saveAs` of files with a path stays as it is, and untitled documents follow the same rule (decision 4).

## Risk

MEDIUM: the documents store is the center of the editor, and a mistake could lose typed text.

- No IPC contract, core, dependency or protected-path change; no new file written by the app.
- Guards: the existing tests of the store, tabs, save, watcher and save format stay unchanged and green; tests for every way of leaving an untitled document with text.
- Rollback: revert the squash commit.
