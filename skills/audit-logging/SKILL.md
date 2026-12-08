---
name: audit-logging
description: Maintain an append-only event log of workflow transitions for compliance and debugging
---

# Workflow Audit Logging

## Purpose

Track workflow events (task creation, approvals, failures) in an append-only log
for debugging, compliance, and progress visibility.

## Audit Log Format

**File:** `.workflow-audit.jsonl` (one JSON record per line, never overwritten)

**Example events** (abbreviated: real lines use the standard `json.dumps` separators `": "` and `", "` and microsecond timestamps):
```jsonl
{"timestamp":"2024-01-01T10:00:00Z","task_id":"task-123","event":"task_created","created_by":"alice@example.com","intent":"Add user authentication"}
{"timestamp":"2024-01-01T10:15:00Z","task_id":"task-123","event":"stage_complete","stage":"brief","producer":"Promptizer","status":"pending"}
{"timestamp":"2024-01-01T10:20:00Z","task_id":"task-123","event":"approval","stage":"prompt","approved_by":"alice@example.com","revision":1}
{"timestamp":"2024-01-01T10:30:00Z","task_id":"task-123","event":"execution_start","step_id":"step-1","actor":"Executor"}
{"timestamp":"2024-01-01T10:35:00Z","task_id":"task-123","event":"execution_complete","step_id":"step-1","status":"PASS","attempt":1}
{"timestamp":"2024-01-01T10:40:00Z","task_id":"task-123","event":"blocker","description":"Test dependency missing","resolution_path":"install missing dependency"}
{"timestamp":"2024-01-01T10:45:00Z","task_id":"task-123","event":"blocker_resolved","blocker_index":0}
```

## Event Types

| Event | Trigger | Details |
|-------|---------|---------|
| **task_created** | User initiates workflow | `created_by`, `intent` |
| **stage_complete** | Agent finishes a stage | `stage` (brief\|prompt\|plan\|report), `producer`, `status` (pending\|approved\|failed) |
| **approval** | Human approves a stage | `stage`, `approved_by`, `revision` |
| **execution_start** | Executor begins a step | `step_id`, `actor` |
| **execution_complete** | Executor finishes a step | `step_id`, `status` (PASS\|FAIL\|BLOCKED), `attempt` (1–5) |
| **blocker** | Work is blocked | `description`, optional `resolution_path` |
| **blocker_resolved** | Blocker is unblocked | `blocker_index` |
| **checkpoint** | Workflow checkpoint | `name`, `description`, optional `files` |

## Querying the Audit Log

### CLI — View Timeline
```bash
python skills/audit-logging/audit_log.py task-123 timeline
```

Output:
```
📋 Audit Timeline for task-123

[2024-01-01T10:00:00Z] task_created: created_by=alice@example.com | intent=Add user authentication
[2024-01-01T10:15:00Z] stage_complete: stage=brief | producer=Promptizer | status=pending
[2024-01-01T10:20:00Z] approval: stage=prompt | approved_by=alice@example.com | revision=1
[2024-01-01T10:30:00Z] execution_start: step_id=step-1 | actor=Executor
[2024-01-01T10:35:00Z] execution_complete: step_id=step-1 | status=PASS | attempt=1
```

### CLI — Export to JSON
```bash
python skills/audit-logging/audit_log.py task-123 export output.json
```

Creates `output.json` with all events for further analysis (Excel, dashboards, etc.)

### Common Queries (use grep/jq on JSONL)

**All approvals for a task:**
```bash
grep -E '"event": ?"approval"' WORKFLOW_HANDOFFS/task-123/.workflow-audit.jsonl
```

**All failures:**
```bash
grep -E '"status": ?"FAIL"' WORKFLOW_HANDOFFS/task-123/.workflow-audit.jsonl
```

**Timeline from day X:**
```bash
grep '"2024-01-01T' WORKFLOW_HANDOFFS/task-123/.workflow-audit.jsonl
```

## Integration Points

Only a role with a terminal (the Executor) or the human can run these scripts; Promptizer, Prompter and Planner have no terminal. `wf status <slug>` derives progress from the handoff artifacts themselves and needs no manual log; use this audit log when you want an explicit event trail.

### At intake (human)
```python
from audit_log import AuditLog

logger = AuditLog("task-123")
logger.log_task_created(created_by="alice@example.com", intent="Add authentication")
```

### For Executor
```python
logger.log_execution_start("step-1", "Executor")
# ... run step ...
logger.log_execution_complete("step-1", status="PASS", attempt=1)
```

### For Planner/Human
```python
logger.log_blocker("Missing dependency", resolution_path="install the missing dependency")
# ... resolve ...
logger.log_blocker_resolved(0)
```

## Audit Log Properties

✅ **Append-only by design** — the tool only appends; it does not prevent someone from editing the file  
✅ **Timestamped** — Every event has UTC timestamp  
✅ **Queryable** — JSON format; grep/jq/Python-friendly  
✅ **Complete when used** — only events that are actually logged are recorded  
✅ **Best effort** — a write failure prints a warning and returns `False` (CLI exit 1); it never raises into the task

## Compliance Use Cases

- **Approval traceability:** Who approved what, when?
- **Failure root cause:** What step failed, how many attempts?
- **SLA tracking:** How long did each phase take?
- **Audit trail:** Full history of changes for regulatory requirements

## Done When

- Every workflow stage transition is logged
- Approvals include `approved_by` and `revision`
- Failures include `attempt` number (1–5)
- Blockers are recorded with resolution paths
- Audit log is queryable and human-readable via CLI
