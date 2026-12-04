"""
Workflow Audit Logger

Maintains an immutable audit log (.workflow-audit.jsonl) of all workflow events:
- Task creation
- Stage transitions
- Approvals
- Execution attempts
- Blockers
- Completion

One JSON record per line; never modified, only appended.
"""

import json
import sys
from datetime import datetime
from pathlib import Path
from typing import Optional, Dict, Any


class AuditLog:
    """Append-only audit log for workflow events."""

    def __init__(self, task_slug: str, root_path: Path = Path(".")):
        self.task_slug = task_slug
        self.root_path = Path(root_path)
        self.audit_file = self.root_path / "WORKFLOW_HANDOFFS" / task_slug / ".workflow-audit.jsonl"
        self.audit_file.parent.mkdir(parents=True, exist_ok=True)

    def _log_event(self, event_type: str, details: Dict[str, Any]) -> None:
        """Append a single event to the audit log."""
        entry = {
            "timestamp": datetime.utcnow().isoformat() + "Z",
            "task_id": self.task_slug,
            "event": event_type,
            **details,
        }
        with open(self.audit_file, "a") as f:
            f.write(json.dumps(entry) + "\n")

    def log_task_created(self, created_by: str, intent: str) -> None:
        """Log task creation."""
        self._log_event("task_created", {
            "created_by": created_by,
            "intent": intent,
        })

    def log_stage_complete(self, stage: str, producer: str, status: str) -> None:
        """Log stage completion."""
        self._log_event("stage_complete", {
            "stage": stage,
            "producer": producer,
            "status": status,
        })

    def log_approval(self, stage: str, approved_by: str, revision: int) -> None:
        """Log approval event."""
        self._log_event("approval", {
            "stage": stage,
            "approved_by": approved_by,
            "revision": revision,
        })

    def log_execution_start(self, step_id: str, actor: str) -> None:
        """Log execution start."""
        self._log_event("execution_start", {
            "step_id": step_id,
            "actor": actor,
        })

    def log_execution_complete(self, step_id: str, status: str, attempt: int) -> None:
        """Log execution completion."""
        self._log_event("execution_complete", {
            "step_id": step_id,
            "status": status,
            "attempt": attempt,
        })

    def log_blocker(self, description: str, resolution_path: Optional[str] = None) -> None:
        """Log a blocker."""
        self._log_event("blocker", {
            "description": description,
            "resolution_path": resolution_path,
        })

    def log_blocker_resolved(self, blocker_index: int) -> None:
        """Log blocker resolution."""
        self._log_event("blocker_resolved", {
            "blocker_index": blocker_index,
        })

    def query(self, event_type: Optional[str] = None, limit: int = 100) -> list:
        """Query audit log entries."""
        if not self.audit_file.exists():
            return []

        entries = []
        with open(self.audit_file, "r") as f:
            for line in f:
                if line.strip():
                    entry = json.loads(line)
                    if event_type is None or entry.get("event") == event_type:
                        entries.append(entry)

        return entries[-limit:]  # Return last N entries

    def print_timeline(self) -> None:
        """Print a human-readable timeline."""
        entries = self.query(limit=1000)
        print(f"\n📋 Audit Timeline for {self.task_slug}\n")
        for entry in entries:
            ts = entry["timestamp"]
            event = entry["event"]
            details = {k: v for k, v in entry.items() if k not in ["timestamp", "task_id", "event"]}
            detail_str = " | ".join([f"{k}={v}" for k, v in details.items()])
            print(f"[{ts}] {event}: {detail_str}")

    def export_json(self, output_path: Optional[Path] = None) -> Path:
        """Export all entries as JSON."""
        if output_path is None:
            output_path = self.audit_file.parent / "audit-export.json"
        
        entries = self.query(limit=10000)
        with open(output_path, "w") as f:
            json.dump(entries, f, indent=2)
        
        return output_path


def main():
    """CLI interface for audit logging."""
    if len(sys.argv) < 3:
        print("Usage: python audit_log.py <task_slug> <command> [args...]")
        print("\nCommands:")
        print("  task_created <created_by> <intent>")
        print("  stage_complete <stage> <producer> <status>")
        print("  approval <stage> <approved_by> <revision>")
        print("  execution_start <step_id> <actor>")
        print("  execution_complete <step_id> <status> <attempt>")
        print("  blocker <description> [resolution_path]")
        print("  blocker_resolved <index>")
        print("  timeline")
        print("  export <output_path>")
        sys.exit(1)

    task_slug = sys.argv[1]
    command = sys.argv[2]
    logger = AuditLog(task_slug)

    if command == "task_created":
        created_by = sys.argv[3]
        intent = sys.argv[4]
        logger.log_task_created(created_by, intent)
        print(f"✅ Task created by {created_by}")

    elif command == "stage_complete":
        stage = sys.argv[3]
        producer = sys.argv[4]
        status = sys.argv[5]
        logger.log_stage_complete(stage, producer, status)
        print(f"✅ Stage {stage} completed by {producer} ({status})")

    elif command == "approval":
        stage = sys.argv[3]
        approved_by = sys.argv[4]
        revision = int(sys.argv[5])
        logger.log_approval(stage, approved_by, revision)
        print(f"✅ Approval recorded for {stage} r{revision}")

    elif command == "execution_start":
        step_id = sys.argv[3]
        actor = sys.argv[4]
        logger.log_execution_start(step_id, actor)
        print(f"✅ Execution started for {step_id}")

    elif command == "execution_complete":
        step_id = sys.argv[3]
        status = sys.argv[4]
        attempt = int(sys.argv[5])
        logger.log_execution_complete(step_id, status, attempt)
        print(f"✅ Execution completed for {step_id} ({status}, attempt {attempt})")

    elif command == "blocker":
        description = sys.argv[3]
        resolution_path = sys.argv[4] if len(sys.argv) > 4 else None
        logger.log_blocker(description, resolution_path)
        print(f"✅ Blocker added: {description}")

    elif command == "blocker_resolved":
        index = int(sys.argv[3])
        logger.log_blocker_resolved(index)
        print(f"✅ Blocker resolved")

    elif command == "timeline":
        logger.print_timeline()

    elif command == "export":
        output_path = Path(sys.argv[3]) if len(sys.argv) > 3 else None
        path = logger.export_json(output_path)
        print(f"✅ Audit log exported to {path}")

    else:
        print(f"❌ Unknown command: {command}")
        sys.exit(1)


if __name__ == "__main__":
    main()
