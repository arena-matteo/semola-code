# m0-workbench-layout: THINK r2 (plan revision after S3)

## Why a revision

During the S4 launch smoke of plan r1 (2026-12-05) the owner tested the window and asked for more.

- **Functional test, all good.** Asked to try Ctrl+B, Ctrl+J, both splitters and the activity bar, the owner answered: "si funziona tutto". The log of that run has 20 `layout.toggle` (via keyboard, activityBar and button), 2 `layout.resize`, 5 `layout.view` and 2 `layout.panelTab` events.
- **New request**, in the same answer: "Riusciamo pur mantenendo questo layout ad usare piu colori e uno stile XCode-like?".
- **Choices.** Offered "now, in T04" or "later, as a theme in m1-themes", plus light, dark or follow the system, the owner chose "Ora, in T04 (Consigliato)" and "Segue il sistema (Consigliato)".

T04 is not delivered yet (no PR), so this is a plan revision, not a change-assurance change. S1–S3 are done and their definitions are unchanged. S4 of r1 had not been reported:
- its README and CHANGELOG edits stay in the working tree for S5;
- its screenshot (plain VS Code-like style, account name visible in the data-dir path) is discarded.

## Decisions added

10. **Xcode-like style, same five regions.** All colors are design tokens in `src/app/style/tokens.ts`, as two palettes, `light` and `dark`, with the same keys. Values are inspired by the macOS and Xcode system colors and contain nothing from Apple assets:
    - **Light:** navigator-like side bar and activity bar `#f5f5f7` family; editor `#ffffff`; hairline separators; accent blue `#007aff`.
    - **Dark:** editor `#1f1f24` family; side bar `#2a2a2f`; accent `#0a84ff`.
    - **"More colors":**
      - the activity-bar icons use the accent color when active, with a rounded highlight instead of the VS Code left border;
      - each view has its own icon tint (Explorer blue, Search orange);
      - panel tabs become a segmented control;
      - the status bar is a light or dark bar with a colored portability dot (green when portable, orange when not), plus the toggle buttons;
      - editor tabs are rounded;
      - splitters are 1 px hairlines with an invisible 6 px hit area.
    - **Font:** `-apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, sans-serif`, at 13 px.
11. **Accessible contrast.** A tested `contrast(a, b)` (WCAG 2 relative luminance) checks every text token against the backgrounds it is used on, at ≥ 4.5:1 in both palettes. Icon and border tokens are not text and are not checked.
12. **Color scheme.** `resolveScheme(setting, prefersDark)` gives `light` or `dark`.
    - The new optional settings key `ui.colorScheme` takes `"system"` (the default and the absent case), `"light"` or `"dark"`. An invalid value falls back to `"system"`.
    - `"system"` follows `matchMedia("(prefers-color-scheme: dark)")` and its change events.
    - The palette is applied as CSS custom properties on `document.documentElement`, together with `color-scheme`.
    - The key lets the smoke show both variants without changing the owner's desktop theme. Adding an optional key to `settings.json` is a data-format addition, approved with this plan. `m1-settings-layering` will include it in the schema.
13. **Log event** `ui.colorScheme {scheme, source: setting|system}`, logged at startup and on every change.

## Assumptions added

- U3: WebKitGTK reports `prefers-color-scheme` from the desktop. If it does not on this KDE system, "system" stays light here; the dark palette is still verified by tests and by the `ui.colorScheme: "dark"` smoke.

## Risk

Unchanged: **LOW**. No new dependency, no backend change. The only new write is by me during the smoke: `settings.json` in the git-ignored dev data dir, removed afterwards. Rollback: `git revert`.

Contingencies: K1..K12 apply as written in change-assurance
