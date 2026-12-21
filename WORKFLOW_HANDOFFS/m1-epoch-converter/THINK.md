# THINK: m1-epoch-converter, revision 1

## Evidence

- KB §l: arithmetic in `BigInt` nanoseconds, `Date` only for formatting, no `Temporal`; unit from the number of digits with a manual override; outputs ISO UTC, ISO in a zone, RFC 2822-like, relative, all four units; reverse from date and zone; zones from `Intl.supportedValuesOf('timeZone')` (availability in each webview unverified), local by default, UTC pinned; live "now" every second, pausable; a tab "Epoch" in the bottom panel.
- The bottom panel has two tabs, Terminal and Output (`src/app/Panel.svelte`, `PanelTab` in `src/app/layout/model.ts`); a feature module is a folder in `src/lib` listed in `docs/architecture/layers.json`, which changes only with the owner's approval in a plan (`m1-outline-json-xml` did it for `lib/outline`).
- Copying to the clipboard already exists (`src/app/commands/logs.ts`, terminal).
- The project has method 2.1.0: this plan has a review step recorded with `skills/independent-review/check_review.py`; T31 is its first trial on a real task.

## Decisions

1. **Module.** `src/lib/epoch`, layer `feature` in `docs/architecture/layers.json` (the trigger of this plan). A pure model (`epoch.ts`: parse, detect, convert, format) with no UI, and a view (`EpochView.svelte`) with its contributions (commands, EN and IT strings).
2. **Arithmetic.** Every value is a `BigInt` count of nanoseconds since 1970-01-01T00:00:00Z. `Date` is used only to read calendar fields and zone offsets, at millisecond precision; the digits below the millisecond come from the `BigInt`. Values outside the range of `Date` (±8.64e15 ms, about ±275 000 years) are converted between units but have no date: the view says so.
3. **Input.** An integer with an optional sign; spaces, `_`, `,` and `.` used as thousands separators are ignored. Unit **Auto** by the number of digits without sign: up to 11 seconds, 12-14 milliseconds, 15-17 microseconds, 18 or more nanoseconds (so 10, 13, 16 and 19 digits of today's dates fall in the middle); the detected unit is shown, and a selector (Auto, s, ms, µs, ns) overrides it. Anything else is an error shown under the field; nothing else changes.
4. **Outputs**, each with a copy button: ISO 8601 UTC with the fraction to the precision of the unit; ISO 8601 in the selected zone with its offset; an RFC 2822-like text in that zone; relative time (`Intl.RelativeTimeFormat`, in the app's language); the value in s, ms, µs and ns (s and ms truncated toward minus infinity, as epoch tools do, and said in the label).
5. **Reverse.** A date and time typed as `YYYY-MM-DD HH:MM[:SS[.fraction up to 9 digits]]` (or with `T`), read in the selected zone unless it ends with `Z` or an offset, gives the four units. A time that does not exist in the zone (spring forward) is moved forward by the gap; a time that exists twice (fall back) takes the earlier one; both cases are named under the result. The offset is found from `Intl.DateTimeFormat` with a bounded search, no table.
6. **Zone.** A list from `Intl.supportedValuesOf('timeZone')` when it exists, else UTC and the local zone only; UTC first, the local zone selected at the start. The choice lasts for the session: nothing is written to disk.
7. **Live "now".** The current time in the four units, updated every second while the tab is visible, with a pause button; each value has a copy button. It stops when the tab is hidden.
8. **Panel and commands.** A third icon "Epoch" in the column of the bottom panel; the command "Epoch: Open Converter" in the palette opens it. No default key. "Convert selection as epoch" stays in T55.
9. **Log.** `epoch.open` and `epoch.convert {direction, unit}`, never the values (letters only around the dot).
10. **Strings** in EN and IT, with the parity test; reference catalogs updated.
11. **Tests.** Vitest tables for the model: negative values, 19-digit nanoseconds, every unit boundary of Auto, separators, errors, values outside the range of `Date`, DST in Europe/Rome and America/New_York (both gaps and both overlaps), reverse with `Z` and offsets; tests of the view and of the panel tab; an end-to-end test in the mounted workbench (open with the command, type a value, read the outputs, copy, switch tab).
12. **Review.** Step S5 records the independent review (`/code-review` in a context of its own, as `project-context.md` says) in `WORKFLOW_HANDOFFS/m1-epoch-converter/review/`, after the owner's check and before the CI and the merge. Findings that are important are fixed, or rejected with a reason; the trial is described in the pull request (what worked, what did not).

## Owner's check (S4)

In the debug build: the Epoch icon and the command; a value of 10, 13, 16 and 19 digits; a negative value; the unit selector; a wrong input; the zone list and the local default; a date in Rome at 02:30 on the last Sunday of March and of October; the reverse; copy; live "now" and its pause; Italian and English; light and dark theme.

## Risk

MEDIUM: change of the module layers (`docs/architecture/layers.json`). No file writes, no IPC change, no new dependency. Rollback: revert of the squash commit.
