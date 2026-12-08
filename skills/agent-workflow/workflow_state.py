"""
Workflow State Logger and Dashboard Generator

Maintains a centralized state log (.workflow-state.json) for every task,
tracking phase transitions, approvals, and execution progress.

Generates human-readable Markdown dashboards for quick status overview.

Task state lives in ``<root>/WORKFLOW_HANDOFFS/<task_slug>/``. The slug can never point outside
``WORKFLOW_HANDOFFS``. All files are read and written as UTF-8.
"""

import json
import os
import stat
import sys
import tempfile
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional, Dict, Any, List

_WINDOWS = os.name == "nt"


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


def _replace_file(source: str, destination: Path) -> None:
    """``os.replace`` that waits and tries again when Windows reports a short sharing violation.

    Antivirus scanners, indexers and cloud-sync clients hold a freshly written file for a moment. A read-only
    destination is not retried (waiting does not help). Same logic as ``wflib.common.replace_file``; this script
    stays free of imports from ``wflib``.
    """
    for attempt in range(10):
        try:
            os.replace(source, str(destination))
            return
        except PermissionError as error:
            transient = _WINDOWS and getattr(error, "winerror", None) in (5, 32, 33)
            read_only = destination.exists() and not os.access(str(destination), os.W_OK)
            if not transient or attempt == 9 or read_only:
                raise
            time.sleep(0.05 * (attempt + 1))


