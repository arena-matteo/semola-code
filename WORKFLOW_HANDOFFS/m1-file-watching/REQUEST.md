# REQUEST: m1-file-watching

## Owner (2026-12-11)

> cambio di programma. aggiornami sulla promo e continuiamo con T22

Next roadmap task (docs/ROADMAP.md, T22):

```text
Slug: m1-file-watching
Intent: notify-based watcher per root with debouncing and ignore globs; tree refresh; reload clean buffers, prompt for dirty ones.
Task class: substantial
Context: KB §f (S38); FX-04.
Constraints: Ignore .git, node_modules, target by default (setting). Fall back to PollWatcher when native watch fails. Plan ≤ 6 atomic steps.
Expected evidence: Rust test with temp dir events; e2e: external edit reloads clean buffer.
Out of scope: Search index.
Depends on: m1-explorer-multiroot
HIGH-risk triggers: new dependencies (notify, debouncer)
```

## Owner's decisions (2026-12-11)

- A file with unsaved changes changed on disk: "Bar in the editor" (Reload, which drops the changes, or Keep mine, after which the next save overwrites the disk; it does not block).
- A file open in a tab deleted or renamed on disk: "Stays, marked" (the text stays, the name is struck through with "(deleted)"; Save creates it again).
- Files opened from the Open dialog outside the workspace folders: "Yes, them too" (each watched on its own: its folder, not the subfolders).
