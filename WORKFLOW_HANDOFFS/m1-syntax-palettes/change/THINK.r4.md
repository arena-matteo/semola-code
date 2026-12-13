# m1-syntax-palettes — change CR-002 (revision 4): Light/Dark of the whole app, the explorer out of the way

Kind: change_request. Baseline: `plan.r3.approved.json` (revision 3) and its PASS reports S1–S6, F1–F7, F9–F13.

## Trigger

At the F6 check of CR-001 the owner wrote: "due piccole modifiche: 1 - se clicco su scuro momentaneamente cambia il tema in dark 2 - sia se apro impostazioni che se apro colori della sintassi si collassa l'esplora risorse. Aggiungi questo". These were requests ("Aggiungi questo"), and the agent read them as defects to exclude: CR-001 revision 3 even added a test that pins the opposite. After the merge of CR-001 (PR #65) the owner, with screenshots (the tab with the explorer open: the preview drops below the categories; without it: side by side): "quando vado su 'Syntax color palettes' ho la finestra dell'app cosi anziche cosi, correggilo. quando cambio light/dark qui non cambia il tema di tutta l'app oltre a quello della palette, correggilo".

Answers (AskUserQuestion, 2026-12-13): Light/Dark "Diventa l'impostazione" (it changes and saves the app's Color scheme, as Settings does); the explorer "1 e 2": it closes when Settings or Syntax Colors opens, opens again by itself when a file tab is shown again or those tabs close (if it was open before), and the user can always open it by hand (then it stays open).

## Evidence (`env/dev` e538c46)

- `SyntaxColorsView.svelte`: `variant` is local state; the switch changes only the preview (CR-001 THINK r2 12). `syntax-colors-workbench.test.ts` asserts that Dark writes no setting and that the side bar stays (CR-001 THINK r3 19): the opposite of this request.
- `Workbench.svelte`: `openSettings` and `openSyntaxColors` call `documents.showSpecial`; the side bar follows only `layout.toggle`, the activity bar and the view commands (`app/layout/actions.ts`, sources `keyboard`, `activityBar`, `button`, `palette`).
- `ui.colorScheme` is written only by the Settings tab through the settings store; the theme controller follows it at once.

## Decisions

23. **Light/Dark is the app's Color scheme.** The switch shows the scheme in use (`light` or `dark`, also when the setting is `system`); a click saves `ui.colorScheme` (`light` or `dark`) through the settings store, so the whole app, the preview and the colors being edited follow; logged as any settings change. A failed save is said in the tab.
24. **The explorer makes room.** When the active tab becomes Settings or Syntax Colors and the side bar is visible, it closes (`layout.toggle {region: sidebar, visible: false, via: "tab"}`) and the workbench remembers that it closed it. When a document tab becomes active, or no tab is left, and the workbench had closed it, it opens again (`via: "tab"`). A toggle by the user in between (keyboard, activity bar, button, palette) clears that memory, so the user's choice wins. Moving between Settings and Syntax Colors changes nothing.
25. **Tests.** The two tests of `syntax-colors-workbench.test.ts` that pinned the old behavior are replaced (declared in `allowed_removals`): opening Settings and Syntax Colors closes the side bar and returning to a file opens it again; a manual reopen is kept; Dark in the tab saves `ui.colorScheme: dark` and the app's scheme follows. The tab's unit tests follow the switch's new effect.
26. **Docs.** README (Syntax colors, Settings) and CHANGELOG.

## Impact (C2)

- **affected_paths:** `src/app/SyntaxColorsView.svelte`, `src/app/Workbench.svelte`, `src/app/layout`, `src/app/syntax-colors.test.ts`, `src/app/syntax-colors-workbench.test.ts`, `src/app/settings-workbench.test.ts`, `src/app/contributions/workbench/locales`, `src/app/contributions/reference`, `README.md`, `CHANGELOG.md`.
- **Reopened:** the completed steps whose paths include an affected path (S1–S5, F2–F5, F10, F11), re-verified by H6-VERIFY after the owner's check (H5).
- **Invariants:** palette files, format, ids; the order of layers; the 32 categories; export and import; the color picker; the Settings tab's content; Ctrl+B and the activity bar unchanged; IT and EN parity; no colors in logs.

## Safety net (C4)

Suite `palettes-ux` plus `settings-workbench.test.ts` and `layout/workbench-layout.test.ts`; the two replaced test ids are `allowed_removals`.

## Insertion (C3)

`new_milestone`: every revision 3 step is complete; H1–H8 follow F13.

## Risk

Unchanged for the task (HIGH: file-system writes); this change writes one more setting through the existing store and moves no file. Rollback: revert the squash commit.

Contingencies: K1..K12 apply as written in change-assurance
