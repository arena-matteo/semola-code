# THINK: perf-comment-path

## Evidence (2026-12-11, `env/dev` 725bd28)

- `scripts/perf/measure.py`, module docstring: "see src/app/ready-events.ts". The file is `src/lib/ready-events.ts` since feature-views S1.
- `grep -rn "src/app/ready-events" --include=*.py --include=*.md --include=*.ts --include=*.mjs .` outside `WORKFLOW_HANDOFFS/` finds only that line.

## Decisions

1. Replace the path in the docstring with `src/lib/ready-events.ts`; nothing else changes (no code, no behaviour).
2. Checks: `npm run verify` (unchanged) and the perf scripts' unit tests through it; PR into env/dev, CI green on the three systems, squash-merge.

## Risk

LOW: a comment. Rollback: revert the squash commit.
