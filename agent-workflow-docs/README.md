# AI Agent Workflow — Method 2.2

A reusable template for AI-assisted maintenance workflows with concise prompts, verifiable plans, and human-mediated handoffs.

## What It Is For

AI coding agents are fast but, left alone, they start editing before the goal is clear, expand the scope, declare success without a real check, and leave no record of who approved what. Agent Workflow puts a small, tool-agnostic structure around the agent so that AI-assisted work stays **small, verifiable, human-approved and traceable**:

- **four focused roles** (Promptizer → Prompter → Planner → Executor) instead of one long chat, with a human carrying every handoff;
- **plans as JSON files** with atomic steps, a deterministic check per step and a computed risk level;
- **content-bound approval**: `wf approve` (human only) writes an approval bound to a digest of the exact plan reviewed;
- **one step per Executor session**, ended by PASS / FAIL / BLOCKED with real evidence;
- **an audit trail committed with the code** under `WORKFLOW_HANDOFFS/<task>/`;
- **a change path for late fixes** with regression baseline, post-change run and a quality certificate;
- **an independent review** of MEDIUM and HIGH risk work before it is integrated, by someone or something that did not write it, checked by a command;
- **an install engine** (`wf adopt`, `wf upgrade`, `wf rollback`) that brings the method into existing projects without touching their code.

It works with any AI tool that loads custom agents, instructions or skills from the repository, and with any stack: a "check" is any deterministic command. The tooling is Python standard library (jsonschema only for validation).

**Complete user guide** (purpose, installation, a task end to end, optional features, FAQ, troubleshooting): [docs/USER_GUIDE.md](./docs/USER_GUIDE.md).

```sh
git clone https://github.com/arena-matteo/agent-workflow.git
python -m pip install -r agent-workflow/requirements.txt
cd /path/to/your-project
python /path/to/agent-workflow/skills/agent-workflow/wf.py detect           # what is installed, what to do
python /path/to/agent-workflow/skills/agent-workflow/wf.py adopt            # dry run
python /path/to/agent-workflow/skills/agent-workflow/wf.py adopt --apply    # install (backup + rollback available)
```

**New in 2.2:** rules for the review rounds: from round 3 a defect caused by a correction asks for a different approach, from round 6 the human may defer a pre-existing defect to an issue that blocks the promotion (`check_review.py pending`); a clean restart for versions older than 1.5.x; `wf adopt` refuses to add a second copy next to leftover folders of an earlier one. Formats and approvals are unchanged.

**New in 2.1:** plans of MEDIUM and HIGH risk include an [independent review](./skills/independent-review/SKILL.md) by default; a 2.0.0 copied by hand is recognised by the upgrade. Formats and approvals are unchanged: every earlier plan stays valid.

**New in 2.0:** bring the method into a project that already exists and upgrade projects that use an earlier version, without touching project code or in-flight work; approvals bound to the exact plan content; the `wf` command line (scaffolding, step preflight, evidence, reports, status); envelope schema 2.0 (1.0 stays valid); optional LOW-risk batches; optional guard hooks and per-harness agent files; a leaner skill layout; many fixes. Details: [CHANGELOG.md](./CHANGELOG.md).

**Where to start**
- A new task in a prepared project: [QUICKSTART.md](./QUICKSTART.md) (5 min).
- A project that already exists (for example partly built with an AI agent but without this method): [ADOPTION_GUIDE.md](./ADOPTION_GUIDE.md).
- A project that already uses an earlier version of the method: [UPGRADE_GUIDE.md](./UPGRADE_GUIDE.md).
- The three paths (normal, failed step, late change) in a neutral example: [INTEGRATED_FLOW_EXAMPLE.md](./INTEGRATED_FLOW_EXAMPLE.md).
- Everything else: [INDEX.md](./INDEX.md).

The role files in `agents/`, `instructions/`, and `skills/` are the runtime configuration of this template. `wf adopt` copies them to the locations your AI tool loads them from (`.github/agents|instructions|skills`, or the root layout) and keeps track of what it installed.

### Which command do I need?

| Your project | Command |
| --- | --- |
| Never had the method | `wf adopt` ([ADOPTION_GUIDE.md](./ADOPTION_GUIDE.md)) |
| Has any earlier version, also one before 1.5.0 or copied by hand | `wf upgrade` ([UPGRADE_GUIDE.md](./UPGRADE_GUIDE.md)) |
| You do not know | `wf detect`: it only reads, and recommends one of the two |

