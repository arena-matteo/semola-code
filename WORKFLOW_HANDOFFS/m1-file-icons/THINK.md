# THINK: m1-file-icons

## Evidence (2026-12-17, `env/dev` fd36c12)

- A row of `src/lib/explorer/Explorer.svelte` shows an arrow and the name; only the rows in view are in the DOM (22 px each). A tab of `src/lib/editor/TabStrip.svelte` shows only the name.
- `detectLanguage({ path })` (`src/lib/languages`) finds the language from the name alone; `files.associations` is read beside it. Both are in memory: no file is opened.
- The explorer and the editor are two features and must not import each other (`docs/architecture/layers.json`). `src/lib/ui` is a platform module that both may import, and it may import `src/lib/languages`: no new module is needed.
- A palette's color is the variable `--wb-syntax-c-<category>`, the theme's is `--wb-syntax-<token>`. Both are checked for contrast on the editor's background only, not on the side bar's.
- `src/lib/terminal/TerminalView.svelte` already follows theme and palette changes with a `MutationObserver`.

## Decisions

1. **Icons drawn for Semola Code.** About 20 simple SVG shapes in the code, one color each. No icon set, no dependency, no brand logo, no license to carry. The risk that the roadmap names (third-party assets) falls away.
2. **Kinds** (`src/lib/ui/file-icons.ts`). A file's kind comes, in this order, from special names (package.json, Dockerfile, LICENSE, README, .gitignore, lock files...), `files.associations`, the language by name, then the extension for what is not a language (images, archives, fonts, audio and video, PDF, programs). Anything else is a plain file. A folder's kind comes from its name (src, test, docs, .git, node_modules, build output, assets, config), else a plain folder; each has an open and a closed shape. Results are kept per name.
3. **Colors** (`src/lib/ui/file-colors.ts`). Each kind has one syntax category: the palette's color, else the theme's, so the explorer, the editor and the terminal agree. Generated and hidden-by-habit folders (node_modules, .git, build output) take the comment color.
4. **Icon and name are colored** (owner, B). The color is moved toward the side bar's text until it reaches 4.5:1 on the side bar, also on a selected and a hovered row; every bundled theme is tested.
5. **Setting** `explorer.colorNames`, on by default, as the terminal has `terminal.colorText`: off, only the icon is colored.
6. **Tabs**: the same icon before the name. The name of a tab keeps its normal color, because it already tells the active, modified and deleted tabs. The request is about the explorer.
7. Workspace roots keep their bold name with a folder icon. Hidden and unreachable entries stay faded. Icons are hidden from screen readers: the name says everything.
8. A change of theme, palette, `files.associations` or setting shows at once.
9. **Git status later** (T65): with colored names it must use another sign, a letter at the right of the row. Recorded in the roadmap.
10. `docs/ROADMAP.md`, "Git flow per task", step 5 gets the code review before the merge (finding 4 of the review of PR #85).
11. Order of the last steps (rule 7 of `CONTRIBUTING.md`): owner's check, code review, fixes, final CI, merge. S5 and S6 may change the code of this task only, for defects: a defect found by the owner after the owner confirms it is one, a confirmed finding of the review with its test. A new request goes to the backlog.

## Speed

A folder with 10,000 entries: the time of a scroll step is measured before and after and recorded; the limit is 16 ms.

## Risk

MEDIUM: the explorer and the tabs change their look; no file access, no IPC, no dependency. Rollback: revert the squash commit.
