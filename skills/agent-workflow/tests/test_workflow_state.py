"""Tests for workflow_state.py (fixes verified against v1.5.2: dashboard crash, encoding, slug traversal)."""
from __future__ import annotations

import contextlib
import io
import json
import os
import re
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

SKILL = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SKILL))

import workflow_state as ws  # noqa: E402

TS_RE = re.compile(r"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$")


def run_main(root: Path, *argv):
    out, err = io.StringIO(), io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
        code = ws.main(["--root", str(root)] + [str(a) for a in argv])
    return code, out.getvalue(), err.getvalue()


class StateLog(unittest.TestCase):
    def test_state_structure_and_timestamp_format_are_unchanged(self):
        with tempfile.TemporaryDirectory() as tmp:
            log = ws.WorkflowStateLog("t1", Path(tmp))
            log.record_phase_start("intake", "Promptizer", "d")
            log.record_phase_complete("intake", "complete", "ok")
            log.record_approval("prompt", "alice", "Looks good", 1)
            log.add_blocker("Missing dependency", "install it")
            log.checkpoint("c1", "desc", ["a.txt"])
            data = json.loads((Path(tmp) / "WORKFLOW_HANDOFFS" / "t1" / ".workflow-state.json").read_text(encoding="utf-8"))
        self.assertEqual(sorted(data), ["approval_pending", "blockers", "checkpoints", "created_at", "current_phase", "task_id", "timeline"])
        self.assertTrue(TS_RE.match(data["created_at"]), data["created_at"])
        phase, approval = data["timeline"]
        self.assertEqual(sorted(phase), ["actor", "description", "end", "evidence", "phase", "start", "status"])
        self.assertEqual((phase["status"], phase["evidence"]), ("complete", "ok"))
        self.assertEqual(approval["event"], "approval")
        self.assertEqual(data["blockers"][0]["resolved"], False)
        self.assertEqual(data["checkpoints"][0]["files"], ["a.txt"])

    def test_state_is_reloaded_and_blocker_can_be_resolved(self):
        with tempfile.TemporaryDirectory() as tmp:
            first = ws.WorkflowStateLog("t1", Path(tmp))
            first.add_blocker("b", None)
            second = ws.WorkflowStateLog("t1", Path(tmp))
            second.resolve_blocker(0, "done")
            third = ws.WorkflowStateLog("t1", Path(tmp))
            self.assertTrue(third.state["blockers"][0]["resolved"])
            self.assertEqual(third.state["blockers"][0]["resolution"], "done")
            third.resolve_blocker(99, "ignored")  # out of range: no-op, no crash

    def test_dashboard_with_blockers_and_checkpoints_no_longer_crashes(self):
        with tempfile.TemporaryDirectory() as tmp:
            log = ws.WorkflowStateLog("t1", Path(tmp))
            log.record_phase_start("planning", "Planner", "Decomposing")
            log.add_blocker("Missing dependency", "Install it")
            log.checkpoint("c1", "first", ["a.py", "b.py"])
            text = log.generate_dashboard()
            saved = log.save_dashboard()
            self.assertEqual(saved.read_bytes().decode("utf-8"), text)
        for needle in ("# Workflow Dashboard: t1", "## 📊 Timeline", "## 🛑 Blockers", "❌ ACTIVE", "- Path: Install it",
                       "## 🏁 Checkpoints", "Files: a.py, b.py", "⏳ **PLANNING** (Planner)"):
            self.assertIn(needle, text)

    def test_evidence_ellipsis_only_when_truncated(self):
        with tempfile.TemporaryDirectory() as tmp:
            log = ws.WorkflowStateLog("t1", Path(tmp))
            log.record_phase_start("a", "x")
            log.record_phase_complete("a", "complete", "short")
            log.record_phase_start("b", "x")
            log.record_phase_complete("b", "complete", "e" * 150)
            text = log.generate_dashboard()
        self.assertIn("Evidence: short\n", text)
        self.assertNotIn("Evidence: short...", text)
        self.assertIn("Evidence: " + "e" * 100 + "...", text)

    def test_unicode_survives_a_round_trip(self):
        with tempfile.TemporaryDirectory() as tmp:
            ws.WorkflowStateLog("t1", Path(tmp)).add_blocker("Libreria mancante: è così ✓", None)
            reloaded = ws.WorkflowStateLog("t1", Path(tmp))
            self.assertEqual(reloaded.state["blockers"][0]["blocker"], "Libreria mancante: è così ✓")

    def test_no_temp_files_are_left_behind(self):
        with tempfile.TemporaryDirectory() as tmp:
            log = ws.WorkflowStateLog("t1", Path(tmp))
            for i in range(5):
                log.add_blocker(f"b{i}")
            log.save_dashboard()
            names = sorted(p.name for p in (Path(tmp) / "WORKFLOW_HANDOFFS" / "t1").iterdir())
        self.assertEqual(names, [".workflow-state.json", "WORKFLOW_STATUS.md"])

    def test_no_directory_is_created_just_by_constructing(self):
        with tempfile.TemporaryDirectory() as tmp:
            ws.WorkflowStateLog("typo", Path(tmp))
            self.assertFalse((Path(tmp) / "WORKFLOW_HANDOFFS").exists())

    def test_a_short_sharing_violation_while_saving_is_retried(self):
        calls = []
        real_replace = os.replace

        def flaky(source, destination):
            calls.append(source)
            if len(calls) < 3:
                error = PermissionError(13, "Access is denied", None, 5)
                if getattr(error, "winerror", None) != 5:
                    error.winerror = 5  # the constructor ignores it away from Windows
                raise error
            real_replace(source, destination)

        with tempfile.TemporaryDirectory() as tmp:
            log = ws.WorkflowStateLog("t1", Path(tmp))
            with mock.patch.object(ws, "_WINDOWS", True), mock.patch.object(ws.time, "sleep"), mock.patch.object(ws.os, "replace", flaky):
                log.add_blocker("b")
            saved = json.loads((Path(tmp) / "WORKFLOW_HANDOFFS" / "t1" / ".workflow-state.json").read_text(encoding="utf-8"))
        self.assertEqual((len(saved["blockers"]), len(calls)), (1, 3))


