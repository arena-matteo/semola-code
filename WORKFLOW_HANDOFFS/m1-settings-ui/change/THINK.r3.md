# m1-settings-ui — change CR-001 (revision 3): the search bar stays visible

Kind: change_request. Baseline: `plan.r2.approved.json` (revision 2) and its PASS reports S1–S3, C1–C4.

## Trigger

At the owner's check of C5 (2026-12-13/14), points 1–5 of the sections passed ("tutto il resto è ok", `evidence/C5.owner-check.partial.txt`), and a new request: "ho una CR da richiedere la barra di ricerca se scorro con tasto scrol del mouse deve rimanere visibile sempre, non si deve togliere" (two screenshots: the header with the title, the search field and Open settings.json scrolls away with the settings).

The approved plan changes during execution (K9): C5-CHECK stopped at its boundary without a report; this revision removes the pending C5–C8 and adds a short cycle that closes CR-001 with the new request in it.

## Evidence (`change/m1-settings-ui-sections` 7a8a9c8)

- `src/app/SettingsView.svelte`: `.settings` is the scrolling element (`overflow: auto`) and holds the header, the count and the layout (index and sections); the index is `position: sticky; top: 0` inside it, so only the index stays.

## Decisions

7. **Fixed header.** The Settings tab becomes a column: the header (title, search, Open settings.json) and the count line stay at the top and never scroll; only the area below (the index and the sections) scrolls. The index stays visible at the top of that area; the section-in-view marking observes that area.
8. **Test.** The header is outside the scrolling area and the scrolling area holds the index and the sections (structure check; jsdom does not lay out).
9. **Docs.** README Settings editor: the search stays at the top while the settings scroll.

## Impact (C2)

- **affected_paths:** as revision 2 (every path CR-001 changed) — `src/lib/settings/schema.ts`, `src/lib/settings/form.ts`, the four `settings.json` contributions, `src/app/SettingsView.svelte`, the workbench and reference locales, `src/lib/settings/form.test.ts`, `src/lib/settings/settings.test.ts`, `src/app/settings-view.test.ts`, `src/app/settings-workbench.test.ts`, `README.md`, `CHANGELOG.md`.
- **Reopened:** S1–S3 and C2–C4, re-verified by D4-VERIFY after the owner's check (D3).
- **Invariants:** as revision 2.

## Insertion (C3)

`new_milestone`: every revision 2 step up to C4 is complete; the pending C5–C8 are removed (superseded by D3–D6); D1–D6 follow C4.

## Risk

Unchanged for the task; this revision moves the header out of the scrolling area only. Rollback: revert the squash commit.

Contingencies: K1..K12 apply as written in change-assurance
