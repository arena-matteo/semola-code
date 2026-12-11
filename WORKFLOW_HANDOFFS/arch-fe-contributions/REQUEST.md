# Request (verbatim)

Owner, 2026-12-11, after A3 `arch-be4fe-crates` was merged:

> procedi

The next task in the approved order (ADR-0002, docs/ROADMAP.md §Architecture refactor) is A4, the last one. Its task request, as written in the roadmap:

```text
Slug: arch-fe-contributions
Intent: Each FE feature registers its contributions (commands, keys, settings, texts, views) with the shell; the catalog, keymap, settings schema and locales split per module and merged with uniqueness tests; Workbench.svelte reduced to the host; editor no longer imports workspace; the log client moves into lib/ipc.
Task class: substantial
Constraints: Command ids, keys, setting keys and texts do not change; the merged catalogs equal today's. No behaviour change: every existing test and the end-to-end scripts pass unchanged. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch chore/arch-fe-contributions from env/dev, PR into env/dev, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Tests that the merged catalogs equal today's; npm run verify; the baseline empty.
Out of scope: New features.
Depends on: arch-be4fe-crates
Narrowest verification: npm run verify
HIGH-risk triggers: more than 10 files
```