class SlugSafety(unittest.TestCase):
    def test_traversal_and_empty_slugs_are_rejected(self):
        with tempfile.TemporaryDirectory() as tmp:
            for bad in ("../x", "..\\..\\x" if os.name == "nt" else "../../x", "", "   ", ".", "a/../../b", "x\x00y"):
                with self.assertRaises(ValueError, msg=repr(bad)):
                    ws.WorkflowStateLog(bad, Path(tmp))
            self.assertFalse((Path(tmp).parent / "x").exists())

    def test_legacy_slugs_keep_working(self):
        with tempfile.TemporaryDirectory() as tmp:
            for good in ("task-1", "My Task", "feature/login", "a.b_c"):
                log = ws.WorkflowStateLog(good, Path(tmp))
                log.add_blocker("b")
                self.assertTrue(log.state_file.is_file(), good)


class Cli(unittest.TestCase):
    def test_usage_and_unknown_command_keep_exit_code_1(self):
        with tempfile.TemporaryDirectory() as tmp:
            code, out, _ = run_main(Path(tmp))
            self.assertEqual(code, 1)
            self.assertIn("Usage: python workflow_state.py", out)
            code, out, _ = run_main(Path(tmp), "t1", "bogus")
            self.assertEqual(code, 1)
            self.assertIn("Unknown command: bogus", out)

    def test_missing_arguments_give_a_message_not_a_traceback(self):
        with tempfile.TemporaryDirectory() as tmp:
            for command in ("phase_start", "phase_complete", "approval", "blocker", "checkpoint"):
                code, out, err = run_main(Path(tmp), "t1", command)
                self.assertEqual(code, 2, command)
                self.assertIn("Missing arguments", err)
                self.assertNotIn("Traceback", out + err)
            code, _, err = run_main(Path(tmp), "t1", "approval", "prompt", "alice", "ok", "not-a-number")
            self.assertEqual(code, 2)

    def test_slug_traversal_is_an_error_not_a_write(self):
        with tempfile.TemporaryDirectory() as tmp:
            code, _, err = run_main(Path(tmp), "../escape", "blocker", "x")
            self.assertEqual(code, 2)
            self.assertIn("escapes", err)
            self.assertFalse((Path(tmp).parent / "escape").exists())

    def test_full_cli_flow(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            self.assertEqual(run_main(root, "t1", "phase_start", "planning", "Planner", "Decomposing")[0], 0)
            self.assertEqual(run_main(root, "t1", "approval", "prompt", "alice", "Looks good, proceed", 1)[0], 0)
            code, out, _ = run_main(root, "t1", "blocker", "Missing dependency", "Install it, then re-run the step check")
            self.assertEqual((code, out.strip()), (0, "✅ Added blocker: Missing dependency"))
            self.assertEqual(run_main(root, "t1", "checkpoint", "c1", "desc", "a.py")[0], 0)
            code, out, _ = run_main(root, "t1", "dashboard")
            self.assertEqual(code, 0)
            self.assertIn("## 🛑 Blockers", out)
            self.assertIn("👍 **APPROVAL** (prompt r1) by alice", out)
            self.assertTrue((root / "WORKFLOW_HANDOFFS" / "t1" / "WORKFLOW_STATUS.md").is_file())

    def test_works_when_stdout_cannot_encode_emoji(self):
        """v1.5.2 crashed here on Windows with a cp1252 locale (UnicodeEncodeError on the emoji)."""
        env = dict(os.environ, PYTHONIOENCODING="cp1252", PYTHONUTF8="0")
        with tempfile.TemporaryDirectory() as tmp:
            script = str(SKILL / "workflow_state.py")
            for args in (["t1", "phase_start", "intake", "Promptizer"], ["t1", "blocker", "b", "r"],
                         ["t1", "checkpoint", "c", "d"], ["t1", "dashboard"]):
                done = subprocess.run([sys.executable, script] + args, cwd=tmp, env=env,
                                      stdout=subprocess.PIPE, stderr=subprocess.PIPE)
                self.assertEqual(done.returncode, 0, (args, done.stderr.decode("utf-8", "replace")))
            status = Path(tmp) / "WORKFLOW_HANDOFFS" / "t1" / "WORKFLOW_STATUS.md"
            self.assertIn("📊", status.read_bytes().decode("utf-8"))

    def test_no_deprecation_warnings(self):
        done = subprocess.run([sys.executable, "-W", "error::DeprecationWarning", str(SKILL / "workflow_state.py"), "t1", "blocker", "b"],
                              cwd=tempfile.mkdtemp(), stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        self.assertEqual(done.returncode, 0, done.stderr.decode("utf-8", "replace"))


if __name__ == "__main__":
    unittest.main()
