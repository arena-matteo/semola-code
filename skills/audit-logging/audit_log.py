"""
Workflow Audit Logger

Maintains an append-only audit log (.workflow-audit.jsonl) of all workflow events:
- Task creation
- Stage transitions
- Approvals
- Execution attempts
- Blockers
- Checkpoints
- Completion

One JSON record per line; never modified, only appended. Logging is best effort: a write failure
prints a warning and returns False instead of raising, so it never stops a task.
"""

import json
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional, Dict, Any, List


def _now() -> str:
    """UTC timestamp in the format used since v1.1 (``2026-01-02T10:00:00.123456Z``)."""
    return datetime.now(timezone.utc).replace(tzinfo=None).isoformat() + "Z"


def safe_task_dir(root_path: Path, task_slug: str) -> Path:
    """``<root>/WORKFLOW_HANDOFFS/<task_slug>``; ``ValueError`` if the slug would escape ``WORKFLOW_HANDOFFS``."""
    base = (Path(root_path) / "WORKFLOW_HANDOFFS").resolve()
    if not isinstance(task_slug, str) or not task_slug.strip() or "\x00" in task_slug:
        raise ValueError("invalid task slug: %r" % (task_slug,))
    target = (base / task_slug).resolve()
    if target == base or base not in target.parents:
        raise ValueError("task slug %r escapes WORKFLOW_HANDOFFS/" % (task_slug,))
    return target


def _safe_print(text: str) -> None:
    try:
        print(text)
    except UnicodeEncodeError:
        encoding = getattr(sys.stdout, "encoding", None) or "ascii"
        print(text.encode(encoding, errors="replace").decode(encoding, errors="replace"))


class AuditLog:
    """Append-only audit log for workflow events."""

    def __init__(self, task_slug: str, root_path: Path = Path(".")):
        self.task_slug = task_slug
        self.root_path = Path(root_path)
        safe_task_dir(self.root_path, task_slug)  # validation only: the slug must stay inside WORKFLOW_HANDOFFS
        self.audit_file = self.root_path / "WORKFLOW_HANDOFFS" / task_slug / ".workflow-audit.jsonl"

    def _log_event(self, event_type: str, details: Dict[str, Any]) -> bool:
        """Append a single event to the audit log. Returns False (after a warning) if it could not be written."""
        entry = {
            "timestamp": _now(),
            "task_id": self.task_slug,
            "event": event_type,
            **details,
        }
        try:
            self.audit_file.parent.mkdir(parents=True, exist_ok=True)
            with open(self.audit_file, "a", encoding="utf-8") as f:
                f.write(json.dumps(entry) + "\n")
        except OSError as error:
            print(f"WARNING: audit event {event_type!r} not written: {error}", file=sys.stderr)
            return False
        return True

    def log_task_created(self, created_by: str, intent: str) -> bool:
        """Log task creation."""
        return self._log_event("task_created", {
            "created_by": created_by,
            "intent": intent,
        })

    def log_stage_complete(self, stage: str, producer: str, status: str) -> bool:
        """Log stage completion."""
        return self._log_event("stage_complete", {
            "stage": stage,
            "producer": producer,
            "status": status,
        })

    def log_approval(self, stage: str, approved_by: str, revision: int) -> bool:
        """Log approval event."""
        return self._log_event("approval", {
            "stage": stage,
            "approved_by": approved_by,
            "revision": revision,
        })

    def log_execution_start(self, step_id: str, actor: str) -> bool:
        """Log execution start."""
        return self._log_event("execution_start", {
            "step_id": step_id,
            "actor": actor,
        })

    def log_execution_complete(self, step_id: str, status: str, attempt: int) -> bool:
        """Log execution completion."""
        return self._log_event("execution_complete", {
            "step_id": step_id,
            "status": status,
            "attempt": attempt,
        })

    def log_blocker(self, description: str, resolution_path: Optional[str] = None) -> bool:
        """Log a blocker."""
        return self._log_event("blocker", {
            "description": description,
            "resolution_path": resolution_path,
        })

    def log_blocker_resolved(self, blocker_index: int) -> bool:
        """Log blocker resolution."""
        return self._log_event("blocker_resolved", {
            "blocker_index": blocker_index,
        })

    def log_checkpoint(self, name: str, description: str, files: Optional[List[str]] = None) -> bool:
        """Log a workflow checkpoint."""
        return self._log_event("checkpoint", {
            "name": name,
            "description": description,
            "files": list(files or []),
        })

    def query(self, event_type: Optional[str] = None, limit: int = 100) -> list:
        """Query audit log entries (malformed lines, e.g. a truncated last line, are skipped with a warning)."""
        if not self.audit_file.exists():
            return []

        entries = []
        skipped = 0
        with open(self.audit_file, "r", encoding="utf-8") as f:
            for line in f:
                if line.strip():
                    try:
                        entry = json.loads(line)
                    except ValueError:
                        skipped += 1
                        continue
                    if event_type is None or entry.get("event") == event_type:
                        entries.append(entry)
        if skipped:
            print(f"WARNING: skipped {skipped} malformed audit line(s)", file=sys.stderr)

        return entries[-limit:]  # Return last N entries

    def print_timeline(self) -> None:
        """Print a human-readable timeline."""
        entries = self.query(limit=1000)
        _safe_print(f"\n📋 Audit Timeline for {self.task_slug}\n")
        for entry in entries:
            ts = entry["timestamp"]
            event = entry["event"]
            details = {k: v for k, v in entry.items() if k not in ["timestamp", "task_id", "event"]}
            detail_str = " | ".join([f"{k}={v}" for k, v in details.items()])
            _safe_print(f"[{ts}] {event}: {detail_str}")

    def export_json(self, output_path: Optional[Path] = None) -> Path:
        """Export all entries as JSON."""
        if output_path is None:
            output_path = self.audit_file.parent / "audit-export.json"
        output_path = Path(output_path)
        output_path.parent.mkdir(parents=True, exist_ok=True)

        entries = self.query(limit=10000)
        with open(output_path, "w", encoding="utf-8") as f:
            json.dump(entries, f, indent=2)

        return output_path


