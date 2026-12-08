"""Tests for the wf.py entry point (argument routing)."""
import contextlib
import importlib.util
import io
import json
import sys
import tempfile
import unittest
from pathlib import Path

SKILL = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SKILL))

import wf  # noqa: E402

HAS_JSONSCHEMA = importlib.util.find_spec("jsonschema") is not None


def run_wf(*argv):
    out, err = io.StringIO(), io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
        try:
            code = wf.main(list(argv))
        except SystemExit as exc:  # argparse exits for -h and usage errors
            code = exc.code if isinstance(exc.code, int) else 1
    return code, out.getvalue(), err.getvalue()


class ValidatePassThroughTests(unittest.TestCase):
    @unittest.skipUnless(HAS_JSONSCHEMA, "jsonschema is not installed")
    def test_option_before_the_file_is_forwarded(self):
        code, out, err = run_wf("validate", "--strict", str(SKILL / "handoff.example.v2.json"))
        self.assertEqual(code, 0, out + err)
        self.assertIn("PASS", out)

    @unittest.skipUnless(HAS_JSONSCHEMA, "jsonschema is not installed")
    def test_file_before_the_option_is_forwarded(self):
        code, out, err = run_wf("validate", str(SKILL / "handoff.example.v2.json"), "--strict")
        self.assertEqual(code, 0, out + err)

    def test_help_is_the_validators_help(self):
        code, out, err = run_wf("validate", "-h")
        self.assertEqual(code, 0, err)
        self.assertIn("--require-approved-plan", out)

    def test_missing_file_is_a_usage_error(self):
        code, _, err = run_wf("validate")
        self.assertEqual(code, 2)
        self.assertIn("handoff", err)


class RoutingTests(unittest.TestCase):
    def test_version_of_an_installed_copy_comes_from_the_install_state(self):
        from wflib import cmd_core

        with tempfile.TemporaryDirectory() as tmp:
            project = Path(tmp)
            skill = project / "skills" / "agent-workflow"  # template layout: a project's own VERSION file must not be mistaken for the method's
            skill.mkdir(parents=True)
            (project / "VERSION").write_text("0.0.1\n", encoding="utf-8")
            (project / ".agent-workflow").mkdir()
            (project / ".agent-workflow" / "install.json").write_text(json.dumps({"method_version": "9.8.7"}), encoding="utf-8")
            saved = cmd_core._SKILL_DIR
            cmd_core._SKILL_DIR = skill
            try:
                self.assertEqual(cmd_core.method_version(), "9.8.7")
            finally:
                cmd_core._SKILL_DIR = saved

    def test_unknown_command_is_a_usage_error(self):
        code, _, err = run_wf("no-such-command")
        self.assertEqual(code, 2)
        self.assertIn("invalid choice", err)

    def test_no_command_prints_the_help_and_blocks(self):
        code, out, _ = run_wf()
        self.assertEqual(code, 2)
        self.assertIn("validate", out)

    def test_version_prints_the_method_version(self):
        code, out, _ = run_wf("version")
        self.assertEqual(code, 0)
        self.assertRegex(out.strip(), r"^agent-workflow \d+\.\d+\.\d+")


if __name__ == "__main__":
    unittest.main()
