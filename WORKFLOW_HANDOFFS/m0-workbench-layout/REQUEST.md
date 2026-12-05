# Original request: m0-workbench-layout

Source: Claude Code session, owner message of 2026-12-05 (verbatim): "avvia T04", answering the offer to start roadmap task T04.

Task request, as written in `docs/ROADMAP.md` (block T04, pasted verbatim):

```text
TASK REQUEST — paste into Promptizer
Slug: m0-workbench-layout
Intent: Build the static workbench: activity bar, collapsible left sidebar, tabbed editor area placeholder, bottom panel with tab strip, status bar; resizable splitters.
Task class: substantial
Context: UX reference VS Code/Xcode (KB §a, S65). Layout store per docs/ROADMAP.md §State management. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m0-workbench-layout/.
Constraints: No third-party layout library unless justified in the plan. Keyboard toggles: sidebar Ctrl/Cmd+B, panel Ctrl/Cmd+J. Strings go through a t() stub so m1-i18n-foundation can translate them. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m0-workbench-layout, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Vitest component tests for layout store (toggle, resize clamp); e2e smoke screenshot showing the five regions.
Out of scope: Real content in sidebar/panel; persistence of sizes (m1-layout-persistence). Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m0-tauri-scaffold
Narrowest verification: npm run test -- --run layout (PROPOSED until M0 defines the toolchain)
HIGH-risk triggers: none expected
```