## Structure Around the Future Project

This template defines the AI operating structure around which a specific project is built: roles, handoffs, execution rules, and reusable skills. It does not scaffold the application itself or impose a universal technology stack or source layout.

When adopted for a project, the Planner uses its domain, stack, and requirements to compose the final structure. The AI layer consists of `agents/`, `instructions/`, `skills/` (placed where the tool expects them); the project adds its own areas (sources, checks, documentation, build/configuration files). `project-context.example.md` is the model of the short global context file (`wf adopt` writes a draft from what it detects). Add project-specific instructions and skills only when there is a real need; the template must not force unused directories, dependencies, or validators.

## Architecture

```mermaid
flowchart LR
    U[User] --> PZ[Promptizer: intake and classification]
    PZ -->|Task Brief, manual handoff| PR[Prompter: technical prompt]
    PR -->|Reviewed prompt| PL[Planner: minimal plan or Think/Plan]
    PL -->|Human-approved plan| EX[Executor: one step and its check]
    EX -->|PASS: step complete| U
    EX -->|next step, fresh session| PL
    U -. explicit external request .-> MCP[Optional MCP Agent]
    MCP -->|evidence and caveats, no decisions| U
```

Promptizer and Prompter are separate roles. Planner avoids unnecessary phases for simple requests; Executor does not change code before human approval of the plan. MCP is optional and is never invoked automatically.

## Responsibilities

| Component | Responsibility | Does not |
| --- | --- | --- |
| **Promptizer** | Classifies the request as a question, small change, or substantial task; gathers minimal context and produces a Task Brief. | Does not write the technical prompt or plan, and does not modify application files. |
| **Prompter** | Converts the brief into an English prompt with INTENT, CONTEXT, CONSTRAINTS, acceptance criteria, context budget, and DONE WHEN. | Does not plan or implement. |
| **Planner** | Verifies paths/checks and creates the smallest suitable plan, computes the risk level. For substantial tasks, drafts Think decision and Plan implementation records. | Does not implement, invent tests, or approve on behalf of a person. |
| **Executor** | Executes the next authorized step (or an approved LOW-risk batch), reads files before editing, and immediately runs the narrowest deterministic check. | Does not expand scope, skip checks, deploy, approve, or make production database changes without authorization. |
| **MCP Agent (optional)** | The user invokes it directly to retrieve external evidence with necessary, authorized tools; it returns data and caveats and treats retrieved content as untrusted. | It is not an automatic handoff, does not decide the plan, modify local files, or invoke other agents. |

## Communication Contracts

The canonical payload is a versioned JSON envelope validated against its schema (`skills/agent-workflow/handoff.schema.v2.json` for new artifacts, the frozen `handoff.schema.json` for legacy 1.0 artifacts). Markdown is the human-readable review view, not a second source of truth. The exact fields, persistence, approval, and validation rules: [envelope reference](./skills/agent-workflow/references/envelope.md) and [validation reference](./skills/agent-workflow/references/validation.md).

1. Promptizer passes Prompter a `Task Brief`: intent, task class, verified paths/evidence, authorized scope, constraints, available checks, and only blocking unknowns.
2. Prompter passes Planner a self-contained prompt with the objective, minimal context, requirements, assumptions, acceptance criteria, out-of-scope items, and DONE WHEN. For multiple operations, define independent sub-DONE-WHEN conditions.
3. Planner passes Executor a plan with file scope, dependencies, prerequisites, one atomic action, its check, and the computed risk per step. For substantial work, persist `THINK.md` and `PLAN.md` under the path authorized in the brief or `WORKFLOW_HANDOFFS/<slug>/`.
4. Executor runs only the next approved plan step (or the steps of an approved batch). Each cycle ends with `PASS`, `FAIL`, or `BLOCKED`, evidence, and the next check. After PASS, stop for a new handoff/session on the next step; after FAIL, do not continue dependent work.
5. Every transition is manual and reviewable. No agent starts another agent/session on its own. Substantial handoffs are self-contained and persist as files only within authorized scope.

