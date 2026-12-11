# REQUEST: perf-comment-path

## Owner (2026-12-11)

> sì, fai promo su main e correggi il commento

The comment: `scripts/perf/measure.py` (module docstring) still names `src/app/ready-events.ts`, which feature-views (PR #45) moved to `src/lib/ready-events.ts`; `scripts/` was outside that plan's paths, so the fix needs its own plan.
