# REQUEST: m1-layout-persistence

Roadmap task (docs/ROADMAP.md, T33):

```text
TASK REQUEST — paste into Promptizer
Slug: m1-layout-persistence
Intent: Persist sidebar/panel visibility and sizes per workspace in the data dir.
Task class: small_change
Context: UI-02. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m1-layout-persistence/.
Constraints: Stored in data/state/<workspace-hash>.json. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m1-layout-persistence, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Vitest; e2e restart keeps sizes.
Out of scope: Open tabs (m2-session-restore). Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m1-explorer-multiroot
Narrowest verification: npm run test -- --run layout-persist (PROPOSED; real command per project-context.md after M0)
HIGH-risk triggers: file-system writes
```

## Owner's words (2026-12-31)

> procedi, riprendiamo con il prossimo step in roadmap

> avrebbe senso anche lasciare in memoria l'ultimo progetto aperto in IDE? (come in VSCode, con possibilita ovviamente di aprirne uno nuovo)

Asked whether to widen this task with the reopening of the last project and the command Open Folder…, taken from T45 `m2-session-restore`:

> si, allarga il piano di T33 con riapertura ultimo progetto/cartella aperta in IDE

> integriamo un nuova scorciatoia per aprire anche una cartella nell'IDE, grazie

> anche uno per chiudere quella che c'e` e ti chiede di aprirne un'altra

## Proposed by the Planner, decided by approving the plan

Not in the roadmap text: the view of the side bar and the tab of the panel are remembered too; the layout is remembered also without a workspace; a folder without a layout of its own keeps the one on the screen; what Settings or a small window change by themselves is not saved. For the last project: a setting to turn it off; the command line wins; a closed project stays closed; Open Folder… replaces the open project; its key is Ctrl+Shift+O, Cmd+Shift+O on macOS; Close Folder and Open Another… has Ctrl+Shift+W, Cmd+Shift+W on macOS, and leaves the app empty when the dialog is cancelled.
