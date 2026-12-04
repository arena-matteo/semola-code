# Original request: roadmap (verbatim)

Source: owner message in the Claude Code session of 2026-12-04, pasted as "PROMPT 3/3".

# PROMPT 3/3 — Roadmap decomposition into workflow-ready task requests (workflow task slug: roadmap)

Objective: Convert docs/FEATURES.md and docs/STACK_DECISION.md into docs/ROADMAP.md: an ordered backlog of milestones, each expressed as one or more self-contained task requests that can be pasted one at a time into the Promptizer stage of the installed agent-workflow template. Design-only; no application code.

Context:
- Template installed (agents/, skills/, instructions/, project-context.md). Rules that shape the backlog: no agent invokes another automatically; one Executor invocation = one approved atomic step; each task has its own slug under WORKFLOW_HANDOFFS/<task-slug>/; plans need explicit human approval of the exact revision; HIGH-risk triggers per skills/approval-gate/SKILL.md; any fix/change on already-delivered work goes through skills/change-assurance/SKILL.md (baseline → change → post → certify), never absorbed into a new feature task.
- Product: portable, cross-platform, light editor, VS Code/Xcode-like UX. Required features: multi-root project explorer with create file/folder of any extension; JSON/XML(+YAML/TOML if cheap) structure outline with click-to-jump; bottom integrated terminal; syntax detection/highlighting for most languages and extensions with Google-like/Xcode-like themes; formatter + user-defined formatting rules function; "suggest save format" (suggestion only); epoch converter; JSON/XML/text comparator; syntax-aware autocomplete.

Requirements:
1. Read FEATURES.md, STACK_DECISION.md, project-context.md; list inconsistencies in a "Decisions" section and resolve each with a stated rationale.
2. Define architecture once at the top of ROADMAP.md: module boundaries, frontend↔native IPC contract, state management, portable settings layout, extension points (themes, grammars, formatting rules, snippets).
3. Define milestones M0…Mn (M0 = runnable skeleton + CI + per-OS portable artifact). Each milestone contains 1–N tasks, each task being a ready-to-paste Promptizer request with: slug (kebab-case, unique), intent, task class, context, constraints, expected evidence, out-of-scope, dependency on earlier slugs, and narrowest verification command (proposed, marked as such until M0 defines the real toolchain).
4. Size each task so its plan is ≤ ~6 atomic steps; split larger work.
5. Define quality gates (lint, format, unit tests, e2e smoke, cold-start time and idle-RAM budgets proposed as numeric targets, Win/macOS/Linux build matrix) and the exact regression-suite commands to be written into project-context.md after M0, as a dedicated task `fill-project-context-regression` at the end of M0.
6. Mark which tasks are HIGH-risk candidates (new dependency, cross-platform packaging, terminal/PTY, file-system writes) so the human can plan approvals.
7. For every milestone, state demo script and acceptance criteria; map every FEATURES.md "Must" item to at least one task slug (coverage table).
8. Define git flow per task: branch `feat/<slug>`, atomic Conventional Commits per step, PR with criteria checklist after the task's last step. Reuse the repo hooks; never use a non-noreply identity.
9. Stop after writing the file; do not start any task.

Assumptions:
- CI via GitHub Actions; release artifacts built per OS on tag.
- Default UI language English, Italian localization from MVP.
- Numeric performance budgets are proposals pending M0 measurements.

Out of scope: implementing any task, editing project-context.md, creating WORKFLOW_HANDOFFS for the backlog tasks (created later when each task is run).

Acceptance criteria:
1. docs/ROADMAP.md contains: Decisions, Architecture, milestones M0…Mn, task list with all fields from requirement 3, coverage table, quality gates.
2. Every FEATURES.md "Must" ID appears in the coverage table mapped to ≥1 slug; no slug is duplicated; every dependency references an existing earlier slug.
3. No source code written.

Expected response format: canonical handoff JSON per template + milestone list (ID, goal, task count) + coverage-check result.

DONE WHEN: a scripted check confirms unique slugs, resolvable dependencies, and 100% coverage of "Must" IDs from FEATURES.md in the coverage table.
