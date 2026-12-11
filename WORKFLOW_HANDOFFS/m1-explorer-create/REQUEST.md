# REQUEST: m1-explorer-create

## Owner (2026-12-11)

> sì, procedi ma prima termina l'ultimo task

Next roadmap task (docs/ROADMAP.md, T21):

```text
Slug: m1-explorer-create
Intent: New File / New Folder actions (context menu, toolbar, command) accepting any name including dotfiles and no extension; validate OS-reserved names; open new file in a tab.
Task class: substantial
Context: KB §f decision 3; FX-02.
Constraints: Name validation shared between TS (instant feedback) and Rust (authoritative). Never overwrite an existing path. Plan ≤ 6 atomic steps.
Expected evidence: Rust tests: reserved names on Windows rules, existing-path refusal; e2e: create `.env.local`, `Makefile`, `a.b.c.yaml`, folder `x/y`.
Out of scope: Rename/delete/move.
Depends on: m1-explorer-multiroot
HIGH-risk triggers: file-system writes
```

## Owner's decisions (2026-12-11)

- Where the name is typed: "Riga nell'albero" (an editable row inside the chosen folder in the explorer; Enter creates, Esc cancels; the error under the row).
- Windows-reserved names on Linux and macOS: "Avviso, non blocco" (refused on Windows; created on Linux and macOS with a warning that the file will not be usable on Windows).
