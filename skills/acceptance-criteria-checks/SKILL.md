---
name: acceptance-criteria-checks
description: Turn vague acceptance criteria into the schema's `verification {kind, instruction, expected_result}` so the Executor can run them deterministically.
---

# Acceptance Criteria with Explicit Checks

The handoff schemas (`skills/agent-workflow/handoff.schema.json` for 1.0, `skills/agent-workflow/handoff.schema.v2.json` for 2.0; both `additionalProperties: false`) allow one check shape per criterion:

```json
"verification": {"kind": "command | observation", "instruction": "...", "expected_result": "...", "match": {"exit_code": 0, "regex": "5 passed"}}
```

`match` is optional and exists only in schema 2.0: it is the machine-checkable form of `expected_result` (`exit_code` equality and/or a `regex` searched in the combined output), evaluated by `wf check`. Add it to every `command` criterion that an exit code or a regex can decide; keep `expected_result` for the human reader. No other check fields exist (no timeouts, runner types, or failure-analysis blocks); they would fail validation. Put any extra detail inside `instruction` or `expected_result`.

## Choosing the kind

| Kind | Use when | `instruction` | `expected_result` |
| --- | --- | --- | --- |
| `command` | Any deterministic command can verify it: test, linter, validator, build, HTTP call, query, diff | The exact copy-pasteable command | A specific observable result: exit code, count, exact string |
| `observation` | Only if no command can verify it (last resort; say why) | An exact checklist | The specific state to observe; a human must record the review |

## Transformation

BAD (vague):
```json
{"id": "AC1", "condition": "API handles edge cases properly",
 "verification": {"kind": "observation", "instruction": "Look at the code", "expected_result": "Looks good"}}
```

GOOD (explicit):
```json
{"id": "AC1", "condition": "API returns 400 for an invalid request and 200 for a valid one",
 "verification": {"kind": "command", "instruction": "<test command> --filter 'api request validation'",
                  "expected_result": "2 passed, 0 failed"}}
```

More neutral examples:

| Domain | `instruction` | `expected_result` |
| --- | --- | --- |
| Schema change | `<schema inspect command>` filtered for the field | A line naming the field, its type, and required |
| HTTP endpoint | `<http call command> <endpoint>` printing only the status | `200` |
| Code quality | `<lint command> <path>` | `0 errors` |
| Data format | `<validator command> <file>` | `valid` |

## Rules for the Executor

1. Run the criterion's `instruction` unchanged and capture the full output.
2. PASS only if the output satisfies `expected_result`; otherwise FAIL (or BLOCKED when the check cannot run, naming the missing evidence).
3. A failed check follows `skills/feedback-loop/SKILL.md`; evidence goes in the report's criterion result (`skills/validate-output/SKILL.md`).

## Done when

- Every criterion has a `verification` with a kind, an instruction, and a specific expected result.
- Commands are copy-pasteable in the target environment and never invented.
- Expected results are specific ("5 passed, 0 failed", not "tests pass").
- `observation` is used only where no command can verify the criterion.