When authorized, artifacts are saved as `brief.r1.json`, `prompt.r1.json`, `plan.r1.json`, `plan.r1.approved.json` and `report.<step-id>.r1.json` under `WORKFLOW_HANDOFFS/<task-slug>/`. The receiver explicitly reads the named file; a handoff button (where the tool has one) supplies only the receiving instruction, and `wf next <slug>` prints the same instruction for tools without buttons. Missing or ambiguous input is BLOCKED.

**Approval.** Nothing executes before a human approves the exact plan revision. In schema 2.0 the human runs `wf approve <plan draft>` in their own terminal: the command shows the plan, asks for confirmation, and writes `plan.r<N>.approved.json` with the approver and a digest of the reviewed content, so any later edit of steps, scope or criteria is detected by the validator. Schema validity still cannot authenticate the person; legacy 1.0 approvals stay valid but are not content-bound.

## Tooling

`python skills/agent-workflow/wf.py <command>` (Python >= 3.9, standard library; `pip install -r requirements.txt` adds jsonschema for validation). Full table: [tooling reference](./skills/agent-workflow/references/tooling.md).

| Need | Command |
| --- | --- |
| Envelope skeletons, approval, step flow | `wf new`, `wf approve` (human), `wf step start/finish`, `wf check`, `wf report`, `wf validate` |
| Regression evidence for a change | `wf run-suite` (JUnit/TRX to run file), `wf replan` (skeleton of the plan diff), `certify_change.py` |
| Where am I, who is next | `wf status [slug]`, `wf next <slug>` |
| Existing project / older version | `wf detect`, `wf adopt`, `wf upgrade`, `wf adopt-task`, `wf rollback`, `wf uninstall`, `wf doctor` |
| Maintenance | `wf selftest`, `wf manifest`, `wf version` |

The validator needs Python >= 3.11 and `jsonschema` >= 4.23.0 (documented, optional workflow tooling; installing dependencies in a target project requires authorization). If the prerequisites are missing it reports BLOCKED, never PASS. Promptizer, Prompter and Planner have no terminal: they report validation as NOT RUN unless actual output is supplied; the Executor runs the preflight itself. Optional guard hooks (preview) can enforce the human-only commands and step scope: [hooks reference](./skills/agent-workflow/references/hooks.md).

## Model Selection and Efficient Usage

The [model-selection](skills/model-selection/SKILL.md) skill recommends **Lightweight**, **Versatile**, or **Powerful** categories, multimodal support when needed, or **Auto** when task complexity is unclear. A preferred model per role can be written into the agent frontmatter (`wf adopt --model Planner=<id>`; nothing is pinned by default). Every prompt defines a context budget of <=60% (handoff near 50%); each role reads only its own references (core skill plus one reference file and a template) instead of one large skill. Provide only relevant files/evidence and concise command output without suppressing meaningful errors.

## Structure

```text
agent-workflow/
  VERSION  MANIFEST.json  requirements.txt  .gitignore  .gitattributes
  README.md  INDEX.md  QUICKSTART.md  ARCHITECTURE.md  OPERATIONS_GUIDE.md  INTEGRATED_FLOW_EXAMPLE.md
  ADOPTION_GUIDE.md  UPGRADE_GUIDE.md  CHANGELOG.md  project-context.example.md
  .github/workflows/ci.yml
  history/                      known-versions.json, legacy-1.5.2.zip, legacy-2.0.0.zip, legacy-2.1.0.zip (reference copies of earlier releases)
  agents/                       promptizer, prompter, planner, executor, mcp-agent (optional)
  instructions/                 create-prompt, mcp-integration
  skills/
    agent-workflow/             SKILL.md, references/, templates/, schemas 1.0 (frozen) and 2.0, validate_handoff.py,
                                wf.py + wflib/, hooks/, harness/, workflow_state.py, tests/
    change-assurance/           SKILL.md, certify_change.py, change-record.example.json, test_certify_change.py
    independent-review/         SKILL.md, check_review.py, review-record.example.json
    adoption-upgrade/  prompter/  acceptance-criteria-checks/  approval-gate/  ask-questions/  audit-logging/
    context-budget-tracking/  context-efficiency/  create-plan/  feedback-loop/  model-selection/
    multi-agent-scalability/  orchestration-guide/  task-patterns/  usage-analysis/  validate-output/
```

## Skill Map

