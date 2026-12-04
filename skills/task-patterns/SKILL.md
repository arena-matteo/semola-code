---
name: task-patterns
description: Reusable plan templates for common recurring tasks
---

# Task Patterns Library

Pre-built plan templates for recurring tasks. Copy, customize, and use.

## Available Patterns

### 1. Add Data Model Field

**When:** Adding a new field to an existing data model

**Steps:**
1. Create migration file
2. Add field to data model definition
3. Update tests
4. Verify backward compatibility

**Checks:**
- Migration syntax validation
- Model definition compiles/loads
- Test coverage (existing tests pass)
- Backward compat test (old records migrate)

**Effort:** 30 min  
**Risk:** Low (backward compatible)

---

### 2. Create REST Endpoint

**When:** Adding a new API route

**Steps:**
1. Create controller method
2. Add route in router
3. Write unit tests
4. Write integration tests
5. Document endpoint (API specification)

**Checks:**
- Linter passes (`<lint command>`)
- Unit tests pass
- Integration tests pass
- Endpoint responds with correct status codes

**Effort:** 45 min  
**Risk:** Medium (depends on auth, error handling)

---

### 3. Add Unit Tests

**When:** Existing code has gaps

**Steps:**
1. Identify untested functions
2. Write tests for happy path
3. Write tests for error cases
4. Write tests for edge cases
5. Verify coverage increases to >80%

**Checks:**
- `<test command>` passes
- Coverage report shows >80% for affected functions
- No test flakes (runs 3x cleanly)

**Effort:** 1â€“2 hours  
**Risk:** Low (non-production code)

---

### 4. Refactor Function

**When:** Improving code quality, reducing duplication

**Steps:**
1. Understand original behavior (read code + tests)
2. Identify refactoring strategy
3. Implement refactored version
4. Run existing tests (should not change)
5. Run linter + formatter
6. Code review (manual)

**Checks:**
- All existing tests pass (behavior unchanged)
- Linter 0 errors
- Code review approval (manual)

**Effort:** 1â€“3 hours  
**Risk:** Medium (behavior-preserving required)

---

### 5. Update Dependencies

**When:** Bumping package versions

**Steps:**
1. Identify dependencies to update
2. Run `<dependency update command>`
3. Run full test suite
4. Check for breaking changes in CHANGELOG
5. Update any affected code
6. Verify deployment

**Checks:**
- `<test command>` passes
- `<dependency audit command>` shows 0 critical/high vulns
- Application starts without errors
- Smoke tests pass

**Effort:** 1â€“4 hours  
**Risk:** High (can introduce breaking changes)

---

### 6. Add Feature Flag

**When:** Gradual rollout or A/B testing

**Steps:**
1. Create flag config (in your flag/config system)
2. Add flag check in code
3. Add tests for both flag states
4. Document rollout strategy
5. Monitor rollout

**Checks:**
- Feature is disabled: original behavior
- Feature is enabled: new behavior works
- Tests pass for both states
- No config syntax errors

**Effort:** 1â€“2 hours  
**Risk:** Low (can be toggled off)

---

### 7. Add Authentication to Endpoint

**When:** Securing an existing route

**Steps:**
1. Add middleware to route
2. Update route handler (use auth context)
3. Write tests (authenticated and unauthenticated)
4. Update documentation
5. Plan rollout (backward compat?)

**Checks:**
- Authenticated request: 200 (success)
- Unauthenticated request: 401
- Invalid token: 401
- Existing tests still pass

**Effort:** 1â€“2 hours  
**Risk:** High (can break existing clients)

---

### 8. Add Logging to Function

**When:** Debugging or audit trail

**Steps:**
1. Add logger import/setup
2. Add log statements at key points (entry, exit, errors)
3. Verify logs appear in correct format
4. Test in local environment
5. Monitor in staging

**Checks:**
- Logs contain expected fields (timestamp, level, message)
- No sensitive data in logs
- Log level appropriate (info/debug/error)
- Tests still pass

**Effort:** 30 min  
**Risk:** Low (non-functional change)

---

### 9. Create Database Seed Script

**When:** Populating test/demo data

**Steps:**
1. Create seed file with sample data
2. Add script entry to the project's task runner/manifest
3. Test seed script (creates correct records)
4. Verify data consistency
5. Document how to run

**Checks:**
- Seed script runs without errors
- Expected number of records created
- Data conforms to schema
- Can be run multiple times safely

