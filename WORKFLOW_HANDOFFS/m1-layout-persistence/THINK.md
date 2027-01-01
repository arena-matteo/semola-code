# THINK: m1-layout-persistence, revision 1

## Evidence (2026-12-31)

- UI-02: the visibility and the sizes of the side bar and of the panel are to be remembered per workspace. Today they start from `DEFAULT_LAYOUT` at every launch, and the README says so.
- The app does not reopen the last workspace: without a folder on the command line it starts empty. The owner asked to have it now (2026-12-31); in the roadmap it is a part of T45 `m2-session-restore` (ED-12).
- The layout has one owner, the store in `src/app/layout`: visibility and size of the two regions, the view of the side bar, the tab of the panel. Every action passes through `actions.ts`.
- An untitled workspace is a set of folders, a saved one a `.semola-workspace` file. Both paths come from Rust, already canonical.
- Two things change the layout without the user: a smaller window clamps the sizes (`fitToContainer`), and Settings or Syntax Colors close the side bar while they are shown (`via: "tab"`).
- What the commands may touch is decided by the `Scope` of the session: the folders that the user chose in a dialog, in a workspace file or on the command line. Reopening a project gives that access again without a new choice.
- The paths of the command line are resolved in Rust before the window is shown. A folder on a network drive that does not answer may keep a call waiting for a long time.
- A folder can only be added today (Add Folder to Workspace…). In the check of T32 the owner looked for a way to open one, and found only the dialog for files, where a folder cannot be chosen.
- The atomic write and SHA-256 are already in `semola-core` (`fsutil`, `content::sha256_hex`). The terminal waits for the `startup` promise before it opens its shell. The roadmap already names `data/state/` and `data/recent.json`.

## Decisions: the layout

1. **One file per workspace**, `data/state/<hash>.json`, as the roadmap says. The hash is the first 32 hexadecimal digits of the SHA-256 of: the path of the workspace file; else the paths of the folders, sorted; else a fixed word for "no workspace". The front end sends the paths, Rust makes the name: no name of a file comes from the front end, and no path is written in the file.
2. **Two commands**, `read_workspace_state` and `write_workspace_state`. The file is an object with a section per subject; this task has only `layout`, and a write replaces its own section and keeps the others, so that T45 can add its own. Unknown sections are refused, 64 KB at most.
3. **What is remembered:** visible or not and size, for the side bar and the panel, as asked; also the view of the side bar and the tab of the panel, because a side bar that opens on another view is not the one that was left.
4. **Without a workspace** the layout is remembered too: it is what an empty start shows.
5. **Opening a folder or a workspace** applies its layout when it has one; else what is on the screen stays, and becomes its own at the first change. Adding a second folder to an untitled workspace makes another workspace: the layout on the screen goes with it.
6. **Only what the user chose is saved.** The size is that of the last gesture, not the one a small window imposes; a side bar closed by Settings or Syntax Colors counts as open. A restored size passes through the same limits as a gesture.
7. **When:** 300 ms after the last change, and at once before the workspace changes. Nothing is written when nothing changed. A change made in the last moment before closing may be lost: the app does not wait for it.
8. If the user moves something while the file is being read, what the user did wins.

## Decisions: the last project

