"""Tests for audit_log.py (best-effort logging, checkpoint event, slug safety, encoding)."""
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

SKILLS = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(SKILLS / "audit-logging"))

import audit_log as al  # noqa: E402

SCRIPT = SKILLS / "audit-logging" / "audit_log.py"
TS_RE = re.compile(r"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$")


def run_main(root: Path, *argv):
    out, err = io.StringIO(), io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
        code = al.main(["--root", str(root)] + [str(a) for a in argv])
    return code, out.getvalue(), err.getvalue()


class AuditLog(unittest.TestCase):
    def test_jsonl_format_is_unchanged(self):
        with tempfile.TemporaryDirectory() as tmp:
            log = al.AuditLog("t1", Path(tmp))
            self.assertTrue(log.log_task_created("alice", "Add a field"))
            log.log_stage_complete("brief", "Promptizer", "pending")
            log.log_approval("prompt", "alice", 1)
            log.log_execution_start("step-1", "Executor")
            log.log_execution_complete("step-1", "PASS", 1)
            log.log_blocker("dep missing", "install it")
            log.log_blocker_resolved(0)
            lines = (Path(tmp) / "WORKFLOW_HANDOFFS" / "t1" / ".workflow-audit.jsonl").read_text(encoding="utf-8").splitlines()
        records = [json.loads(line) for line in lines]
        self.assertEqual([r["event"] for r in records], ["task_created", "stage_complete", "approval", "execution_start",
                                                         "execution_complete", "blocker", "blocker_resolved"])
        self.assertTrue(all(TS_RE.match(r["timestamp"]) and r["task_id"] == "t1" for r in records))
        self.assertEqual(records[0], {"timestamp": records[0]["timestamp"], "task_id": "t1", "event": "task_created",
                                      "created_by": "alice", "intent": "Add a field"})
        self.assertEqual(lines[0], json.dumps(records[0]), "default json.dumps separators, as in v1.5.2")

    def test_checkpoint_event_documented_in_the_skill_now_exists(self):
        with tempfile.TemporaryDirectory() as tmp:
            log = al.AuditLog("t1", Path(tmp))
            self.assertTrue(log.log_checkpoint("c1", "first", ["a.py"]))
            self.assertEqual(log.query("checkpoint")[0]["files"], ["a.py"])
            self.assertEqual(run_main(Path(tmp), "t1", "checkpoint", "c2", "second", "b.py", "c.py")[0], 0)
            self.assertEqual(log.query("checkpoint")[-1]["files"], ["b.py", "c.py"])

    def test_query_filters_limits_and_tolerates_a_truncated_line(self):
        with tempfile.TemporaryDirectory() as tmp:
            log = al.AuditLog("t1", Path(tmp))
            for i in range(5):
                log.log_blocker(f"b{i}")
            log.log_approval("prompt", "a", 1)
            with open(log.audit_file, "a", encoding="utf-8") as handle:
                handle.write('{"timestamp": "2026-01-01T00:00:00Z", "event": "approv')  # crash mid-append
            err = io.StringIO()
            with contextlib.redirect_stderr(err):
                self.assertEqual(len(log.query()), 6)
                self.assertEqual(len(log.query("blocker", limit=2)), 2)
            self.assertIn("skipped 1 malformed", err.getvalue())

    def test_logging_is_best_effort(self):
        with tempfile.TemporaryDirectory() as tmp:
            log = al.AuditLog("t1", Path(tmp))
            log.audit_file.mkdir(parents=True)  # a directory where the file should be: appending must fail
            err = io.StringIO()
            with contextlib.redirect_stderr(err):
                self.assertFalse(log.log_blocker("b"))
            self.assertIn("not written", err.getvalue())
            code, _, err_text = run_main(Path(tmp), "t1", "blocker", "b")
            self.assertEqual(code, 1)
            self.assertIn("not written", err_text)

    def test_export(self):
        with tempfile.TemporaryDirectory() as tmp:
            log = al.AuditLog("t1", Path(tmp))
            log.log_task_created("a", "é")
            default = log.export_json()
            self.assertEqual(default.name, "audit-export.json")
            self.assertEqual(json.loads(default.read_text(encoding="utf-8"))[0]["intent"], "é")
            custom = log.export_json(Path(tmp) / "out" / "x.json")
            self.assertTrue(custom.is_file())


class Safety(unittest.TestCase):
    def test_slug_traversal_is_rejected(self):
        with tempfile.TemporaryDirectory() as tmp:
            for bad in ("../x", "../../x", "", "a/../../b"):
                with self.assertRaises(ValueError, msg=repr(bad)):
                    al.AuditLog(bad, Path(tmp))
            code, _, err = run_main(Path(tmp), "../../escape", "task_created", "u", "i")
            self.assertEqual(code, 2)
            self.assertIn("escapes", err)
            self.assertFalse((Path(tmp).parent.parent / "escape").exists())

    def test_cli_usage_and_missing_arguments(self):
        with tempfile.TemporaryDirectory() as tmp:
            code, out, _ = run_main(Path(tmp))
            self.assertEqual(code, 1)
            self.assertIn("Usage: python audit_log.py", out)
            self.assertEqual(run_main(Path(tmp), "t1", "bogus")[0], 1)
            for command in ("task_created", "approval", "execution_complete", "blocker_resolved"):
                code, out, err = run_main(Path(tmp), "t1", command)
                self.assertEqual(code, 2, command)
                self.assertNotIn("Traceback", out + err)
            self.assertEqual(run_main(Path(tmp), "t1", "approval", "prompt", "alice", "x")[0], 2)


class Encoding(unittest.TestCase):
    def test_timeline_works_when_stdout_cannot_encode_emoji(self):
        env = dict(os.environ, PYTHONIOENCODING="cp1252", PYTHONUTF8="0")
        with tempfile.TemporaryDirectory() as tmp:
            for args in (["t1", "task_created", "alice", "Intent è"], ["t1", "timeline"]):
                done = subprocess.run([sys.executable, str(SCRIPT)] + args, cwd=tmp, env=env,
                                      stdout=subprocess.PIPE, stderr=subprocess.PIPE)
                self.assertEqual(done.returncode, 0, (args, done.stderr.decode("utf-8", "replace")))

    def test_no_deprecation_warnings(self):
        done = subprocess.run([sys.executable, "-W", "error::DeprecationWarning", str(SCRIPT), "t1", "blocker", "b"],
                              cwd=tempfile.mkdtemp(), stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        self.assertEqual(done.returncode, 0, done.stderr.decode("utf-8", "replace"))


if __name__ == "__main__":
    unittest.main()