**Effort:** 45 min  
**Risk:** Low (dev-only, usually)

---

### 10. Add Error Handling to Endpoint

**When:** Making endpoints more robust

**Steps:**
1. Identify missing error cases
2. Add error handling or validation
3. Return appropriate status codes/error results
4. Test all error cases
5. Update API documentation

**Checks:**
- Error cases return correct status (400/404/500)
- Error response format is consistent
- Tests cover happy path + error paths
- No unhandled errors or rejected operations

**Effort:** 1â€“2 hours  
**Risk:** Medium (must not change success case)

---

### 11. Late Fix / Change Request / Evolution on Delivered Work

**When:** Testing or review of already-implemented work reveals a fix, CR, or new activity

**Files:** none; see [change-assurance](../change-assurance/SKILL.md) (method C0â€“C6, change record, certifier)

**Steps (roles):**
1. `pin` â€” characterization tests where the impacted path has no check (optional)
2. `baseline` â€” run the regression suite before the change
3. `change` â€” implement the fix/CR/evolution at the chosen insertion point
4. `verify` â€” re-verify reopened completed steps
5. `post` â€” run the same suite again
6. `certify` â€” `certify_change.py` on the change record

**Checks:**
- Baseline and post runs use the same suite; no PASSâ†’FAIL regression
- Every CRn/REGn criterion is covered by a step
- Certificate verdict is CERTIFIED (or reservations accepted by a human)

**Effort:** depends on the change; add 2â€“3 steps of overhead  
**Risk:** Medium (touches delivered, tested behavior)

---

## How to Use a Pattern

1. **Find the pattern** that matches your task
2. **Copy the outline** from this file
3. **Customize** for your project:
   - Replace file paths
   - Update command/check commands
   - Adjust effort/risk if needed
4. **Map it onto the plan schema**: each outline step becomes a plan step (`id`, `action`, `paths`, `depends_on`, `acceptance_refs`, `verification {kind, instruction, expected_result}`); outline `rollback_procedure` text goes into the plan's `decision_record`. The handoff schema (`additionalProperties: false`) rejects outline-only fields.
5. **Merge into your plan** and add the pattern's acceptance criteria
6. **Run normally** through Executor

## Pattern Outline Format (illustrative, not a handoff)

This outline is a planning aid only. It is never validated or handed off as-is; the mapping above produces the real plan.

```json
{
  "pattern_id": "add-database-field",
  "pattern_name": "Add Data Model Field",
  "version": "1.0",
  "created_at": "2024-01-01T00:00:00Z",
  "description": "Adding a new field to an existing data model",
  "when_to_use": ["Adding a new field", "Schema extension"],
  "when_not_to_use": ["Removing fields", "Breaking schema changes"],
  "effort_estimate_minutes": 30,
  "risk_level": "low",
  "prerequisites": [
    "Migration tooling configured",
    "Data model layer available"
  ],
  "steps": [
    {
      "id": "step-1",
      "action": "Create migration file",
      "example_command": "<migration create command> add-subscription-tier",
      "files_affected": ["db/migrations/<timestamp>_add_<field>"],
      "verification": {
        "type": "command",
        "command": "<show file command> db/migrations/<timestamp>_add_<field>",
        "expected_output": "<field>"
      }
    },
    {
      "id": "step-2",
      "action": "Add field to data model",
      "files_affected": ["src/models/account"],
      "depends_on": ["step-1"],
      "verification": {
        "type": "test_runner",
        "command": "<test command> --filter 'account model'",
        "expected_output": "passing"
      }
    }
  ],
  "acceptance_criteria": [
    {
      "id": "crit-1",
      "condition": "New field appears in schema",
      "verification": {
        "type": "command",
        "command": "<schema inspect command> | grep <field>",
        "expected_output": "<field> | <type>"
      }
    }
  ],
  "rollback_procedure": {
    "type": "command",
    "commands": ["<migration rollback command>"]
  },
  "references": [
    "<link to your migration tool documentation>"
  ]
}
```

## Contributing a New Pattern

1. Add a numbered section to this file following the outline above
2. Include at least 3 realistic examples written with neutral placeholders
3. Test the pattern on 2â€“3 actual tasks
4. Document caveats and variations

---

## Done When

- The outline maps cleanly onto the plan schema
- All steps are atomic and testable
- Each check command is copy-pasteable
- Effort and risk estimates are realistic
- Pattern has been used successfully â‰¥2 times