USAGE = """Usage: python audit_log.py [--root DIR] <task_slug> <command> [args...]

Commands:
  task_created <created_by> <intent>
  stage_complete <stage> <producer> <status>
  approval <stage> <approved_by> <revision>
  execution_start <step_id> <actor>
  execution_complete <step_id> <status> <attempt>
  blocker <description> [resolution_path]
  blocker_resolved <index>
  checkpoint <name> <description> [files...]
  timeline
  export [output_path]"""

# (minimum number of arguments after the command name)
_MIN_ARGS = {
    "task_created": 2,
    "stage_complete": 3,
    "approval": 3,
    "execution_start": 2,
    "execution_complete": 3,
    "blocker": 1,
    "blocker_resolved": 1,
    "checkpoint": 2,
    "timeline": 0,
    "export": 0,
}


def _utf8_streams() -> None:
    for stream in (sys.stdout, sys.stderr):
        reconfigure = getattr(stream, "reconfigure", None)
        if reconfigure is not None:
            try:
                reconfigure(encoding="utf-8", errors="replace")
            except (ValueError, OSError):
                pass


def main(argv: Optional[List[str]] = None) -> int:
    """CLI interface for audit logging."""
    _utf8_streams()
    args = list(sys.argv[1:] if argv is None else argv)
    root_path = Path(".")
    if len(args) >= 2 and args[0] == "--root":
        root_path = Path(args[1])
        args = args[2:]
    if len(args) < 2:
        print(USAGE)
        return 1

    task_slug, command, rest = args[0], args[1], args[2:]
    if command not in _MIN_ARGS:
        print(f"❌ Unknown command: {command}")
        return 1
    if len(rest) < _MIN_ARGS[command]:
        print(f"❌ Missing arguments for '{command}'\n\n{USAGE}", file=sys.stderr)
        return 2

    try:
        logger = AuditLog(task_slug, root_path)
        written = True
        if command == "task_created":
            written = logger.log_task_created(rest[0], rest[1])
            print(f"✅ Task created by {rest[0]}")

        elif command == "stage_complete":
            written = logger.log_stage_complete(rest[0], rest[1], rest[2])
            print(f"✅ Stage {rest[0]} completed by {rest[1]} ({rest[2]})")

        elif command == "approval":
            revision = int(rest[2])
            written = logger.log_approval(rest[0], rest[1], revision)
            print(f"✅ Approval recorded for {rest[0]} r{revision}")

        elif command == "execution_start":
            written = logger.log_execution_start(rest[0], rest[1])
            print(f"✅ Execution started for {rest[0]}")

        elif command == "execution_complete":
            attempt = int(rest[2])
            written = logger.log_execution_complete(rest[0], rest[1], attempt)
            print(f"✅ Execution completed for {rest[0]} ({rest[1]}, attempt {attempt})")

        elif command == "blocker":
            resolution_path = rest[1] if len(rest) > 1 else None
            written = logger.log_blocker(rest[0], resolution_path)
            print(f"✅ Blocker added: {rest[0]}")

        elif command == "blocker_resolved":
            written = logger.log_blocker_resolved(int(rest[0]))
            print("✅ Blocker resolved")

        elif command == "checkpoint":
            written = logger.log_checkpoint(rest[0], rest[1], rest[2:])
            print(f"✅ Checkpoint recorded: {rest[0]}")

        elif command == "timeline":
            logger.print_timeline()

        elif command == "export":
            output_path = Path(rest[0]) if rest else None
            path = logger.export_json(output_path)
            print(f"✅ Audit log exported to {path}")
    except (ValueError, OSError) as error:
        print(f"❌ {error}", file=sys.stderr)
        return 2
    return 0 if written else 1


if __name__ == "__main__":
    sys.exit(main())
