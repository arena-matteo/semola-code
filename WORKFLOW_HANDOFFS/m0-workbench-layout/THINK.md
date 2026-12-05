# m0-workbench-layout: THINK (decision record)

## Evidence (collected 2026-12-05)

| Item | Value | Source |
| --- | --- | --- |
| Layout reference | VS Code: Activity Bar, Primary Side Bar, Editor (groups), Panel below the editor, Status Bar | KB §a [S65] |
| Front-end structure | `src/app/` holds bootstrap, workbench layout and focus management; `lib/i18n/` holds `t()`; stores per domain, including `layout`; components only read stores and call actions | ROADMAP §Module boundaries, §State management |
| Logging rule | Every task lists the events it adds, named `<area>.<action>`; front-end events go through `src/lib/log.ts` | ROADMAP §Logging (D13) |
| E2E toolchain | `npm run test:e2e` (WebDriver via tauri-driver) is a **proposal**. Not installed: no `test:e2e` script, no tauri-driver, no WebDriver client | ROADMAP §Quality gates; `package.json` |
| Screenshot tool | KDE Plasma on Wayland; `spectacle` is installed (`/usr/bin/spectacle`); grim and gnome-screenshot are not | `command -v` (2026-12-05) |
| Current UI | `App.svelte` is a centered placeholder showing the data directory and its warnings ("moves to the status bar with m1-status-bar") | `src/App.svelte` |
| Svelte | 5.60.2 (runes); `svelte/store` still available; Vitest runs in jsdom with the Svelte plugin (`vitest.config.ts`) | `package.json`, `vitest.config.ts` |

## Decisions

1. **No layout library.** Five regions and two splitters are a CSS grid plus a small splitter component. A library would add a dependency (a HIGH-risk trigger) for little gain.
2. **Layout model.** A pure TypeScript module, `src/app/layout/model.ts`, holds the state and actions and is fully unit-tested. `src/app/layout/store.ts` wraps it in a `svelte/store` writable, the single source of truth that components read.
   - **State:** `sidebarVisible`, `panelVisible`, `sidebarWidth`, `panelHeight`, `activeView` (`explorer` | `search`) and `activePanelTab` (`terminal` | `output`).
   - **Defaults:** both visible, width 260 px, height 220 px.
   - **Clamps:** the sidebar is 170–600 px wide and leaves at least 300 px to the editor. The panel is at least 100 px high and leaves at least 150 px to the editor. Clamps are recomputed when the window is resized.
   - **Activity bar:** clicking the active view toggles the sidebar; clicking another view shows it, as in VS Code.
3. **Components** live in `src/app/`:
   - `Workbench.svelte` (grid);
   - `ActivityBar.svelte`;
   - `Sidebar.svelte` (placeholder content per view);
   - `EditorArea.svelte` (tab strip with one "Welcome" tab, which shows the app title and the data-directory notice now in `App.svelte`);
   - `Panel.svelte` (tab strip: Terminal, Output; placeholder content);
   - `StatusBar.svelte` ("Portable" / "Not portable", with the warnings in its tooltip and a warning mark);
   - `Splitter.svelte`.

   `App.svelte` mounts `Workbench`. No real content: that is out of scope.
4. **Splitters.** Pointer drag uses pointer capture. The splitter is accessible: `role="separator"`, `aria-orientation`, `aria-valuenow`/`min`/`max`, focusable. Arrow keys move it by 10 px (50 px with Shift), and Home/End go to the limits. Double-click restores the default size.
5. **Keyboard.** Ctrl+B toggles the sidebar and Ctrl+J the panel; on macOS the keys are Cmd+B and Cmd+J. A pure `matchShortcut(event, isMac)` is tested. The window `keydown` listener calls `preventDefault` only on a match. `m1-command-palette` will move these into the command registry.
6. **Strings** go through `t(key)` in `src/lib/i18n/index.ts`: an English catalog plus a fallback to the key. `m1-i18n-foundation` replaces it while keeping the call sites.
7. **Log events (D13):**
   - `layout.toggle {region: sidebar|panel, visible, via: keyboard|activityBar|button}`;
   - `layout.resize {region, size}`, logged once at the end of a drag or key move, never on every pointer move;
   - `layout.view {view}` and `layout.panelTab {tab}`.
8. **E2E deviation.** The task's "e2e smoke screenshot" assumes the proposed WebDriver toolchain, which does not exist yet. Adding it means new dependencies (HIGH trigger) and per-OS driver work, which belongs to M0 tooling, not to this LOW-risk task. Instead:
   - **Component tests in jsdom:** `Workbench` mounted with Svelte's `mount`; five regions present; toggles hide and show the sidebar and panel; the shortcut handler is tested.
   - **A real screenshot:** the running app, captured with `spectacle -b -n -a` (active window only) into `evidence/workbench.png`. I look at it before committing.
   - **Owner check:** the owner confirms the five regions, the toggles and the splitter drag. The log shows the layout events.

   The deviation is declared here and in the plan, so the owner approves it with the plan.
9. **Persistence** of sizes is out of scope (`m1-layout-persistence`). Sizes reset at every launch.

## Assumptions

- U1: Svelte 5 `mount` works in Vitest's jsdom environment with the current config. If it does not, S2 adds `resolve.conditions: ["browser"]` to `vitest.config.ts`, which is within S2's paths.
- U2: `spectacle -b -n -a -o <file>` captures the active window on KDE Wayland without an interactive prompt. If it cannot, the owner takes the screenshot, or the owner's visual confirmation stands alone and the report says so.

## Risk

Not a HIGH-risk candidate:
- no new dependency;
- no file-system writes besides the existing log;
- no backend change;
- no process spawning (spectacle runs only in the smoke step, launched by me, not by the app).

Computed risk: **LOW**. Rollback: `git revert` of the task's commits.

Contingencies: K1..K12 apply as written in change-assurance
