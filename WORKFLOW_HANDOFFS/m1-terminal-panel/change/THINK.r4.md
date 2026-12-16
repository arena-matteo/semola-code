# m1-terminal-panel — change CR-001, revision 4: the panel's switch as a column

Kind: change request. Baseline: `plan.r3.approved.json` (revision 3) and its PASS reports N1–N3. THINK r3 stays valid; only the place of the Terminal | Output switch in its decision 2 changes.

## Trigger

The owner tried the tabs of N3 in the app (2026-12-16) and asked to make the Terminal | Output switch vertical; everything else was fine. Asked where and how: at the left, with icons. The approved plan changes during execution, so it needs a new revision (K9).

## Evidence

- `src/app/Panel.svelte` has one header row: the switch, the terminals' tabs, the panel's ×. The switch is a `tablist` with `panel-tab-terminal` and `panel-tab-output`, which the layout tests use.
- With 14 terminals the switch takes about 140 px from the tabs (seen in N3).
- The activity bar at the left of the window is the model: icons, one above the other, names as tooltips.
- The panel can be as low as its minimum height: two icons of 28 px fit there.

## Decisions

1. **A column at the left of the panel**, about 36 px wide and as high as the panel, with two icon buttons: Terminal above, Output below. The active one is marked as in today's switch (background), with its icon in the panel's text color; the other is muted. The names are tooltips and accessible names, so nothing is lost for screen readers.
   - It stays a tab list (`aria-orientation="vertical"`), with the same ids: Up and Down move the focus, Enter or Space selects.
   - The header keeps the terminals' tabs, which now start at the left edge of the terminal, and the panel's ×. With Output it has only the ×.
   - The icons are drawn in the component (SVG, current color), as in the activity bar. No new theme token and no dependency.
2. **Checks.** Tests: the column's buttons, names, keys; the existing tests of the panel and the layout unchanged. Seen with WebKitGTK at the default and at the minimum height. The owner's check in the app, in a light and a dark theme.
3. **The rest of revision 3 goes on as planned**, with new step names: P3 is N4, P4 is N5, P5 is N6, P6–P8 are N7–N9.

## Not in this change

During the revision the owner also asked for the terminal's text to be colored with the chosen palette and theme ("una specie di prettier al testo scritto e mostrato dal terminale"). It is a new request: recorded in REQUEST.md, planned after this change is closed (K11).

## Impact (C2)

- **affected_paths**, **expected_collateral** and **invariants:** as in revision 3.
- **Removed:** the pending N4–N9, superseded by P3–P8.
- **Reopened:** S1–S4, N2 and N3, re-verified by P6-VERIFY.

## Safety net (C4)

Suite `terminal-panel`, unchanged command, before (P1, with the tests added by N3) and after (P7). No check is removed.

## Insertion (C3)

`new_milestone`: P1–P8 follow N3.

## Risk

HIGH, as for revision 3. The column itself is a change of layout. Rollback: revert the squash commit.

Contingencies: K1..K12 apply as written in change-assurance
