"""Tests for validate_changed_handoffs.py, in a throwaway git repository with a fake validator."""

from __future__ import annotations

import contextlib
import io
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import validate_changed_handoffs as vch  # noqa: E402

# Fails for files whose text contains "bad"; stands in for validate_handoff.py.
FAKE_VALIDATOR = """import sys
text = open(sys.argv[1], encoding="utf-8").read()
sys.exit(1 if "bad" in text else 0)
"""


def handoff(name: str, extra: str = "") -> str:
    return json.dumps({"handoff_id": name, "stage": "plan", "note": extra})


class Repo:
    def __init__(self, root: Path):
        self.root = root

    def git(self, *args: str) -> str:
        return subprocess.run(
            ["git", *args], cwd=self.root, check=True, capture_output=True, text=True
        ).stdout.strip()

    def write(self, rel: str, text: str) -> None:
        path = self.root / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")

    def commit(self, message: str) -> str:
        self.git("add", "-A")
        self.git("commit", "-q", "-m", message)
        return self.git("rev-parse", "HEAD")


class ValidateChangedHandoffsTest(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.repo = Repo(Path(self._tmp.name))
        self.repo.git("init", "-q", "-b", "main")
        self.repo.git("config", "user.email", "ci@users.noreply.github.com")
        self.repo.git("config", "user.name", "ci")
        self.repo.write(vch.VALIDATOR, FAKE_VALIDATOR)
        self.repo.write(vch.EXAMPLE, handoff("example"))
        self.repo.write("WORKFLOW_HANDOFFS/old/report.json", handoff("old", "bad but untouched"))
        self.first = self.repo.commit("first")
        self._cwd = os.getcwd()
        os.chdir(self.repo.root)

    def tearDown(self) -> None:
        os.chdir(self._cwd)
        self._tmp.cleanup()

    def run_main(self, base: str, head: str) -> tuple[int, str]:
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = vch.main(["prog", base, head])
        return code, out.getvalue()

    def test_only_added_and_modified_handoffs_in_the_range(self) -> None:
        self.repo.write("WORKFLOW_HANDOFFS/t/plan.r1.json", handoff("t.plan"))
        self.repo.write("WORKFLOW_HANDOFFS/t/change/change-record.json", '{"kind": "change"}')
        self.repo.write("WORKFLOW_HANDOFFS/t/notes.md", "not json")
        head = self.repo.commit("second")
        code, out = self.run_main(self.first, head)
        self.assertEqual(code, 0, out)
        self.assertIn("PASS skills/agent-workflow/handoff.example.json", out)
        self.assertIn("PASS WORKFLOW_HANDOFFS/t/plan.r1.json", out)
        self.assertIn("skip (not a handoff) WORKFLOW_HANDOFFS/t/change/change-record.json", out)
        self.assertNotIn("old/report.json", out)  # failing but not changed
        self.assertNotIn("notes.md", out)
        self.assertIn("1 changed handoff(s) validated, 1 skipped: all PASS", out)

    def test_a_failing_changed_handoff_fails_the_job(self) -> None:
        self.repo.write("WORKFLOW_HANDOFFS/t/plan.r1.json", handoff("t.plan", "bad"))
        head = self.repo.commit("bad plan")
        code, out = self.run_main(self.first, head)
        self.assertEqual(code, 1)
        self.assertIn("FAIL WORKFLOW_HANDOFFS/t/plan.r1.json", out)
        self.assertIn("FAILURES", out)

    def test_deleted_files_are_ignored_and_modified_old_ones_are_checked(self) -> None:
        self.repo.git("rm", "-q", "WORKFLOW_HANDOFFS/old/report.json")
        head = self.repo.commit("delete")
        self.assertEqual(vch.changed_json(self.first, head), [])
        self.repo.write("WORKFLOW_HANDOFFS/old/report.json", handoff("old", "fixed"))
        head2 = self.repo.commit("restore fixed")
        self.assertEqual(vch.changed_json(head, head2), ["WORKFLOW_HANDOFFS/old/report.json"])

    def test_empty_or_zero_base_means_the_parent_of_head(self) -> None:
        self.repo.write("WORKFLOW_HANDOFFS/t/brief.r1.json", handoff("t.brief"))
        head = self.repo.commit("brief")
        self.assertEqual(vch.resolve_base("", head), self.first)
        self.assertEqual(vch.resolve_base("0" * 40, head), self.first)
        self.assertEqual(vch.resolve_base(self.first, head), self.first)
        # A root commit has no parent: every handoff in the tree is in range.
        self.assertIsNone(vch.resolve_base("", self.first))
        self.assertEqual(vch.changed_json(None, self.first), ["WORKFLOW_HANDOFFS/old/report.json"])

    def test_pr_range_uses_the_merge_base(self) -> None:
        # Work on main after the branch point must not be validated for the PR.
        self.repo.git("checkout", "-q", "-b", "feature")
        self.repo.write("WORKFLOW_HANDOFFS/f/plan.r1.json", handoff("f.plan"))
        feature = self.repo.commit("feature")
        self.repo.git("checkout", "-q", "main")
        self.repo.write("WORKFLOW_HANDOFFS/m/plan.r1.json", handoff("m.plan", "bad"))
        main = self.repo.commit("main moves on")
        self.assertEqual(vch.changed_json(main, feature), ["WORKFLOW_HANDOFFS/f/plan.r1.json"])

    def test_invalid_json_is_handed_to_the_validator(self) -> None:
        self.repo.write("WORKFLOW_HANDOFFS/t/broken.json", "{ bad")
        head = self.repo.commit("broken")
        code, out = self.run_main(self.first, head)
        self.assertEqual(code, 1)
        self.assertIn("FAIL WORKFLOW_HANDOFFS/t/broken.json", out)

    def test_usage_error(self) -> None:
        with contextlib.redirect_stderr(io.StringIO()):
            self.assertEqual(vch.main(["prog"]), 2)


if __name__ == "__main__":
    unittest.main()
