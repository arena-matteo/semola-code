# THINK: review-and-lessons

## Evidence (2026-12-17, `env/dev` d3fca8f)

- `CONTRIBUTING.md`, section "Workflow rules", has six rules and none asks for a code review. The first review before a merge (PR #84) found defects that the tests had not.
- The repository has no `.claude` folder; `.gitignore` excludes only `.claude/settings.local.json`.
- The portable skill is `skills/dev-lessons/SKILL.md` in the public repository arena-matteo/ai-dev-lessons (MIT, commit 4717d90): one text file, no script, no private data.
- The method's tools probe `.claude/skills` only as a last candidate. In a separate clone, `wf selftest` and `wf doctor` gave the same results with and without the skill.
- Markdown is outside prettier and `npm run verify`; CI runs `verify` on Linux only for a pull request with only records, docs and Markdown.

## Decisions

1. Copy the skill unchanged to `.claude/skills/dev-lessons/SKILL.md`. The protected folder `skills/` (the method) is not touched.
2. Add to `CONTRIBUTING.md`, "Workflow rules", as rule 7:

   > Every task, fix or change pull request gets a code review (`/code-review` in Claude Code, or an equivalent independent review) before the merge: after the owner's check, before the certificate (if any) and the final CI. Confirmed serious findings are reported to the owner and fixed before the merge. Every plan has this step. Promotions are excluded: the pull requests they bring were already reviewed.

3. After the list, add:

   > Lessons from past work are public in [arena-matteo/ai-dev-lessons](https://github.com/arena-matteo/ai-dev-lessons). The project skill `.claude/skills/dev-lessons` makes Claude Code read the matching topic. This repository's own rules win when they differ, and a new lesson is written only after the owner approves its text.

4. Review this pull request too, then CI and squash-merge into `env/dev`. The order of rule 7 applies; there is no certificate because this is a new small task, and no hand check because the app does not change.

## Risk

LOW: documentation and one instruction file for Claude Code; no code of the app. Rollback: revert the squash commit.