def _write_text_atomic(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    try:
        mode = stat.S_IMODE(path.stat().st_mode)
    except OSError:
        umask = os.umask(0)
        os.umask(umask)
        mode = 0o666 & ~umask  # mkstemp would leave a new file readable by the owner only
    handle_fd, temp_name = tempfile.mkstemp(prefix=path.name + ".", suffix=".tmp", dir=str(path.parent))
    try:
        with os.fdopen(handle_fd, "w", encoding="utf-8", newline="") as handle:
            handle.write(text)
        try:
            os.chmod(temp_name, mode)
        except OSError:
            pass
        _replace_file(temp_name, path)
    except BaseException:
        try:
            os.unlink(temp_name)
        except OSError:
            pass
        raise


class WorkflowStateLog:
    """Manages workflow state tracking and dashboard generation."""

    def __init__(self, task_slug: str, root_path: Path = Path(".")):
        self.task_slug = task_slug
        self.root_path = Path(root_path)
        safe_task_dir(self.root_path, task_slug)  # validation only: the slug must stay inside WORKFLOW_HANDOFFS
        self.state_file = self.root_path / "WORKFLOW_HANDOFFS" / task_slug / ".workflow-state.json"
        self.state = self._load_state()

    def _load_state(self) -> Dict[str, Any]:
        """Load existing state or create new."""
        if self.state_file.exists():
            with open(self.state_file, "r", encoding="utf-8") as f:
                return json.load(f)
        return {
            "task_id": self.task_slug,
            "created_at": _now(),
            "timeline": [],
            "current_phase": None,
            "blockers": [],
            "approval_pending": None,
            "checkpoints": [],
        }

    def _save_state(self) -> None:
        """Persist state to disk (atomic replace, UTF-8)."""
        _write_text_atomic(self.state_file, json.dumps(self.state, indent=2))

    def record_phase_start(self, phase: str, actor: str, description: str = "") -> None:
        """Record the start of a workflow phase."""
        entry = {
            "phase": phase,
            "actor": actor,
            "start": _now(),
            "end": None,
            "status": "in_progress",
            "description": description,
        }
        self.state["timeline"].append(entry)
        self.state["current_phase"] = phase
        self._save_state()

    def record_phase_complete(self, phase: str, status: str, evidence: str = "") -> None:
        """Record the completion of a phase."""
        for entry in reversed(self.state["timeline"]):
            if entry["phase"] == phase and entry["status"] == "in_progress":
                entry["end"] = _now()
                entry["status"] = status  # "complete", "approved", "failed", "blocked"
                entry["evidence"] = evidence
                break
        self.state["current_phase"] = None
        self._save_state()

    def record_approval(
        self,
        stage: str,
        approved_by: str,
        approval_statement: str,
        revision: int,
    ) -> None:
        """Record human approval of a stage."""
        entry = {
            "event": "approval",
            "stage": stage,
            "approved_by": approved_by,
            "approval_statement": approval_statement,
            "revision": revision,
            "timestamp": _now(),
        }
        self.state["timeline"].append(entry)
        self.state["approval_pending"] = None
        self._save_state()

    def add_blocker(self, blocker: str, resolution_path: Optional[str] = None) -> None:
        """Record a blocker."""
        entry = {
            "blocker": blocker,
            "added_at": _now(),
            "resolved": False,
            "resolution_path": resolution_path,
        }
        self.state["blockers"].append(entry)
        self._save_state()

    def resolve_blocker(self, blocker_index: int, resolution: str) -> None:
        """Resolve a blocker."""
        if 0 <= blocker_index < len(self.state["blockers"]):
            self.state["blockers"][blocker_index]["resolved"] = True
            self.state["blockers"][blocker_index]["resolved_at"] = _now()
            self.state["blockers"][blocker_index]["resolution"] = resolution
            self._save_state()

    def checkpoint(self, name: str, description: str, files: List[str]) -> None:
        """Record a checkpoint."""
        checkpoint = {
            "name": name,
            "description": description,
            "files": files,
            "timestamp": _now(),
        }
        self.state["checkpoints"].append(checkpoint)
        self._save_state()

    def generate_dashboard(self) -> str:
        """Generate a human-readable Markdown dashboard."""
        lines = [
            f"# Workflow Dashboard: {self.state['task_id']}",
            "",
            f"**Created:** {self.state['created_at']}",
            f"**Current Phase:** {self.state.get('current_phase', 'None')}",
            "",
            "## 📊 Timeline",
            "",
        ]

        for entry in self.state["timeline"]:
            if entry.get("phase"):
                status_emoji = {
                    "in_progress": "⏳",
                    "complete": "✅",
                    "approved": "👍",
                    "failed": "❌",
                    "blocked": "🛑",
                }.get(entry["status"], "❓")

                lines.append(
                    f"- {status_emoji} **{entry['phase'].upper()}** "
                    f"({entry.get('actor', 'Unknown')})"
                )
                if entry.get("start"):
                    lines.append(f"  - Started: {entry['start']}")
                if entry.get("end"):
                    lines.append(f"  - Ended: {entry['end']}")
                if entry.get("description"):
                    lines.append(f"  - {entry['description']}")
                if entry.get("evidence"):
                    evidence = entry["evidence"]
                    suffix = "..." if len(evidence) > 100 else ""
                    lines.append(f"  - Evidence: {evidence[:100]}{suffix}")
                lines.append("")
            elif entry.get("event") == "approval":
                lines.append(
                    f"- 👍 **APPROVAL** ({entry['stage']} r{entry['revision']}) "
                    f"by {entry['approved_by']}"
                )
                lines.append(f"  - Statement: {entry['approval_statement']}")
                lines.append("")

        # Blockers section
        if self.state["blockers"]:
            lines.extend(["## 🛑 Blockers", ""])
            for i, blocker in enumerate(self.state["blockers"]):
                status = "✅ RESOLVED" if blocker["resolved"] else "❌ ACTIVE"
                lines.append(f"**[{i}] {status}:** {blocker['blocker']}")
                if blocker.get("resolution"):
                    lines.append(f"- Resolution: {blocker['resolution']}")
                if blocker.get("resolution_path"):
                    lines.append(f"- Path: {blocker['resolution_path']}")
                lines.append("")

        # Checkpoints section
        if self.state["checkpoints"]:
            lines.extend(["## 🏁 Checkpoints", ""])
            for ckpt in self.state["checkpoints"]:
                lines.append(f"- **{ckpt['name']}** ({ckpt['timestamp']})")
                lines.append(f"  - {ckpt['description']}")
                if ckpt.get("files"):
                    lines.append(f"  - Files: {', '.join(ckpt['files'])}")
                lines.append("")

        return "\n".join(lines)

    def save_dashboard(self, output_path: Optional[Path] = None) -> Path:
        """Save dashboard to file (UTF-8)."""
        if output_path is None:
            output_path = self.state_file.parent / "WORKFLOW_STATUS.md"

        dashboard = self.generate_dashboard()
        _write_text_atomic(Path(output_path), dashboard)
        return Path(output_path)


USAGE = """Usage: python workflow_state.py [--root DIR] <task_slug> <command> [args...]

Commands:
  phase_start <phase> <actor> [description]  - Start a phase
  phase_complete <phase> <status> [evidence] - Complete a phase
  approval <stage> <approved_by> <statement> <revision> - Record approval
  blocker <description> [resolution_path]    - Add a blocker
  checkpoint <name> <description> [files...] - Record checkpoint
  dashboard                                   - Generate dashboard"""

# (minimum number of arguments after the command name)
_MIN_ARGS = {
    "phase_start": 2,
    "phase_complete": 2,
    "approval": 4,
    "blocker": 1,
    "checkpoint": 2,
    "dashboard": 0,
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
    """CLI interface for state log management."""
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
        logger = WorkflowStateLog(task_slug, root_path)
        if command == "phase_start":
            description = rest[2] if len(rest) > 2 else ""
            logger.record_phase_start(rest[0], rest[1], description)
            print(f"✅ Started phase: {rest[0]}")

        elif command == "phase_complete":
            evidence = rest[2] if len(rest) > 2 else ""
            logger.record_phase_complete(rest[0], rest[1], evidence)
            print(f"✅ Completed phase: {rest[0]} ({rest[1]})")

        elif command == "approval":
            revision = int(rest[3])
            logger.record_approval(rest[0], rest[1], rest[2], revision)
            print(f"✅ Recorded approval for {rest[0]} r{revision}")

        elif command == "blocker":
            resolution_path = rest[1] if len(rest) > 1 else None
            logger.add_blocker(rest[0], resolution_path)
            print(f"✅ Added blocker: {rest[0]}")

        elif command == "checkpoint":
            logger.checkpoint(rest[0], rest[1], rest[2:])
            print(f"✅ Recorded checkpoint: {rest[0]}")

        elif command == "dashboard":
            path = logger.save_dashboard()
            print(f"✅ Dashboard saved to: {path}")
            print("\n" + logger.generate_dashboard())
    except (ValueError, OSError) as error:
        print(f"❌ {error}", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
