# Project Context Example

Keep this file short. It defines durable project architecture and non-negotiable boundaries; role procedures belong in scoped instructions or skills.

## Architecture

- Core roles: Promptizer -> Prompter -> Planner -> Executor.
- MCP Agent is optional and user-mediated; it supplies external evidence only.
- No agent invokes another agent/session automatically. Handoff payloads must be self-contained.
- Canonical handoffs are versioned JSON envelopes defined in `skills/agent-workflow/handoff.schema.json`; Markdown is their human-readable review view. Human approval belongs to the exact plan revision, not an AI assertion.
- Persist substantial Think/Plan records only within approved workspace scope; do not carry unnecessary secrets or personal data.

## Repository Conventions

- Agent definitions: `agents/*.agent.md` (or the location your AI tool loads agents from).
- Scoped instructions: `instructions/*.instructions.md` with applicable `applyTo` patterns.
- Reusable skills: `skills/*/SKILL.md`; load only when relevant.
- One-shot prompts (optional): `prompts/*.prompt.md`; do not use prompts as a substitute for an automated workflow skill.

## Safety and Preservation

- Protect secrets and sensitive personal or financial data; use masked examples.
- Do not run production writes, deployments, or destructive operations without explicit authorization.
- List frozen or protected paths here, with their required regression checks, before structural refactoring.
- Approvers for HIGH-risk plans (see `skills/approval-gate/SKILL.md`): <list of people or roles, or "none: one human acknowledges each trigger">.
- For late fixes, change requests, or evolutions on delivered work, follow `skills/change-assurance/SKILL.md`; list the project's regression suite commands here so baseline/post runs are repeatable.
- Keep business logic and operational semantics unchanged unless explicitly approved.

## Verification

- Use the narrowest existing deterministic check for each step.
- Validate generated artifacts, schemas, paths, and coverage/counters when those are the project contract.
- Mark each criterion PASS, FAIL, or BLOCKED with evidence; never report an unverified result as complete.