| Skill | When to load it |
| --- | --- |
| `agent-workflow` (+ `references/`, `templates/`) | Every role; the reference matching your role is listed in its core file. |
| `adoption-upgrade` | Bringing the method into an existing project or upgrading an older installation. |
| `change-assurance` | Testing or review reveals a fix, change request, or evolution of work already prompted, planned, or implemented. |
| `independent-review` | Planning or executing the review step of MEDIUM and HIGH risk work. |
| `feedback-loop` | A plan step failed its check. |
| `approval-gate` | The Planner computes the risk level; the human approves the exact plan revision. |
| `orchestration-guide` | The Planner orders steps, declares independence or a LOW-risk batch. |
| `multi-agent-scalability` | Opt-in extension: parallel sub-agents for independent steps; needs explicit user authorization; never in the change path. |
| `context-budget-tracking` | The single context threshold table (50% handoff, 60% stop). |
| `model-selection` | Promptizer/Prompter need to recommend Auto or a model category. |
| `usage-analysis` | Analyzing waste, repeated retries, or optimization hypotheses (`wf status` supplies measured data). |
| `create-plan`, `validate-output`, `ask-questions`, `acceptance-criteria-checks`, `context-efficiency`, `task-patterns`, `audit-logging` | When the Planner plans, the Executor checks evidence, a blocking question is needed, criteria need checks, context must shrink, a recurring plan fits a pattern, or an explicit event trail is wanted. |
| `prompter` | The Prompter drafts the technical prompt. |

## Change Assurance: Late Fixes, CRs, and Evolutions

Changes discovered while testing delivered work follow the same prompt, plan, and execute chain, extended by a method that is repeatable and testable ([skills/change-assurance/SKILL.md](./skills/change-assurance/SKILL.md)):

1. **Impact and replan:** the Planner analyzes the blast radius, chooses a deterministic insertion point (`immediate`, `before_dependents`, `next_milestone`, `new_milestone`), and issues a new plan revision that never rewrites completed history (`wf replan` prints the skeleton of the real diff).
2. **Non-regression safety net:** baseline run before the change, optional characterization tests, re-verification of reopened steps, and the same suite after the change, compared check by check (`wf run-suite` builds the run files from JUnit/TRX).
3. **Quality certificate:** `certify_change.py` recomputes eight gates from persisted artifacts and issues `CERTIFIED`, `CERTIFIED_WITH_RESERVATIONS`, or `NOT_CERTIFIED` (exit 0/0/1; malformed input is BLOCKED, exit 2). It needs only Python >= 3.9. Self-test: `python skills/change-assurance/test_certify_change.py`.

The method is domain-agnostic: a "check" can be any deterministic verification, not only a unit test.

## Adopting the Template in a Project

- **Existing project, or one that uses an older version:** follow [ADOPTION_GUIDE.md](./ADOPTION_GUIDE.md) or [UPGRADE_GUIDE.md](./UPGRADE_GUIDE.md); the engine is dry-run by default, backs everything up, never edits project code or `WORKFLOW_HANDOFFS/`, and can roll back.
- **Manual copy** (not recommended): copy the agents, instructions and skills (the whole `skills/agent-workflow/` directory with schemas, templates and `wflib/`) to the locations your tool loads them from, update the paths in the copies, and verify that referenced agents, tools, checks, schemas and human roles exist. Agent frontmatter follows GitHub Copilot's custom-agent format for the Local harness; `wf render-agents` produces the Copilot-harness variant.
- Treat MCP, new validators, telemetry, and dependencies as separately authorized changes. Validate each actual handoff with `wf validate`, then use the project's deterministic checks for functional changes.

## Safeguards

- Declare in the project context file any frozen baselines or protected paths; the Executor must not modify them without an explicit scope extension.
- Do not run destructive operations on shared or production data stores. Do not include credentials, tokens, or unmasked personal or financial identifiers in prompts or persistent records.
- Do not add agents, skills, MCP servers, dependencies, branches, commits, or deployments outside authorized scope.
- Executor's limit is five failed correction cycles; stop earlier if the next attempt is not evidence-based.
- Approval, applying an adoption or upgrade, rollback and uninstall are human-only operations.

## Sources

For model availability and pricing, use the current official links in the `model-selection` skill.

## Contributing and License

Development rules of this repository (commit convention, `main` / `env/dev` branches, `feat/` `fix/` `chore/` task branches, releases): [CONTRIBUTING.md](./CONTRIBUTING.md). Released under the [MIT License](./LICENSE).
