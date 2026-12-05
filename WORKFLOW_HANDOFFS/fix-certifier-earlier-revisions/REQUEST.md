# Original request: fix-certifier-earlier-revisions

Source: Claude Code session, owner messages of 2026-12-05.

Found while certifying EV-002 (task `roadmap`, plan r3): `certify_change.py` treated as completed only the steps reported against the immediately previous plan (r2). Steps S1–S3, completed under r1 and unchanged since, therefore failed gate G4 ("no execution report against the new plan"). EV-001 (r1 → r2) had passed only because r1 was the immediately previous plan.

Presented fix: a step counts as completed if it has a PASS report against an earlier approved revision and is unchanged since. Add a test for the case, and update the master template so the fix serves other projects too.

Owner reply (verbatim): "1: si. 2: procedi"

Protected path `skills/` changed with this explicit approval. The master template (`~/Documents/workspace/agent-workflow`) gets the same change, as for template 1.5.1.
