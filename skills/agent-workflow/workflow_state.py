"""
Workflow State Logger and Dashboard Generator

Maintains a centralized state log (.workflow-state.json) for every task,
tracking phase transitions, approvals, and execution progress.

Generates human-readable Markdown dashboards for quick status overview.
"""

import json
import sys
from datetime import datetime
from pathlib import Path
from typing import Optional, Dict, Any, List


class WorkflowStateLog:
    """Manages workflow state tracking and dashboard generation."""

    def __init__(self, task_slug: str, root_path: Path = Path(".")):
        self.task_slug = task_slug
        self.root_path = Path(root_path)
        self.state_file = self.root_path / "WORKFLOW_HANDOFFS" / task_slug / ".workflow-state.json"
        self.state_file.parent.mkdir(parents=True, exist_ok=True)
        self.state = self._load_state()

    def _load_state(self) -> Dict[str, Any]:
        """Load existing state or create new."""
        if self.state_file.exists():
            with open(self.state_file, "r") as f:
                return json.load(f)
        return {
            "task_id": self.task_slug,
            "created_at": datetime.utcnow().isoformat() + "Z",
            "timeline": [],
            "current_phase": None,
            "blockers": [],
            "approval_pending": None,
            "checkpoints": [],
        }

    def _save_state(self) -> None:
        """Persist state to disk."""
        with open(self.state_file, "w") as f:
            json.dump(self.state, f, indent=2)

    def record_phase_start(self, phase: str, actor: str, description: str = "") -> None:
        """Record the start of a workflow phase."""
        entry = {
            "phase": phase,
            "actor": actor,
            "start": datetime.utcnow().isoformat() + "Z",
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
                entry["end"] = datetime.utcnow().isoformat() + "Z"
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
            "timestamp": datetime.utcnow().isoformat() + "Z",
        }
        self.state["timeline"].append(entry)
        self.state["approval_pending"] = None
        self._save_state()

    def add_blocker(self, blocker: str, resolution_path: Optional[str] = None) -> None:
        """Record a blocker."""
        entry = {
            "blocker": blocker,
            "added_at": datetime.utcnow().isoformat() + "Z",
            "resolved": False,
            "resolution_path": resolution_path,
        }
        self.state["blockers"].append(entry)
        self._save_state()

    def resolve_blocker(self, blocker_index: int, resolution: str) -> None:
        """Resolve a blocker."""
        if 0 <= blocker_index < len(self.state["blockers"]):
            self.state["blockers"][blocker_index]["resolved"] = True
            self.state["blockers"][blocker_index]["resolved_at"] = datetime.utcnow().isoformat() + "Z"
            self.state["blockers"][blocker_index]["resolution"] = resolution
            self._save_state()

    def checkpoint(self, name: str, description: str, files: List[str]) -> None:
        """Record a checkpoint."""
        checkpoint = {
            "name": name,
            "description": description,
            "files": files,
            "timestamp": datetime.utcnow().isoformat() + "Z",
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

        for i, entry in enumerate(self.state["timeline"]):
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
                    lines.append(f"  - Evidence: {entry['evidence'][:100]}...")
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
            lines.append("## 🛑 Blockers", "")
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
            lines.append("## 🏁 Checkpoints", "")
            for ckpt in self.state["checkpoints"]:
                lines.append(f"- **{ckpt['name']}** ({ckpt['timestamp']})")
                lines.append(f"  - {ckpt['description']}")
                if ckpt.get("files"):
                    lines.append(f"  - Files: {', '.join(ckpt['files'])}")
                lines.append("")

        return "\n".join(lines)

    def save_dashboard(self, output_path: Optional[Path] = None) -> Path:
        """Save dashboard to file."""
        if output_path is None:
            output_path = self.state_file.parent / "WORKFLOW_STATUS.md"
        
        dashboard = self.generate_dashboard()
        output_path.write_text(dashboard)
        return output_path


def main():
    """CLI interface for state log management."""
    if len(sys.argv) < 3:
        print("Usage: python workflow_state.py <task_slug> <command> [args...]")
        print("\nCommands:")
        print("  phase_start <phase> <actor> [description]  - Start a phase")
        print("  phase_complete <phase> <status> [evidence] - Complete a phase")
        print("  approval <stage> <approved_by> <statement> <revision> - Record approval")
        print("  blocker <description> [resolution_path]    - Add a blocker")
        print("  checkpoint <name> <description> [files...] - Record checkpoint")
        print("  dashboard                                   - Generate dashboard")
        sys.exit(1)

    task_slug = sys.argv[1]
    command = sys.argv[2]

    logger = WorkflowStateLog(task_slug)

    if command == "phase_start":
        phase = sys.argv[3]
        actor = sys.argv[4]
        description = sys.argv[5] if len(sys.argv) > 5 else ""
        logger.record_phase_start(phase, actor, description)
        print(f"✅ Started phase: {phase}")

    elif command == "phase_complete":
        phase = sys.argv[3]
        status = sys.argv[4]
        evidence = sys.argv[5] if len(sys.argv) > 5 else ""
        logger.record_phase_complete(phase, status, evidence)
        print(f"✅ Completed phase: {phase} ({status})")

    elif command == "approval":
        stage = sys.argv[3]
        approved_by = sys.argv[4]
        statement = sys.argv[5]
        revision = int(sys.argv[6])
        logger.record_approval(stage, approved_by, statement, revision)
        print(f"✅ Recorded approval for {stage} r{revision}")

    elif command == "blocker":
        description = sys.argv[3]
        resolution_path = sys.argv[4] if len(sys.argv) > 4 else None
        logger.add_blocker(description, resolution_path)
        print(f"✅ Added blocker: {description}")

    elif command == "checkpoint":
        name = sys.argv[3]
        description = sys.argv[4]
        files = sys.argv[5:] if len(sys.argv) > 5 else []
        logger.checkpoint(name, description, files)
        print(f"✅ Recorded checkpoint: {name}")

    elif command == "dashboard":
        path = logger.save_dashboard()
        print(f"✅ Dashboard saved to: {path}")
        print("\n" + logger.generate_dashboard())

    else:
        print(f"❌ Unknown command: {command}")
        sys.exit(1)


if __name__ == "__main__":
    main()
