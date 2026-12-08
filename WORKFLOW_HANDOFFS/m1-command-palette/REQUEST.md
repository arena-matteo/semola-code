# Original request: m1-command-palette

Source: Claude Code session, owner message of 2026-12-08 (verbatim): "avvia T13", after T12 was merged (PR #22).

Owner decisions taken before the plan (2026-12-08):

- Fuzzy search: "Own small matcher (Recommended)": a small matcher in `src/lib/commands`, no new dependency.
- Palette: "VS Code style (Recommended)": overlay at the top center, opened by Ctrl/Cmd+Shift+P and F1; each row shows the translated title (English also searchable) and its shortcut; arrows and Enter run, Esc closes and gives focus back.
- Recent commands: "Yes, for this session (Recommended)": kept in memory only, nothing written to the data dir.
- Verification: "Component tests + real-app check (Recommended)": Vitest for ranking, per-OS keymap, conflict detection and the palette running a command in the mounted workbench, then one owner check in the real app; no E2E suite yet.

Task request, as written in `docs/ROADMAP.md` (block T13, pasted verbatim):

```text
TASK REQUEST — paste into Promptizer
Slug: m1-command-palette
Intent: Command registry (id, title i18n key, handler, when), fuzzy command palette (Ctrl/Cmd+Shift+P), default per-OS keymap.
Task class: substantial
Context: KB §a; ED-08, ED-09. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m1-command-palette/.
Constraints: Every user action added later must register a command. Keymap is data (JSON) so ED-10 can override it. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m1-command-palette, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Vitest: fuzzy ranking, keymap per OS, conflict detection; e2e: run a command from the palette.
Out of scope: User overrides (m2-keybinding-overrides). Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m1-i18n-foundation
Narrowest verification: npm run test -- --run commands (PROPOSED; real command per project-context.md after M0)
HIGH-risk triggers: none expected
```