9. **`data/recent.json`** holds the last workspace: its file, or its folders. **Rust alone writes and reads it**, from the folders the session already may touch: the front end never sends a path to remember, so it cannot gain access to a folder this way. It is written when the workspace changes (folder added or removed, workspace opened, saved or closed), atomically.
10. **At start** the last project opens again when the command line names nothing. A folder, a workspace or a file named there wins, and a start with only a file leaves the remembered project as it is. If the user had closed the project, the app starts empty.
11. **After the window is shown**, never before: the paths are resolved in the asynchronous command that hands over the startup workspace, so that a drive that does not answer cannot keep the window from appearing.
12. **What is no longer there:** a missing folder of several stays dimmed in the explorer, as in a workspace file today; when nothing is left, or the workspace file cannot be read, the app starts empty and says why in the explorer. `recent.json` is not changed by this: a drive connected again brings the project back at the next start.
13. **Setting** `workbench.reopenLastWorkspace` (default true), in the settings editor, read at start. Off: the app starts empty and still remembers, so that turning it on works at once.
14. **Command Open Folder…** (`workbench.action.files.openFolder`): the folder dialog, then the chosen folder replaces the open workspace; cancelled, nothing changes. In the palette and in the empty explorer, before Add Folder…. Open files stay open, as with Open Workspace… today. Key, asked by the owner: **Ctrl+Shift+O, Cmd+Shift+O on macOS**, next to Ctrl/Cmd+O, which opens a file. It is free in the app and in the editor. In VS Code that key goes to a symbol, which here is the Outline view; the one of VS Code for a folder is a sequence of two (Ctrl+K Ctrl+O), which the app does not have yet. Ctrl+Alt+O was left out: on Windows it is AltGr+O, a letter on some keyboards.
15. **Command Close Folder and Open Another…** (`workbench.action.closeAndOpenFolder`), asked by the owner, with the key **Ctrl+Shift+W, Cmd+Shift+W on macOS**, next to Ctrl/Cmd+W, which closes a tab. It closes the open project, then shows the folder dialog; cancelled, the app stays empty, and so it starts the next time. With no project open it only shows the dialog. Open files stay in their tabs, saved or not, as with Close Workspace today. The difference from Open Folder… is only what Cancel leaves. Close Workspace stays, without a key.
16. **Order at start:** settings, last project, its layout, then the terminal, so that a hidden panel starts no shell and a visible one starts in the project's folder.

## Decisions: both

17. **A missing, damaged or foreign file** gives an empty start with the layout of today, never an error that stops; each value is checked alone. The next change writes the file again.
18. **Log:** `state.read`, `state.write`, `layout.restore` and `workspace.reopen` with outcome and counts. No path and no hash in these; `workspace.open` keeps the path, as today.
19. **SonarQube is looked at early**, on the draft pull request, inside the review step.

## Owner's check (S5)

In the debug build: close and open the app with a folder open, with two folders, with a workspace file, with nothing open; close the project, then restart; rename the folder on disk, then restart; the setting off; Open Folder… with its key, from the palette and from the empty explorer; Close Folder and Open Another… with its key, also cancelled. Sizes and visibility after a restart; two folders with different layouts, passing from one to the other; a hidden panel starts no shell; the view of the side bar and the tab of the panel; Settings open while closing the app does not hide the side bar the next time; Italian texts.

## Out of scope

Open tabs, cursors, unsaved texts, size and place of the window (T45 `m2-session-restore`, whose text in the roadmap is brought up to date); a list of recent projects; a command to go back to the default layout (a double click on a bar already gives the default size); the explorer's open folders; cleaning old files of `data/state`, of about 200 bytes each.

## Limits that stay

- A folder that is moved or renamed is another workspace: it starts from the layout on the screen.
- Two windows of the app: the last change wins, for the layout and for the last project.
- `recent.json` holds the paths of the last project in clear, in the data directory, as the log already does.

## Alternatives not chosen

- Everything in `settings.json`: the user reads and edits that file, and it would change at every drag of a bar.
- The `.semola-workspace` file for the layout: it is the project's, often shared, and an untitled workspace has none.
- The browser's storage (`localStorage`): outside the data directory, so not portable.
- The front end remembers the paths and asks Rust to open them: any code in the page could then ask for any folder.
- All of T45 now: tabs and unsaved texts depend on the split view (`m2-split-view`) and need backups of their own.

## Risk

HIGH by two triggers: file-system writes, and a change of the IPC contract. The access given again at start is the point to review most: it comes only from a file that Rust wrote, holds only folders the user had chosen, and a setting turns it off. Rollback: revert of the squash commit; `data/state` and `data/recent.json` are then ignored and can be deleted.

## Order

After PR #94 (T32) is merged: both change `CHANGELOG.md`, `README.md` and `docs/ROADMAP.md`.
