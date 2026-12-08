"""Tests for the execution commands: ``step`` (start | finish | status), ``report``, ``check`` and ``run-suite``."""
from __future__ import annotations

import contextlib
import copy
import importlib.util
import io
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

SKILL = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import validate_handoff as vh  # noqa: E402
import wf  # noqa: E402
from wflib import runner, scaffold, status  # noqa: E402
from wflib import scf_baseline, scf_check, scf_suite  # noqa: E402
from wflib.common import WfError, dump_json, load_json, parse_ts, sha256_bytes, sha256_file  # noqa: E402
from wflib.digest import plan_digest  # noqa: E402

try:
    import jsonschema  # noqa: F401

    HAVE_JSONSCHEMA = True
except ImportError:  # pragma: no cover
    HAVE_JSONSCHEMA = False

GIT = shutil.which("git")
SLUG = "export-report"
TASK = "WORKFLOW_HANDOFFS/" + SLUG
PLAN = TASK + "/plan.r1.approved.json"


def py(code: str) -> str:
    """A shell command that runs ``code`` with the interpreter of the test run."""
    return '"%s" -c "%s"' % (sys.executable, code)


CRITERIA = [
    {
        "id": "AC1",
        "condition": "The export function returns the report.",
        "verification": {
            "kind": "command", "instruction": py("raise SystemExit(0)"),
            "expected_result": "exit code 0", "match": {"exit_code": 0},
        },
    },
    {
        "id": "AC2",
        "condition": "The test summary reports the passing tests.",
        "verification": {
            "kind": "command", "instruction": py("print('3 passed')"),
            "expected_result": "3 passed", "match": {"regex": r"\d+ passed"},
        },
    },
    {
        "id": "AC3",
        "condition": "The guide describes the export.",
        "verification": {
            "kind": "observation", "instruction": "Read the guide.", "expected_result": "The export is documented.",
        },
    },
]


def filled(node, overrides=None, where="$"):
    overrides = overrides or {}
    if isinstance(node, str):
        if not node.lstrip().startswith("<FILL"):
            return node
        for suffix, value in overrides.items():
            if where.endswith(suffix):
                return value
        return "src/app.py" if node.startswith("<FILL-") else "Filled text for %s" % where
    if isinstance(node, dict):
        return {key: filled(item, overrides, "%s.%s" % (where, key)) for key, item in node.items()}
    if isinstance(node, list):
        return [filled(item, overrides, "%s[%d]" % (where, index)) for index, item in enumerate(node)]
    return node


def git(root, *args):
    command = ["git", "-c", "user.name=Tester", "-c", "user.email=tester@example.com", "-c", "commit.gpgsign=false",
               "-c", "core.autocrlf=false"] + list(args)
    done = subprocess.run(command, cwd=str(root), stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    if done.returncode != 0:
        raise AssertionError("git %s failed: %s" % (" ".join(args), done.stderr.decode("utf-8", "replace")))
    return done.stdout.decode("utf-8", "replace")


class Workspace:
    """A throw-away project folder with sources and, on demand, an approved two-step plan."""

    def __init__(self, clone_of=None, use_git=False):
        self._tmp = tempfile.TemporaryDirectory(prefix="wf-runner-")
        self.root = Path(self._tmp.name).resolve()
        if clone_of is not None:
            shutil.copytree(str(clone_of), str(self.root), dirs_exist_ok=True)
        else:
            self.write("src/app.py", "def export():\n    return None\n")
            self.write("src/old.py", "OLD = 1\n")
            self.write("docs/guide.md", "# Guide\n")
            if use_git:
                git(self.root, "init", "-q")
                git(self.root, "add", "-A")
                git(self.root, "commit", "-q", "-m", "initial")

    def cleanup(self):
        self._tmp.cleanup()

    def write(self, rel, text):
        path = self.root / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")
        return path

    def task(self, slug=SLUG):
        return self.root / "WORKFLOW_HANDOFFS" / slug

    def load(self, rel):
        return load_json(self.root / rel)

    def cli(self, *argv):
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = wf.main([str(item) for item in argv] + ["--root", str(self.root)])
        return code, out.getvalue(), err.getvalue()

    def new(self, stage, slug=SLUG, **options):
        return scaffold.new_artifact(self.root, stage, slug, err=io.StringIO(), **options)

    def fill(self, rel, overrides=None, edit=None):
        document = filled(load_json(self.root / rel), overrides)
        if edit:
            edit(document)
        dump_json(self.root / rel, document)
        return document

    def draft_chain(self, slug=SLUG, first_paths=("src",), independent=False, revision_edit=None, allow=("src", "docs")):
        """brief -> prompt -> plan with every placeholder replaced; step-1 covers AC1 and AC2, step-2 covers AC3."""
        base = "WORKFLOW_HANDOFFS/%s/" % slug
        self.new("brief", slug, objective="Add an export function", allow=list(allow))
        self.fill(base + "brief.r1.json", edit=lambda d: d.update(acceptance_criteria=copy.deepcopy(CRITERIA)))
        self.new("prompt", slug)
        self.fill(base + "prompt.r1.json")
        self.new("plan", slug)

        def steps(document):
            first = document["payload"]["steps"][0]
            first.update(paths=list(first_paths), acceptance_refs=["AC1", "AC2"])
            second = copy.deepcopy(first)
            second.update({
                "id": "step-2", "action": "Describe the export in the guide", "paths": ["docs/guide.md"],
                "depends_on": [] if independent else ["step-1"], "acceptance_refs": ["AC3"],
                "verification": copy.deepcopy(CRITERIA[2]["verification"]),
            })
            document["payload"]["steps"].append(second)
            if revision_edit:
                revision_edit(document)

        self.fill(base + "plan.r1.json", edit=steps)
        return base + "plan.r1.json"

    def approve(self, rel, revision_label=None):
        return scaffold.approve_plan(
            self.root, rel, approver="Ada Lovelace", confirm=plan_digest(self.load(rel))[:8],
            out=io.StringIO(), err=io.StringIO(),
        )

    def approved_chain(self, **options):
        self.approve(self.draft_chain(**options))
        return PLAN

    def report(self, step, status="PASS", plan=PLAN, **options):
        """A complete (placeholder-free) report of ``step`` with ``status`` for every criterion; returns its path."""
        refs = next(item for item in self.load(plan)["payload"]["steps"] if item["id"] == step)["acceptance_refs"]
        path = runner.create_report(
            self.root, SLUG, plan, step, status=status, results=["%s=%s" % (ref, status) for ref in refs],
            err=io.StringIO(), **options
        )
        rel = path.relative_to(self.root).as_posix()
        self.fill(rel)
        return rel

    def validate(self, rel, **flags):
        return vh.validate_path(self.root / rel, self.root, **flags)


class Shell:
    """A scripted stand-in for the platform shell used by ``wf check``."""

    def __init__(self, *results, out=None):
        self.results = list(results)
        self.calls = []
        self.out = out

    def __call__(self, command, cwd, timeout):
        if self.out is not None:
            assert "$ %s" % command in self.out.getvalue(), "the command must be printed before it runs"
        self.calls.append((command, Path(cwd), timeout))
        return self.results.pop(0) if self.results else (0, "")


class WorkspaceCase(unittest.TestCase):
    def workspace(self, clone_of=None, use_git=False):
        ws = Workspace(clone_of, use_git)
        self.addCleanup(ws.cleanup)
        return ws

    def start(self, ws, step="step-1", **options):
        return runner.start_step(ws.root, PLAN, step, out=io.StringIO(), err=options.pop("err", io.StringIO()), **options)

    def finish(self, ws, **options):
        out, err = io.StringIO(), io.StringIO()
        return runner.finish_step(ws.root, SLUG, out=out, err=err, **options), out.getvalue(), err.getvalue()


def legacy_chain(ws, slug="legacy-task"):
    """A schema 1.0 brief -> prompt -> plan built from the shipped legacy example; returns the plan path."""
    base = load_json(SKILL / "handoff.example.json")
    ws.write(base["artifacts"][0]["path"], "# Authoritative procedure\n")
    folder = ws.task(slug)
    rel = "WORKFLOW_HANDOFFS/%s/" % slug
    brief = dict(base, task_id=slug, handoff_id=slug + ".brief.r1")
    dump_json(folder / "brief.r1.json", brief)

    def link(previous, name):
        return {"path": rel + name, "handoff_id": previous["handoff_id"], "revision": 1, "sha256": sha256_file(folder / name)}

    prompt = dict(brief, handoff_id=slug + ".prompt.r1", stage="prompt", producer="Prompter", consumer="Planner",
                  predecessor=link(brief, "brief.r1.json"),
                  payload={"implementation_prompt": "Clarify the procedure.", "done_when": "AC1 holds."})
    dump_json(folder / "prompt.r1.json", prompt)
    plan = dict(brief, handoff_id=slug + ".plan.r1", stage="plan", producer="Planner", consumer="Executor",
                predecessor=link(prompt, "prompt.r1.json"),
                payload={"summary": "One documentation step.", "decision_record": None, "steps": [{
                    "id": "step-1", "action": "Edit the procedure", "paths": [base["artifacts"][0]["path"]], "depends_on": [],
                    "acceptance_refs": ["AC1"],
                    "verification": {"kind": "observation", "instruction": "Read it.", "expected_result": "Clear."}}]})
    dump_json(folder / "plan.r1.json", plan)
    return rel + "plan.r1.json"


# --------------------------------------------------------------------------- step start

@unittest.skipUnless(HAVE_JSONSCHEMA, "jsonschema is not installed")
class StepStart(WorkspaceCase):
    @classmethod
    def setUpClass(cls):
        cls.base = Workspace()
        cls.addClassCleanup(cls.base.cleanup)
        cls.base.approved_chain()
        cls.independent = Workspace()
        cls.addClassCleanup(cls.independent.cleanup)
        cls.independent.approved_chain(independent=True)

    def test_preflight_passes_and_writes_the_marker(self):
        ws = self.workspace(self.base.root)
        out = io.StringIO()
        marker = runner.start_step(ws.root, PLAN, "step-1", out=out, err=io.StringIO())
        path = ws.task() / ".active-step.json"
        self.assertEqual(load_json(path), marker)
        self.assertEqual(sorted(marker), sorted(
            ["schema", "task_id", "plan_path", "plan_sha256", "step_id", "allowed_paths", "started_at", "baseline"]))
        self.assertEqual((marker["schema"], marker["task_id"], marker["step_id"]), (1, SLUG, "step-1"))
        self.assertEqual(marker["plan_path"], PLAN)
        self.assertEqual(marker["plan_sha256"], sha256_file(ws.root / PLAN))
        self.assertEqual(marker["allowed_paths"], ["src"])
        parse_ts(marker["started_at"], require_offset=True)
        self.assertEqual(marker["baseline"], {"git": False, "files": {
            "src/app.py": sha256_file(ws.root / "src" / "app.py"), "src/old.py": sha256_file(ws.root / "src" / "old.py")}})
        self.assertIn("Preflight OK", out.getvalue())
        self.assertIn("allowed paths: src", out.getvalue())
        self.assertNotIn(b"\r", path.read_bytes())

    def test_a_dependency_without_a_pass_report_blocks_the_step(self):
        ws = self.workspace(self.base.root)
        with self.assertRaises(WfError) as context:
            self.start(ws, "step-2")
        self.assertIn("depends on 'step-1'", str(context.exception))
        self.assertFalse((ws.task() / ".active-step.json").exists())
        for status in ("FAIL", "BLOCKED"):
            path = ws.report("step-1", status)
            with self.assertRaises(WfError) as context:
                self.start(ws, "step-2")
            self.assertIn(status, str(context.exception))
            (ws.root / path).unlink()

    def test_a_valid_pass_report_of_the_dependency_unblocks_the_step(self):
        ws = self.workspace(self.base.root)
        ws.report("step-1", "PASS")
        marker = self.start(ws, "step-2")
        self.assertEqual((marker["step_id"], marker["allowed_paths"]), ("step-2", ["docs/guide.md"]))

    def test_only_the_latest_report_revision_counts(self):
        ws = self.workspace(self.base.root)
        ws.report("step-1", "PASS")
        ws.report("step-1", "FAIL")  # revision 2 is newer: the step is failed again
        with self.assertRaises(WfError):
            self.start(ws, "step-2")
        ws.report("step-1", "PASS")  # revision 3
        self.start(ws, "step-2")

    def test_a_report_that_does_not_validate_does_not_count(self):
        ws = self.workspace(self.base.root)
        rel = ws.report("step-1", "PASS")
        report = ws.load(rel)
        report["payload"]["changed_paths"] = ["docs/guide.md"]  # inside the scope but outside the paths of step-1
        dump_json(ws.root / rel, report)
        with self.assertRaises(WfError) as context:
            self.start(ws, "step-2")
        self.assertIn("invalid", str(context.exception))
        self.assertIn("outside the executed step", str(context.exception))

    def test_a_report_against_another_plan_file_does_not_count(self):
        ws = self.workspace(self.base.root)
        rel = ws.report("step-1", "PASS")
        report = ws.load(rel)
        report["artifacts"][0]["path"] = TASK + "/plan.r1.json"  # the draft, not the approved snapshot
        report["artifacts"][0]["sha256"] = sha256_file(ws.task() / "plan.r1.json")
        report["predecessor"] = None
        dump_json(ws.root / rel, report)
        with self.assertRaises(WfError):
            self.start(ws, "step-2")

    def test_an_already_completed_step_is_not_started_again(self):
        ws = self.workspace(self.base.root)
        report = ws.report("step-1", "PASS")
        with self.assertRaises(WfError) as context:
            self.start(ws, "step-1")
        self.assertIn("already has a PASS report", str(context.exception))
        self.assertIn(report, str(context.exception))

    def test_a_failed_step_can_be_started_again(self):
        ws = self.workspace(self.base.root)
        ws.report("step-1", "BLOCKED")
        self.assertEqual(self.start(ws, "step-1")["step_id"], "step-1")

    def test_another_active_step_blocks_unless_forced(self):
        ws = self.workspace(self.independent.root)
        first = self.start(ws, "step-1")
        with self.assertRaises(WfError) as context:
            self.start(ws, "step-2")
        message = str(context.exception)
        self.assertIn("still active", message)
        self.assertIn("step finish", message)
        self.assertIn("--force", message)
        self.assertEqual(load_json(ws.task() / ".active-step.json"), first)
        forced = self.start(ws, "step-2", force=True)
        self.assertEqual(load_json(ws.task() / ".active-step.json")["step_id"], "step-2")
        self.assertEqual(forced["allowed_paths"], ["docs/guide.md"])

    def test_starting_the_active_step_again_keeps_its_baseline(self):
        ws = self.workspace(self.base.root)
        first = self.start(ws, "step-1")
        ws.write("src/app.py", "changed after the start\n")
        out = io.StringIO()
        again = runner.start_step(ws.root, PLAN, "step-1", out=out, err=io.StringIO())
        self.assertEqual(again, first)
        self.assertIn("already active", out.getvalue())
        self.assertEqual(load_json(ws.task() / ".active-step.json")["baseline"], first["baseline"])

    def test_unknown_steps_and_plans_that_are_not_executable_are_refused(self):
        ws = self.workspace(self.base.root)
        with self.assertRaises(WfError) as context:
            self.start(ws, "step-9")
        self.assertIn("no step 'step-9'", str(context.exception))
        with self.assertRaises(WfError) as context:
            runner.start_step(ws.root, TASK + "/plan.r1.json", "step-1", out=io.StringIO(), err=io.StringIO())
        self.assertIn("not executable", str(context.exception))
        with self.assertRaises(WfError):
            runner.start_step(ws.root, TASK + "/missing.json", "step-1", out=io.StringIO(), err=io.StringIO())
        outside = ws.root.parent / "elsewhere-plan.json"
        with self.assertRaises(WfError):
            runner.start_step(ws.root, str(outside), "step-1", out=io.StringIO(), err=io.StringIO())
        snapshot = ws.load(PLAN)
        snapshot["payload"]["steps"][0]["action"] = "Tampered after approval"
        dump_json(ws.root / PLAN, snapshot)
        with self.assertRaises(WfError) as context:
            self.start(ws, "step-1")
        self.assertIn("approved_sha256", str(context.exception))
        self.assertFalse((ws.task() / ".active-step.json").exists())

    def test_an_earlier_incomplete_step_is_a_warning_and_a_batch_is_informational(self):
        def batch(document):
            document["payload"]["risk"] = {"level": "LOW", "triggers": ["Documentation and a tiny function"]}
            document["payload"]["execution"] = {"mode": "batch", "steps": ["step-1", "step-2"]}

        ws = self.workspace()
        ws.approve(ws.draft_chain(independent=True, revision_edit=batch))
        err, out = io.StringIO(), io.StringIO()
        runner.start_step(ws.root, PLAN, "step-2", out=out, err=err)
        self.assertIn("WARNING: earlier step 'step-1' is not complete", err.getvalue())
        self.assertIn("batch (informational)", out.getvalue())
        self.assertIn("step-1, step-2", out.getvalue())

    def test_a_superseded_plan_revision_gets_a_warning(self):
        ws = self.workspace(self.base.root)
        ws.new("plan")
        ws.fill(TASK + "/plan.r2.json", edit=lambda d: d["payload"]["steps"][0].update(paths=["src"]))
        ws.approve(TASK + "/plan.r2.json")
        err = io.StringIO()
        runner.start_step(ws.root, PLAN, "step-1", out=io.StringIO(), err=err)
        self.assertIn("superseded by %s/plan.r2.approved.json" % TASK, err.getvalue())

    def test_unchanged_completed_steps_survive_a_replan_and_changed_ones_do_not(self):
        ws = self.workspace(self.base.root)
        ws.report("step-1", "PASS")

        def replan(change_first):
            def edit(document):
                steps = copy.deepcopy(ws.load(PLAN)["payload"]["steps"])
                if change_first:
                    steps[0]["action"] = "A different action for the first step"
                document["payload"]["steps"] = steps
            return edit

        for number, change in ((2, False), (3, True)):
            ws.new("plan", revision=number)
            ws.fill("%s/plan.r%d.json" % (TASK, number), edit=replan(change))
            ws.approve("%s/plan.r%d.json" % (TASK, number))
        carried = "%s/plan.r2.approved.json" % TASK
        marker = runner.start_step(ws.root, carried, "step-2", out=io.StringIO(), err=io.StringIO())
        self.assertEqual(marker["plan_path"], carried)
        runner.finish_step(ws.root, SLUG, out=io.StringIO(), err=io.StringIO())
        with self.assertRaises(WfError) as context:
            runner.start_step(ws.root, "%s/plan.r3.approved.json" % TASK, "step-2", out=io.StringIO(), err=io.StringIO())
        self.assertIn("depends on 'step-1'", str(context.exception))

    def test_cli_step_start_finish_and_status(self):
        ws = self.workspace(self.base.root)
        code, out, err = ws.cli("step", "start", PLAN.replace("/", os.sep), "step-1")  # native separators are fine
        self.assertEqual(code, 0, err)
        self.assertIn("Preflight OK", out)
        code, out, _ = ws.cli("step", "status", SLUG)
        self.assertEqual(code, 0)
        self.assertIn("Active step step-1", out)
        code, out, _ = ws.cli("step", "status", SLUG, "--json")
        status = json.loads(out)
        self.assertEqual((status["active"], status["marker"]["step_id"], status["changed_paths"]), (True, "step-1", []))
        ws.write("src/app.py", "def export():\n    return 'ok'\n")
        code, out, err = ws.cli("step", "finish", SLUG)
        self.assertEqual((code, json.loads(out)), (0, ["src/app.py"]), err)
        self.assertFalse((ws.task() / ".active-step.json").exists())
        code, out, _ = ws.cli("step", "status", SLUG)
        self.assertIn("No active step", out)
        self.assertEqual(json.loads(ws.cli("step", "status", SLUG, "--json")[1])["active"], False)
        code, _, err = ws.cli("step", "finish", SLUG)
        self.assertEqual(code, 2)
        self.assertIn("no active step", err)
        self.assertEqual(ws.cli("step", "start", PLAN, "step-2")[0], 2)  # dependency not done
        self.assertEqual(ws.cli("step", "start", PLAN, "nope")[0], 2)

    def test_a_corrupt_marker_blocks_with_an_explanation_and_force_replaces_it(self):
        ws = self.workspace(self.base.root)
        (ws.task() / ".active-step.json").write_text("{not json", encoding="utf-8")
        with self.assertRaises(WfError) as context:
            self.start(ws)
        self.assertIn("corrupt active-step marker", str(context.exception))
        (ws.task() / ".active-step.json").write_text(json.dumps({"schema": 1}), encoding="utf-8")
        with self.assertRaises(WfError):
            scf_baseline.read_marker(ws.root, SLUG)
        marker = self.start(ws, force=True)
        self.assertEqual(scf_baseline.read_marker(ws.root, SLUG), marker)


# --------------------------------------------------------------------------- changed paths

@unittest.skipUnless(HAVE_JSONSCHEMA, "jsonschema is not installed")
class LegacyPlanExecution(WorkspaceCase):
    def test_a_schema_1_plan_is_executed_and_reported_with_schema_2_artifacts(self):
        ws = self.workspace()
        slug = "legacy-task"
        plan = legacy_chain(ws, slug)
        approved = scaffold.approve_plan(ws.root, plan, approver="Ada", confirm=plan_digest(ws.load(plan))[:8],
                                         out=io.StringIO(), err=io.StringIO())
        rel = approved.relative_to(ws.root).as_posix()
        err = io.StringIO()
        marker = runner.start_step(ws.root, rel, "step-1", out=io.StringIO(), err=err)
        self.assertIn("legacy approval", err.getvalue())  # the validator's warning travels to the Executor
        source = marker["allowed_paths"][0]
        ws.write(source, "# Clarified procedure\n")
        outcome = scf_check.run_check(ws.root, rel, "step-1", out=io.StringIO(), err=io.StringIO())
        self.assertEqual((outcome.ok, outcome.paths), (True, []))
        self.assertIn("observation", outcome.notices[0])
        path = runner.create_report(ws.root, slug, rel, "step-1", status="PASS", results=["AC1=PASS"], err=io.StringIO())
        report = load_json(path)
        self.assertEqual((report["schema_version"], report["predecessor"]["handoff_id"]), ("2.0", slug + ".plan.r1.approved"))
        self.assertEqual((report["payload"]["changed_paths"], report["payload"]["correction_cycles"]), ([source], 0))
        report_rel = path.relative_to(ws.root).as_posix()
        ws.fill(report_rel)
        self.assertEqual(ws.validate(report_rel, check_files=True).errors, [])  # a 2.0 report of a 1.0 plan
        self.assertEqual(runner.finish_step(ws.root, slug, out=io.StringIO(), err=io.StringIO()), [source])
        state = status.task_status(ws.root, slug)
        self.assertEqual((state["phase"], state["plan"]["schema_version"], state["plan"]["done"], state["next"]["situation"]),
                         ("done", "1.0", 1, "done"))
        self.assertTrue(any("legacy approval" in note for note in state["notes"]))


# --------------------------------------------------------------------------- changed paths

@unittest.skipUnless(HAVE_JSONSCHEMA, "jsonschema is not installed")
class ChangedPaths(WorkspaceCase):
    def test_a_project_without_git_compares_the_files_below_the_step_paths(self):
        ws = self.workspace()
        ws.approved_chain()
        marker = self.start(ws)
        self.assertFalse(marker["baseline"]["git"])
        ws.write("src/app.py", "def export():\n    return 'ok'\n")
        ws.write("src/new.py", "NEW = 1\n")
        (ws.root / "src" / "old.py").unlink()
        ws.write("docs/guide.md", "not a step path: invisible without git\n")
        changed, out, err = self.finish(ws)
        self.assertEqual(changed, ["src/app.py", "src/new.py", "src/old.py"])
        self.assertEqual(json.loads(out), changed)
        self.assertEqual(err, "")
        self.assertFalse((ws.task() / ".active-step.json").exists())

    def test_a_file_changed_and_restored_is_not_a_change(self):
        ws = self.workspace()
        ws.approved_chain()
        self.start(ws)
        original = (ws.root / "src" / "app.py").read_bytes()
        ws.write("src/app.py", "temporary\n")
        (ws.root / "src" / "app.py").write_bytes(original)
        self.assertEqual(self.finish(ws)[0], [])

    def test_a_file_the_step_is_meant_to_create_shows_up_when_it_appears(self):
        ws = self.workspace()
        ws.approved_chain(first_paths=("src/brand_new.py", "src/not_there"))
        marker = self.start(ws)
        self.assertEqual(marker["baseline"]["files"], {})  # neither path exists yet
        ws.write("src/brand_new.py", "NEW = 1\n")
        ws.write("src/not_there/inner.py", "INNER = 1\n")  # a directory that did not exist either
        ws.write("src/unrelated.py", "invisible: not below a step path\n")
        self.assertEqual(self.finish(ws)[0], ["src/brand_new.py", "src/not_there/inner.py"])

    def test_keep_leaves_the_marker_in_place(self):
        ws = self.workspace()
        ws.approved_chain()
        self.start(ws)
        self.finish(ws, keep=True)
        self.assertTrue((ws.task() / ".active-step.json").is_file())
        with self.assertRaises(WfError):
            runner.finish_step(ws.root, "no-such-task", out=io.StringIO(), err=io.StringIO())

    def test_bookkeeping_files_of_the_task_are_excluded_unless_a_step_path_covers_them(self):
        ws = self.workspace()
        change = TASK + "/change"
        ws.approved_chain(first_paths=("src", change), allow=("src", "docs", change))
        marker = self.start(ws)
        for name in ("evidence/step-1.AC1.r1.json", "report.step-1.r1.json", "notes.md"):
            ws.write("%s/%s" % (TASK, name), "bookkeeping\n")
        ws.write(change + "/runs/baseline.r1.json", "{}\n")
        ws.write("src/app.py", "changed\n")
        self.assertEqual(scf_baseline.compute_changed_paths(ws.root, marker), [change + "/runs/baseline.r1.json", "src/app.py"])

    def test_the_marker_itself_is_never_a_change(self):
        ws = self.workspace()
        ws.approved_chain(first_paths=("src", TASK), allow=("src", "docs", TASK))  # a step path covering the whole task folder
        marker = self.start(ws)
        ws.write(TASK + "/change/extra.json", "{}\n")
        self.assertEqual(scf_baseline.compute_changed_paths(ws.root, marker), [TASK + "/change/extra.json"])

    def test_too_many_files_advise_git(self):
        ws = self.workspace()
        ws.approved_chain()
        with mock.patch.object(scf_baseline, "MAX_FILES", 1):
            with self.assertRaises(WfError) as context:
                self.start(ws)
        self.assertIn("git", str(context.exception))


@unittest.skipUnless(HAVE_JSONSCHEMA and GIT, "jsonschema or git is not available")
class ChangedPathsWithGit(WorkspaceCase):
    CHANGE = TASK + "/change"

    @classmethod
    def setUpClass(cls):
        # one repository with committed sources, an ignore rule and an approved plan (untracked artifacts)
        cls.base = Workspace()
        cls.addClassCleanup(cls.base.cleanup)
        cls.base.write(".gitignore", "build/\n")
        cls.base.write("src/legacy.py", "LEGACY = 1\n")
        git(cls.base.root, "init", "-q")
        git(cls.base.root, "add", "-A")
        git(cls.base.root, "commit", "-q", "-m", "initial")
        cls.base.approved_chain(first_paths=("src", cls.CHANGE), allow=("src", "docs", cls.CHANGE))

    def prepared(self):
        return self.workspace(self.base.root)

    def test_modified_new_deleted_staged_and_renamed_files_are_reported(self):
        ws = self.prepared()
        ws.write("README.md", "outside the step but inside the repository\n")
        git(ws.root, "add", "README.md")  # staged before the step: part of the baseline, not a change
        ws.write("src/draft.py", "untracked before the step\n")
        marker = self.start(ws)
        self.assertTrue(marker["baseline"]["git"])
        self.assertIn("README.md", marker["baseline"]["files"])
        self.assertIn("src/draft.py", marker["baseline"]["files"])
        self.assertIn(PLAN, marker["baseline"]["files"])  # untracked task artifacts are in the baseline too
        ws.write("src/app.py", "def export():\n    return 'ok'\n")
        ws.write("src/new.py", "NEW = 1\n")
        (ws.root / "src" / "old.py").unlink()
        ws.write("docs/guide.md", "# Guide\n\nStaged during the step.\n")
        git(ws.root, "add", "docs/guide.md")
        ws.write("build/output.bin", "generated, ignored by git\n")
        changed, out, err = self.finish(ws)
        self.assertEqual(changed, ["docs/guide.md", "src/app.py", "src/new.py", "src/old.py"])
        self.assertIn("outside the step paths", err)
        self.assertIn("docs/guide.md", err)
        self.assertNotIn("src/app.py", err)
        # a file dirty before the step is a change once it changes again; staged removals and renames stay visible
        self.start(ws)
        ws.write("src/draft.py", "changed again during the second step\n")
        git(ws.root, "rm", "-q", "src/legacy.py")
        git(ws.root, "mv", "src/app.py", "src/main.py")
        self.assertEqual(self.finish(ws)[0], ["src/app.py", "src/draft.py", "src/legacy.py", "src/main.py"])

    def test_task_bookkeeping_is_excluded_and_a_covered_change_folder_is_not(self):
        ws = self.prepared()
        self.start(ws)
        for name in ("evidence/step-1.AC1.r1.json", "report.step-1.r1.json", "THINK.r1.md"):
            ws.write("%s/%s" % (TASK, name), "bookkeeping\n")
        ws.write(self.CHANGE + "/runs/baseline.r1.json", "{}\n")
        ws.write("WORKFLOW_HANDOFFS/other-task/brief.r1.json", "{}\n")  # another task's folder is not bookkeeping
        ws.write(".agent-workflow/hook-state.json", "{}\n")  # the stop guard's counters
        ws.write("src/app.py", "def export():\n    return 'ok'\n")
        err = io.StringIO()
        path = runner.create_report(ws.root, SLUG, PLAN, "step-1", err=err)
        expected = [self.CHANGE + "/runs/baseline.r1.json", "WORKFLOW_HANDOFFS/other-task/brief.r1.json", "src/app.py"]
        self.assertEqual(load_json(path)["payload"]["changed_paths"], expected)
        self.assertIn("WORKFLOW_HANDOFFS/other-task/brief.r1.json", err.getvalue())
        self.assertNotIn("hook-state", err.getvalue())
        rel = path.relative_to(ws.root).as_posix()  # what is outside the step can never pass the validation
        ws.fill(rel)
        errors = ws.validate(rel, check_files=True).errors
        self.assertTrue(any("other-task/brief.r1.json" in error for error in errors), errors)
        self.assertEqual(self.finish(ws)[0], expected)

    def test_a_project_below_the_repository_root_and_a_repository_without_commits(self):
        ws = self.workspace()
        git(ws.root, "init", "-q")  # no commit yet
        ws.write("project/src/app.py", "x = 1\n")
        ws.write("project/docs/guide.md", "# Guide\n")
        folder = ws.root / "project"  # the project folder is below the work tree root: paths are relative to it
        self.assertEqual(sorted(scf_baseline.git_state(folder)), ["docs/guide.md", "src/app.py"])
        git(ws.root, "add", "project/src/app.py")  # staged: still visible
        ws.write("src/outside.py", "outside the project folder\n")
        state = scf_baseline.git_state(folder)
        self.assertEqual(sorted(state), ["docs/guide.md", "src/app.py"])
        self.assertEqual(state["src/app.py"], sha256_file(folder / "src" / "app.py"))


# --------------------------------------------------------------------------- report

@unittest.skipUnless(HAVE_JSONSCHEMA, "jsonschema is not installed")
class Report(WorkspaceCase):
    @classmethod
    def setUpClass(cls):
        cls.base = Workspace()
        cls.addClassCleanup(cls.base.cleanup)
        cls.base.approved_chain()

    def setUp(self):
        self.ws = self.workspace(self.base.root)

    def create(self, **options):
        return runner.create_report(self.ws.root, SLUG, PLAN, options.pop("step", "step-1"), err=options.pop("err", io.StringIO()), **options)

    def checked(self, step="step-1", **options):
        outcome = scf_check.run_check(self.ws.root, PLAN, step, runner=options.pop("shell", Shell((0, "ok\n"), (0, "3 passed\n"))),
                                      out=io.StringIO(), err=io.StringIO(), **options)
        return outcome

    def test_the_default_report_is_blocked_with_placeholders_and_never_pass(self):
        path = self.create()
        document = load_json(path)
        self.assertEqual(path.name, "report.step-1.r1.json")
        self.assertEqual(document["payload"]["status"], "BLOCKED")
        self.assertEqual([row["status"] for row in document["payload"]["results"]], ["BLOCKED", "BLOCKED"])
        self.assertEqual([row["criterion_ref"] for row in document["payload"]["results"]], ["AC1", "AC2"])
        self.assertTrue(all(row["evidence"].startswith("<FILL") for row in document["payload"]["results"]))
        self.assertEqual(document["payload"]["changed_paths"], [])
        errors = self.ws.validate(path.relative_to(self.ws.root).as_posix()).errors
        self.assertTrue(errors and all("unresolved placeholder" in error for error in errors), errors)
        self.assertEqual(self.create().name, "report.step-1.r2.json")

    def test_pass_must_be_asked_for_explicitly_and_for_every_criterion(self):
        with self.assertRaises(WfError) as context:
            self.create(status="PASS")
        self.assertIn("every criterion", str(context.exception))
        with self.assertRaises(WfError):
            self.create(status="PASS", results=["AC1=PASS"])  # AC2 is missing
        with self.assertRaises(WfError):
            self.create(status="PASS", results=["AC1=PASS", "AC2=FAIL"])
        # every criterion PASS but no --status: the overall status stays BLOCKED, with a note
        err = io.StringIO()
        path = self.create(results=["AC1=PASS", "AC2=PASS"], err=err)
        self.assertEqual(load_json(path)["payload"]["status"], "BLOCKED")
        self.assertIn("add --status PASS", err.getvalue())
        self.assertEqual(sorted(path.parent.glob("report.step-1.r*.json"))[-1], path)

    def test_pass_without_evidence_files_keeps_the_text_to_write_by_hand(self):
        path = self.create(status="PASS", results=["AC1=PASS", "AC2=PASS"])
        document = load_json(path)
        self.assertEqual(document["payload"]["status"], "PASS")
        self.assertTrue(all(row["evidence"].startswith("<FILL") and "evidence_ref" not in row for row in document["payload"]["results"]))
        rel = path.relative_to(self.ws.root).as_posix()
        self.assertTrue(any("unresolved placeholder" in e for e in self.ws.validate(rel).errors))
        self.ws.fill(rel)
        self.assertEqual(self.ws.validate(rel, check_files=True).errors, [])

    def test_evidence_files_become_evidence_text_and_references(self):
        outcome = self.checked(shell=Shell((0, "ok\n"), (0, "3 passed\n")))
        self.assertTrue(outcome.ok)
        first, second = outcome.paths
        path = self.create(status="PASS", results=["AC1=PASS:" + first, "AC2=PASS:" + second])
        rel = path.relative_to(self.ws.root).as_posix()
        document = load_json(path)
        first_row = document["payload"]["results"][0]
        evidence = self.ws.load(first)
        self.assertEqual(first_row["evidence"], "exit_code=0; output_sha256=%s" % evidence["output_sha256"])
        self.assertEqual(first_row["evidence_ref"], {"path": first, "sha256": sha256_file(self.ws.root / first)})
        self.assertEqual(self.ws.validate(rel, check_files=True).errors, [])
        (self.ws.root / second).write_text("{}\n", encoding="utf-8")
        self.assertIn("Stale evidence file: " + second, self.ws.validate(rel, check_files=True).errors)
        (self.ws.root / first).unlink()
        self.assertIn("Missing evidence file: " + first, self.ws.validate(rel, check_files=True).errors)

    def test_evidence_must_belong_to_the_same_task_step_criterion_and_plan(self):
        outcome = self.checked()
        first, second = outcome.paths
        with self.assertRaises(WfError) as context:
            self.create(results=["AC2=PASS:" + first])  # evidence of AC1 offered for AC2
        self.assertIn("another task, step, criterion or plan revision", str(context.exception))
        with self.assertRaises(WfError):
            self.create(results=["AC1=PASS:WORKFLOW_HANDOFFS/%s/evidence/none.json" % SLUG])
        (self.ws.task() / "evidence" / "junk.json").write_text('{"x": 1}', encoding="utf-8")
        with self.assertRaises(WfError) as context:
            self.create(results=["AC1=PASS:WORKFLOW_HANDOFFS/%s/evidence/junk.json" % SLUG])
        self.assertIn("not a `wf check` evidence file", str(context.exception))
        outside = self.ws.root.parent / "outside-evidence.json"
        with self.assertRaises(WfError):
            self.create(results=["AC1=PASS:" + str(outside)])

    def test_pass_is_refused_when_the_evidence_shows_a_failure_or_a_timeout(self):
        failed = self.checked(shell=Shell((1, "boom\n"), (0, "no tests\n"))).paths
        with self.assertRaises(WfError) as context:
            self.create(status="PASS", results=["AC1=PASS:" + failed[0], "AC2=PASS:" + failed[1]])
        self.assertIn("timeout or a failed match", str(context.exception))
        timed_out = self.checked(shell=Shell(scf_check.CommandResult(None, b"partial", True), (0, "3 passed\n"))).paths
        with self.assertRaises(WfError):
            self.create(results=["AC1=PASS:" + timed_out[0]])
        path = self.create(status="FAIL", results=["AC1=FAIL:" + failed[0], "AC2=FAIL:" + failed[1]])
        document = load_json(path)
        self.assertEqual(document["payload"]["status"], "FAIL")
        self.assertEqual(document["payload"]["results"][0]["evidence"].split(";")[0], "exit_code=1")
        timeout_row = self.create(results=["AC1=BLOCKED:" + timed_out[0]])
        self.assertTrue(load_json(timeout_row)["payload"]["results"][0]["evidence"].startswith("exit_code=timeout;"))

    def start_step(self, step="step-1"):
        return runner.start_step(self.ws.root, PLAN, step, out=io.StringIO(), err=io.StringIO())

    def test_changed_paths_come_from_the_active_step(self):
        self.start_step()
        self.ws.write("src/app.py", "def export():\n    return 'ok'\n")
        self.ws.write("src/extra.py", "EXTRA = 1\n")
        err = io.StringIO()
        path = self.create(err=err)
        self.assertEqual(load_json(path)["payload"]["changed_paths"], ["src/app.py", "src/extra.py"])
        self.assertEqual(err.getvalue(), "")
        rel = path.relative_to(self.ws.root).as_posix()
        self.ws.fill(rel)
        self.assertEqual(self.ws.validate(rel, check_files=True).errors, [])

    def test_without_a_marker_the_list_is_empty_with_a_note_and_a_foreign_marker_is_ignored(self):
        err = io.StringIO()
        self.assertEqual(load_json(self.create(err=err))["payload"]["changed_paths"], [])
        self.assertIn("no active-step marker", err.getvalue())
        ws = self.workspace(self.base.root)
        ws.report("step-1", "PASS")
        runner.start_step(ws.root, PLAN, "step-2", out=io.StringIO(), err=io.StringIO())
        err = io.StringIO()
        path = runner.create_report(ws.root, SLUG, PLAN, "step-1", err=err)
        self.assertEqual(load_json(path)["payload"]["changed_paths"], [])
        self.assertIn("the active step is step-2", err.getvalue())

    def test_inputs_are_checked(self):
        for options in (
            {"cycles": 6}, {"cycles": -1}, {"status": "DONE"}, {"results": ["AC9=PASS"]}, {"results": ["AC1=PASS", "AC1=PASS"]},
            {"results": ["AC1"]}, {"results": ["AC1=MAYBE"]}, {"results": ["=PASS"]},
        ):
            with self.assertRaises(WfError, msg=str(options)):
                self.create(**options)
        with self.assertRaises(WfError):
            runner.create_report(self.ws.root, "other-task", PLAN, "step-1", err=io.StringIO())
        with self.assertRaises(WfError):
            runner.create_report(self.ws.root, SLUG, PLAN, "step-9", err=io.StringIO())
        with self.assertRaises(WfError):
            runner.create_report(self.ws.root, SLUG, TASK + "/plan.r1.json", "step-1", err=io.StringIO())
        self.assertEqual(list(self.ws.task().glob("report.*")), [])
        self.assertEqual(load_json(self.create(cycles=5))["payload"]["correction_cycles"], 5)

    def test_wf_report_and_wf_new_report_build_the_same_skeleton(self):
        first = load_json(self.ws.new("report", plan=PLAN, step="step-1", cycles=2))
        second = load_json(self.create(cycles=2))
        for key in ("created_at", "handoff_id", "revision"):
            first.pop(key), second.pop(key)
        self.assertEqual(first, second)

    def test_cli_report(self):
        code, out, err = self.ws.cli("report", SLUG, "--plan", PLAN, "--step", "step-1", "--cycles", "1")
        self.assertEqual(code, 0, err)
        self.assertIn("Created %s/report.step-1.r1.json (status BLOCKED, correction cycles 1)" % TASK, out)
        self.assertIn("payload.results[0].evidence", out)
        self.assertIn("validate", out)
        evidence = self.checked().paths
        code, out, err = self.ws.cli("report", SLUG, "--plan", PLAN, "--step", "step-1", "--status", "PASS",
                                     "--result", "AC1=PASS:" + evidence[0], "--result", "AC2=PASS:" + evidence[1])
        self.assertEqual(code, 0, err)
        self.assertIn("VALID", out)
        self.assertEqual(self.ws.validate(TASK + "/report.step-1.r2.json", check_files=True).errors, [])
        self.assertEqual(self.ws.cli("report", SLUG, "--plan", PLAN, "--step", "step-1", "--cycles", "9")[0], 2)
        self.assertEqual(self.ws.cli("report", SLUG, "--plan", PLAN, "--step", "step-1", "--status", "PASS")[0], 2)
        with self.assertRaises(SystemExit):  # argparse rejects an unknown status
            with contextlib.redirect_stderr(io.StringIO()):
                self.ws.cli("report", SLUG, "--plan", PLAN, "--step", "step-1", "--status", "DONE")


# --------------------------------------------------------------------------- check

class CheckHelpers(unittest.TestCase):
    def test_output_decoding_never_raises(self):
        self.assertEqual(scf_check.decode_output("caf\u00e9".encode("utf-8")), "caf\u00e9")
        self.assertIsInstance(scf_check.decode_output(b"\xff\xfe\x00broken"), str)
        self.assertEqual(scf_check.decode_output(b""), "")

    def test_match_rules(self):
        match = scf_check.evaluate_match
        self.assertIsNone(match(None, 0, "x", False))
        self.assertIsNone(match({}, 0, "x", False))
        self.assertIs(match({"exit_code": 0}, 0, "", False), True)
        self.assertIs(match({"exit_code": 0}, 1, "", False), False)
        self.assertIs(match({"regex": r"^ok$"}, 0, "fine\nok\n", False), False)  # no MULTILINE: the rule is the author's
        self.assertIs(match({"regex": r"(?m)^ok$"}, 0, "fine\nok\n", False), True)
        self.assertIs(match({"exit_code": 0, "regex": "ok"}, 0, "not fine", False), False)
        self.assertIs(match({"exit_code": 0, "regex": "ok"}, 0, "ok", False), True)
        self.assertIs(match({"exit_code": 0}, None, "", True), False)  # a timeout never matches

    def test_a_result_can_be_given_as_a_tuple(self):
        result = scf_check.coerce_result((3, "text", True))
        self.assertEqual((result.exit_code, result.output, result.timed_out), (3, b"text", True))
        self.assertEqual(scf_check.coerce_result((0, b"raw")).output, b"raw")
        ready = scf_check.CommandResult(0, b"")
        self.assertIs(scf_check.coerce_result(ready), ready)


@unittest.skipUnless(HAVE_JSONSCHEMA, "jsonschema is not installed")
class Check(WorkspaceCase):
    @classmethod
    def setUpClass(cls):
        cls.base = Workspace()
        cls.addClassCleanup(cls.base.cleanup)
        cls.base.approved_chain()
        cls.special = Workspace()  # one step whose criteria are the unusual cases
        cls.addClassCleanup(cls.special.cleanup)
        cls.special.approved_chain(revision_edit=cls.unusual_criteria)

    @staticmethod
    def unusual_criteria(document):
        def command(code, **match):
            verification = {"kind": "command", "instruction": code, "expected_result": "see the match rule"}
            if match:
                verification["match"] = match
            return verification

        extra = {
            "AC1": command("echo <your-name>", exit_code=0),  # unresolved <angle-bracket word>
            "AC2": command(py("print('3 passed')"), regex="([unclosed"),  # invalid regular expression
            "AC4": command(py("raise SystemExit(1)")),  # no match rule
            "AC5": command(py("raise SystemExit(3)"), exit_code=0),  # really fails
            "AC6": command(py("import time; time.sleep(60)"), exit_code=0),  # really times out
        }
        criteria = {item["id"]: item for item in document["acceptance_criteria"]}
        for name, verification in extra.items():
            criteria[name] = {"id": name, "condition": "Condition of %s." % name, "verification": verification}
        document["acceptance_criteria"] = [criteria[name] for name in ("AC1", "AC2", "AC3", "AC4", "AC5", "AC6")]
        document["payload"]["steps"][0]["acceptance_refs"] = ["AC1", "AC2", "AC4", "AC5", "AC6"]

    def setUp(self):
        self.ws = self.workspace(self.base.root)

    def run_check(self, *results, **options):
        out = io.StringIO()
        shell = Shell(*results, out=out)
        outcome = scf_check.run_check(self.ws.root, options.pop("plan", PLAN), options.pop("step", "step-1"), runner=shell,
                                      out=out, err=options.pop("err", io.StringIO()), **options)
        return outcome, shell, out.getvalue()

    def test_commands_run_in_the_project_root_after_being_printed(self):
        outcome, shell, out = self.run_check((0, "ok\n"), (0, "3 passed\n"))
        self.assertEqual([call[0] for call in shell.calls], [CRITERIA[0]["verification"]["instruction"], CRITERIA[1]["verification"]["instruction"]])
        self.assertTrue(all(call[1] == self.ws.root and call[2] == 600.0 for call in shell.calls))
        self.assertTrue(outcome.ok)
        self.assertIn("$ " + CRITERIA[0]["verification"]["instruction"], out)
        self.assertIn("-> AC1: exit_code=0; match_result=true", out)
        self.assertEqual(outcome.notices, [])

    def test_evidence_files_have_the_documented_shape(self):
        output = ("x" * 5000 + "end\n").encode("utf-8")
        outcome, _, _ = self.run_check(scf_check.CommandResult(0, output), (0, "3 passed\n"), timeout=42)
        path = outcome.paths[0]
        self.assertEqual(path, "%s/evidence/step-1.AC1.r1.json" % TASK)
        evidence = self.ws.load(path)
        self.assertEqual(sorted(evidence), sorted([
            "schema", "task_id", "plan_path", "plan_sha256", "step_id", "criterion_ref", "command", "cwd", "started_at",
            "duration_seconds", "exit_code", "timed_out", "output_tail", "output_sha256", "match", "match_result"]))
        self.assertEqual((evidence["schema"], evidence["task_id"], evidence["step_id"], evidence["criterion_ref"]), (1, SLUG, "step-1", "AC1"))
        self.assertEqual((evidence["plan_path"], evidence["plan_sha256"]), (PLAN, sha256_file(self.ws.root / PLAN)))
        self.assertEqual((evidence["exit_code"], evidence["timed_out"], evidence["cwd"]), (0, False, "."))
        self.assertEqual(evidence["output_sha256"], sha256_bytes(output))
        self.assertEqual(evidence["output_tail"], output.decode("utf-8")[-4000:])
        self.assertEqual(len(evidence["output_tail"]), 4000)
        self.assertEqual((evidence["match"], evidence["match_result"]), ({"exit_code": 0}, True))
        self.assertEqual(evidence["command"], CRITERIA[0]["verification"]["instruction"])
        parse_ts(evidence["started_at"], require_offset=True)
        self.assertGreaterEqual(evidence["duration_seconds"], 0)
        self.assertNotIn(b"\r", (self.ws.root / path).read_bytes())

    def test_exit_code_and_regex_matches_decide_the_outcome(self):
        outcome, _, _ = self.run_check((1, "boom\n"), (0, "3 passed\n"))
        self.assertFalse(outcome.ok)
        self.assertEqual([item["match_result"] for item in outcome.evidence], [False, True])
        outcome, _, _ = self.run_check((0, "ok\n"), (0, "no tests ran\n"))
        self.assertFalse(outcome.ok)
        self.assertEqual([item["match_result"] for item in outcome.evidence], [True, False])
        outcome, _, _ = self.run_check((0, "ok\n"), (0, "12 passed in 0.1s\n"))
        self.assertTrue(outcome.ok)

    def test_a_criterion_without_a_match_rule_needs_judgement(self):
        ws = self.workspace(self.special.root)
        out = io.StringIO()
        outcome = scf_check.run_check(ws.root, PLAN, "step-1", criterion="AC4", runner=Shell((1, "failing output\n")), out=out, err=io.StringIO())
        self.assertTrue(outcome.ok)  # nothing machine-checkable failed
        self.assertEqual([item["match_result"] for item in outcome.evidence], [None])
        self.assertEqual(outcome.evidence[0]["exit_code"], 1)
        self.assertEqual(len(outcome.notices), 1)
        self.assertIn("no machine-checkable match rule", outcome.notices[0])
        self.assertIn("exit_code=1", outcome.notices[0])
        self.assertIn("match_result=n/a", out.getvalue())

    def test_a_timeout_is_a_failure_with_its_own_evidence(self):
        outcome, _, out = self.run_check(scf_check.CommandResult(None, b"partial output", True), (0, "3 passed\n"), timeout=7)
        self.assertFalse(outcome.ok)
        evidence = outcome.evidence[0]
        self.assertEqual((evidence["exit_code"], evidence["timed_out"], evidence["match_result"]), (None, True, False))
        self.assertEqual(evidence["output_tail"], "partial output")
        self.assertIn("TIMEOUT after 7s", out)

    def test_evidence_revisions_count_up(self):
        first, _, _ = self.run_check((0, "ok\n"), (0, "3 passed\n"))
        second, _, _ = self.run_check((0, "ok\n"), (0, "3 passed\n"))
        self.assertEqual([Path(p).name for p in first.paths], ["step-1.AC1.r1.json", "step-1.AC2.r1.json"])
        self.assertEqual([Path(p).name for p in second.paths], ["step-1.AC1.r2.json", "step-1.AC2.r2.json"])

    def test_observation_criteria_and_unknown_criteria(self):
        self.ws.report("step-1", "PASS")
        outcome, shell, _ = self.run_check(step="step-2")
        self.assertTrue(outcome.ok and not shell.calls)
        self.assertIn("observation", outcome.notices[0])
        with self.assertRaises(WfError) as context:
            self.run_check(step="step-2", criterion="AC3")
        self.assertIn("observation", str(context.exception))
        with self.assertRaises(WfError):
            self.run_check(step="step-2", criterion="AC9")
        with self.assertRaises(WfError):
            self.run_check(step="step-2", criterion="AC1")  # not covered by this step

    def test_a_single_criterion_can_be_checked(self):
        only, shell, _ = self.run_check((0, "3 passed\n"), criterion="AC2")
        self.assertEqual([item["criterion_ref"] for item in only.evidence], ["AC2"])
        self.assertEqual(len(shell.calls), 1)
        self.assertEqual([Path(path).name for path in only.paths], ["step-1.AC2.r1.json"])

    def test_commands_with_placeholders_or_angle_words_are_refused_before_anything_runs(self):
        for bad in ("echo <FILL: the real command>", "pytest <test-file>", "run <your name>", "tool --in <path/to/file>"):
            with self.assertRaises(WfError, msg=bad):
                scf_check.check_command(bad, allow_angle=False)
        with self.assertRaises(WfError):
            scf_check.check_command("echo <FILL: x>", allow_angle=True)  # a placeholder is never allowed
        with self.assertRaises(WfError):
            scf_check.check_command("   ", allow_angle=True)
        for fine in ("pytest -q tests", "sort < in.txt > out.txt", "python -c \"print(1 < 2)\"", "echo a<b"):
            scf_check.check_command(fine, allow_angle=False)
        scf_check.check_command("tool <in.txt >out.txt", allow_angle=True)
        with self.assertRaises(WfError):
            scf_check.check_command("tool <in.txt >out.txt", allow_angle=False)

    def test_angle_words_in_an_approved_command_are_refused_before_anything_runs(self):
        ws = self.workspace(self.special.root)
        shell = Shell()
        with self.assertRaises(WfError) as context:
            scf_check.run_check(ws.root, PLAN, "step-1", criterion="AC1", runner=shell, out=io.StringIO(), err=io.StringIO())
        self.assertIn("<your-name>", str(context.exception))
        self.assertEqual(shell.calls, [])
        self.assertFalse((ws.task() / "evidence").exists())
        outcome = scf_check.run_check(ws.root, PLAN, "step-1", criterion="AC1", runner=Shell((0, "x")), allow_angle=True,
                                      out=io.StringIO(), err=io.StringIO())
        self.assertTrue(outcome.ok)

    def test_an_invalid_regex_is_refused_before_running(self):
        ws = self.workspace(self.special.root)
        shell = Shell()
        with self.assertRaises(WfError) as context:
            scf_check.run_check(ws.root, PLAN, "step-1", criterion="AC2", runner=shell, out=io.StringIO(), err=io.StringIO())
        self.assertIn("invalid match.regex", str(context.exception))
        self.assertEqual(shell.calls, [])

    def test_the_preflight_applies(self):
        shell = Shell()
        with self.assertRaises(WfError):
            scf_check.run_check(self.ws.root, TASK + "/plan.r1.json", "step-1", runner=shell, out=io.StringIO(), err=io.StringIO())
        with self.assertRaises(WfError) as context:
            scf_check.run_check(self.ws.root, PLAN, "step-2", runner=shell, out=io.StringIO(), err=io.StringIO())
        self.assertIn("depends on 'step-1'", str(context.exception))
        self.ws.report("step-1", "PASS")
        with self.assertRaises(WfError):
            scf_check.run_check(self.ws.root, PLAN, "step-1", runner=shell, out=io.StringIO(), err=io.StringIO())
        self.assertEqual(shell.calls, [])
        self.assertFalse((self.ws.task() / "evidence").exists())

    def test_the_real_shell_runs_the_command_and_captures_the_output(self):
        outcome = scf_check.run_check(self.ws.root, PLAN, "step-1", out=io.StringIO(), err=io.StringIO())
        self.assertTrue(outcome.ok)
        self.assertEqual([item["exit_code"] for item in outcome.evidence], [0, 0])
        self.assertIn("3 passed", outcome.evidence[1]["output_tail"])
        self.assertEqual(outcome.evidence[1]["match_result"], True)

    def test_the_real_shell_stops_a_command_that_runs_too_long(self):
        result = scf_check.run_shell(py("import time; time.sleep(60)"), self.ws.root, 1.5)
        self.assertEqual((result.exit_code, result.timed_out), (None, True))
        result = scf_check.run_shell(py("print('hello'); raise SystemExit(3)"), self.ws.root, 30)
        self.assertEqual((result.exit_code, result.timed_out), (3, False))
        self.assertIn(b"hello", result.output)

    def test_cli_check_exit_codes(self):
        code, out, err = self.ws.cli("check", PLAN, "step-1")
        self.assertEqual(code, 0, err)
        self.assertIn("$ " + CRITERIA[0]["verification"]["instruction"], out)
        self.assertIn("match_result=true", out)
        self.assertEqual(self.ws.cli("check", PLAN, "step-1", "--criterion", "AC2")[0], 0)
        self.assertEqual(self.ws.cli("check", PLAN, "step-1", "--criterion", "AC9")[0], 2)
        self.assertEqual(self.ws.cli("check", PLAN, "step-2")[0], 2)  # dependency not done
        ws = self.workspace(self.special.root)
        code, out, _ = ws.cli("check", PLAN, "step-1", "--criterion", "AC5")
        self.assertEqual(code, 1)
        self.assertIn("exit_code=3; match_result=false", out)
        code, out, _ = ws.cli("check", PLAN, "step-1", "--criterion", "AC6", "--timeout", "1.5")
        self.assertEqual(code, 1)
        self.assertIn("TIMEOUT", out)
        self.assertEqual(ws.cli("check", PLAN, "step-1")[0], 2)  # AC1 still carries an <angle-bracket word>


# --------------------------------------------------------------------------- run-suite

JUNIT = """<?xml version="1.0" encoding="utf-8"?>
<testsuites>
  <testsuite name="outer">
    <testsuite name="inner">
      <testcase classname="pkg.Orders" name="test_total"/>
      <testcase classname="pkg.Orders" name="test_discount"><failure message="boom"/></testcase>
      <testcase classname="pkg.Orders" name="test_error"><error message="crash"/></testcase>
      <testcase classname="pkg.Orders" name="test_later"><skipped/></testcase>
    </testsuite>
    <testcase name="standalone"/>
  </testsuite>
</testsuites>
"""

TRX = """<?xml version="1.0" encoding="utf-8"?>
<TestRun xmlns="http://microsoft.com/schemas/VisualStudio/TeamTest/2010">
  <Results>
    <UnitTestResult testId="id-1" testName="Total" outcome="Passed"/>
    <UnitTestResult testId="id-2" testName="Discount" outcome="Failed"/>
    <UnitTestResult testId="id-3" testName="Later" outcome="NotExecuted"/>
    <UnitTestResult testId="id-4" testName="Rows" outcome="Failed">
      <InnerResults>
        <UnitTestResult testId="id-4" testName="Rows (1)" outcome="Passed"/>
        <UnitTestResult testId="id-4" testName="Rows (2)" outcome="Failed"/>
      </InnerResults>
    </UnitTestResult>
    <UnitTestResult testId="id-9" testName="Orphan" outcome="Passed"/>
  </Results>
  <TestDefinitions>
    <UnitTest name="Total" id="id-1"><TestMethod className="Shop.Orders, Shop.Tests" name="Total"/></UnitTest>
    <UnitTest name="Discount" id="id-2"><TestMethod className="Shop.Orders, Shop.Tests" name="Discount"/></UnitTest>
    <UnitTest name="Later" id="id-3"><TestMethod className="Shop.Orders, Shop.Tests" name="Later"/></UnitTest>
    <UnitTest name="Rows" id="id-4"><TestMethod className="Shop.Rows, Shop.Tests" name="Rows"/></UnitTest>
  </TestDefinitions>
</TestRun>
"""


class SuiteParsing(unittest.TestCase):
    def parse(self, parser, text):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "results.xml"
            path.write_text(text, encoding="utf-8")
            return parser(path)

    def test_junit_ids_and_statuses(self):
        self.assertEqual(self.parse(scf_suite.parse_junit, JUNIT), [
            ("pkg.Orders::test_total", "PASS"), ("pkg.Orders::test_discount", "FAIL"), ("pkg.Orders::test_error", "FAIL"),
            ("pkg.Orders::test_later", "SKIP"), ("standalone", "PASS")])
        single = '<testsuite name="s"><testcase classname="a.B" name="t"/></testsuite>'
        self.assertEqual(self.parse(scf_suite.parse_junit, single), [("a.B::t", "PASS")])
        namespaced = '<testsuites xmlns="urn:x"><testsuite><testcase classname="a" name="t"><failure/></testcase></testsuite></testsuites>'
        self.assertEqual(self.parse(scf_suite.parse_junit, namespaced), [("a::t", "FAIL")])
        self.assertEqual(self.parse(scf_suite.parse_junit, '<testsuite><testcase classname="OnlyClass"/></testsuite>'), [("OnlyClass", "PASS")])

    def test_trx_ids_join_results_and_definitions(self):
        self.assertEqual(self.parse(scf_suite.parse_trx, TRX), [
            ("Shop.Orders::Total", "PASS"), ("Shop.Orders::Discount", "FAIL"), ("Shop.Orders::Later", "SKIP"),
            ("Shop.Rows::Rows (1)", "PASS"), ("Shop.Rows::Rows (2)", "FAIL"), ("Orphan", "PASS")])

    def test_wrong_or_hostile_files_are_refused(self):
        with self.assertRaises(WfError) as context:
            self.parse(scf_suite.parse_junit, TRX)
        self.assertIn("not a JUnit XML file", str(context.exception))
        with self.assertRaises(WfError) as context:
            self.parse(scf_suite.parse_trx, JUNIT)
        self.assertIn("not a TRX file", str(context.exception))
        with self.assertRaises(WfError) as context:
            self.parse(scf_suite.parse_junit, "<testsuite><testcase name=")
        self.assertIn("not well-formed", str(context.exception))
        bomb = '<?xml version="1.0"?><!DOCTYPE x [<!ENTITY a "aaaa"><!ENTITY b "&a;&a;">]><testsuite>&b;</testsuite>'
        with self.assertRaises(WfError) as context:
            self.parse(scf_suite.parse_junit, bomb)
        self.assertIn("entity", str(context.exception))

    def test_duplicate_ids_are_listed_unless_deduped(self):
        tests = [("a", "PASS"), ("b", "FAIL"), ("a", "PASS"), ("a", "FAIL"), ("b", "PASS")]
        with self.assertRaises(WfError) as context:
            scf_suite.resolve_duplicates(tests, False)
        message = str(context.exception)
        self.assertIn("a (x3)", message)
        self.assertIn("b (x2)", message)
        self.assertIn("--dedupe", message)
        self.assertEqual(scf_suite.resolve_duplicates(tests, True), [
            ("a", "PASS"), ("b", "FAIL"), ("a#2", "PASS"), ("a#3", "FAIL"), ("b#2", "PASS")])
        self.assertEqual(scf_suite.resolve_duplicates([("a", "PASS"), ("a", "PASS"), ("a#2", "PASS")], True),
                         [("a", "PASS"), ("a#3", "PASS"), ("a#2", "PASS")])
        self.assertEqual(scf_suite.resolve_duplicates([("a", "PASS")], False), [("a", "PASS")])


class RunSuite(WorkspaceCase):
    def files(self, ws):
        ws.write("reports/junit.xml", JUNIT)
        ws.write("reports/results.trx", TRX)

    def build(self, ws, **options):
        defaults = {"suite_id": "unit", "command": "python -m unittest", "phase": "baseline", "out_path": TASK + "/change/runs/baseline.r1.json",
                    "junit": ["reports/junit.xml"]}
        defaults.update(options)
        return runner.build_suite_run(ws.root, **defaults)

    def test_the_run_file_has_the_format_the_certifier_reads(self):
        ws = self.workspace()
        self.files(ws)
        target, run = self.build(ws, reference="manual-ref-1")
        self.assertEqual(target, ws.task() / "change" / "runs" / "baseline.r1.json")
        self.assertEqual(load_json(target), run)
        self.assertEqual(sorted(run), ["command", "executed_at", "phase", "suite_id", "tests", "workspace_ref"])
        self.assertEqual((run["phase"], run["suite_id"], run["command"], run["workspace_ref"]), ("baseline", "unit", "python -m unittest", "manual-ref-1"))
        self.assertEqual(run["tests"][0], {"id": "pkg.Orders::test_total", "status": "PASS"})
        self.assertEqual([item["status"] for item in run["tests"]], ["PASS", "FAIL", "FAIL", "SKIP", "PASS"])
        parse_ts(run["executed_at"], require_offset=True)
        newest = (ws.root / "reports" / "junit.xml").stat().st_mtime
        self.assertLess(abs(parse_ts(run["executed_at"]).timestamp() - newest), 2)
        self.assertNotIn(b"\r", target.read_bytes())

    def test_trx_and_several_files(self):
        ws = self.workspace()
        self.files(ws)
        _, run = self.build(ws, junit=None, trx=["reports/results.trx"], out_path="out/trx.json", reference="r")
        self.assertEqual(len(run["tests"]), 6)
        ws.write("reports/more.xml", '<testsuite><testcase classname="x.Y" name="z"/></testsuite>')
        _, run = self.build(ws, junit=["reports/junit.xml", "reports/more.xml"], out_path="out/two.json", reference="r")
        self.assertEqual(run["tests"][-1], {"id": "x.Y::z", "status": "PASS"})

    def test_duplicates_fail_unless_deduplicated(self):
        ws = self.workspace()
        self.files(ws)
        with self.assertRaises(WfError) as context:
            self.build(ws, junit=["reports/junit.xml", "reports/junit.xml"], reference="r")
        self.assertIn("duplicate test ids", str(context.exception))
        self.assertFalse((ws.task() / "change" / "runs" / "baseline.r1.json").exists())
        _, run = self.build(ws, junit=["reports/junit.xml", "reports/junit.xml"], reference="r", dedupe=True)
        ids = [item["id"] for item in run["tests"]]
        self.assertEqual(len(ids), 10)
        self.assertEqual(len(set(ids)), 10)
        self.assertIn("pkg.Orders::test_total#2", ids)

    def test_the_output_is_inside_the_root_and_never_overwritten(self):
        ws = self.workspace()
        self.files(ws)
        self.build(ws, reference="r")
        before = (ws.task() / "change" / "runs" / "baseline.r1.json").read_bytes()
        with self.assertRaises(WfError) as context:
            self.build(ws, reference="r")
        self.assertIn("refusing to overwrite", str(context.exception))
        self.assertEqual((ws.task() / "change" / "runs" / "baseline.r1.json").read_bytes(), before)
        with self.assertRaises(WfError) as context:
            self.build(ws, reference="r", out_path=str(ws.root.parent / "outside.json"))
        self.assertIn("outside the project root", str(context.exception))
        self.assertFalse((ws.root.parent / "outside.json").exists())

    def test_inputs_are_checked(self):
        ws = self.workspace()
        self.files(ws)
        for options in (
            {"phase": "during"}, {"suite_id": " "}, {"command": ""}, {"suite_id": "<FILL: id>"}, {"junit": None},
            {"junit": ["reports/missing.xml"]}, {"trx": ["reports/results.trx"]},
        ):
            with self.assertRaises(WfError, msg=str(options)):
                self.build(ws, reference="r", **options)
        with self.assertRaises(WfError):
            self.build(ws, reference="r", junit=["reports/results.trx"])
        self.assertEqual(list(ws.task().glob("**/*.json")), [])

    def test_the_workspace_reference_of_a_project_without_git(self):
        ws = self.workspace()
        self.files(ws)
        runs = TASK + "/change/runs/"  # the workflow folder is not part of the file list
        _, first = self.build(ws, out_path=runs + "a.json")
        self.assertRegex(first["workspace_ref"], r"^tree:[0-9a-f]{64}$")
        ws.write("src/app.py", "changed content, same file list\n")
        _, same_list = self.build(ws, out_path=runs + "b.json")
        self.assertEqual(same_list["workspace_ref"], first["workspace_ref"])
        ws.write("src/another.py", "x\n")
        _, new_list = self.build(ws, out_path=runs + "c.json")
        self.assertNotEqual(new_list["workspace_ref"], first["workspace_ref"])

    @unittest.skipUnless(GIT, "git is not available")
    def test_the_workspace_reference_of_a_git_work_tree(self):
        ws = self.workspace()
        self.files(ws)
        git(ws.root, "init", "-q")
        git(ws.root, "add", "-A")
        git(ws.root, "commit", "-q", "-m", "initial")
        head = git(ws.root, "rev-parse", "HEAD").strip()
        ws.write("WORKFLOW_HANDOFFS/t/notes.json", "{}\n")  # workflow bookkeeping does not make the tree dirty
        _, clean = self.build(ws, out_path="WORKFLOW_HANDOFFS/t/runs/a.json")
        self.assertEqual(clean["workspace_ref"], "git:" + head)
        ws.write("src/app.py", "modified\n")
        _, dirty = self.build(ws, out_path="WORKFLOW_HANDOFFS/t/runs/b.json")
        self.assertEqual(dirty["workspace_ref"], "git:%s+dirty" % head)

    def test_cli_run_suite(self):
        ws = self.workspace()
        self.files(ws)
        out_file = TASK + "/change/runs/baseline.r1.json"
        args = ["run-suite", "--suite-id", "unit", "--command", "python -m unittest", "--phase", "baseline", "--out",
                out_file, "--junit", "reports/junit.xml", "--workspace-ref", "ref"]
        code, out, err = ws.cli(*args)
        self.assertEqual(code, 0, err)
        self.assertIn("Wrote %s: 5 test(s) (2 PASS, 2 FAIL, 1 SKIP); workspace_ref ref" % out_file, out)
        code, _, err = ws.cli(*args)
        self.assertEqual(code, 2)
        self.assertIn("refusing to overwrite", err)
        twice = ["run-suite", "--suite-id", "unit", "--command", "x", "--phase", "post", "--out", "out/dup.json", "--junit",
                 "reports/junit.xml", "reports/junit.xml", "--workspace-ref", "ref"]
        code, _, err = ws.cli(*twice)
        self.assertEqual(code, 2)
        self.assertIn("duplicate test ids", err)
        self.assertFalse((ws.root / "out" / "dup.json").exists())
        code, out, err = ws.cli(*twice, "--dedupe")
        self.assertEqual(code, 0, err)
        self.assertIn("10 test(s)", out)
        code, out, err = ws.cli("run-suite", "--suite-id", "unit", "--command", "x", "--phase", "post", "--out", "out/trx.json",
                                "--trx", "reports/results.trx", "--workspace-ref", "ref")
        self.assertEqual(code, 0, err)
        self.assertIn("6 test(s) (3 PASS, 2 FAIL, 1 SKIP)", out)
        ws.write("reports/empty.xml", "<testsuite/>")
        code, out, err = ws.cli("run-suite", "--suite-id", "unit", "--command", "x", "--phase", "post", "--out", "out/empty.json",
                                "--junit", "reports/empty.xml", "--workspace-ref", "ref")
        self.assertEqual(code, 0)
        self.assertIn("no test case was found", err)
        code, _, err = ws.cli("run-suite", "--suite-id", "unit", "--command", "x", "--phase", "post", "--out", "../outside.json",
                              "--junit", "reports/junit.xml", "--workspace-ref", "ref")
        self.assertEqual(code, 2)
        with self.assertRaises(SystemExit):  # --junit and --trx exclude each other
            with contextlib.redirect_stderr(io.StringIO()):
                ws.cli("run-suite", "--suite-id", "u", "--command", "x", "--phase", "post", "--out", "o.json", "--junit", "a", "--trx", "b")


def load_certifier_fixtures():
    folder = SKILL.parent / "change-assurance"
    script, tests = folder / "certify_change.py", folder / "test_certify_change.py"
    if not (script.is_file() and tests.is_file()):
        return None, None
    sys.path.insert(0, str(folder))
    try:
        spec = importlib.util.spec_from_file_location("certifier_fixtures_for_wf_runner", str(tests))
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
    finally:
        sys.path.remove(str(folder))
    return module.cc, module


CERTIFIER, FIXTURES = load_certifier_fixtures()


@unittest.skipUnless(CERTIFIER is not None, "the change-assurance certifier is not shipped")
class RunFilesAreAcceptedByTheCertifier(WorkspaceCase):
    def certify(self, post_failures=()):
        ws = self.workspace()
        for relative, document in FIXTURES.make_documents().items():
            ws.write(relative, document if isinstance(document, str) else json.dumps(document))
        base_path, post_path = FIXTURES.BASE + "/change/runs/baseline.r1.json", FIXTURES.BASE + "/change/runs/post.r1.json"
        for path in (ws.root / base_path, ws.root / post_path):
            path.unlink()

        def junit(names, failing=()):
            cases = "".join('<testcase classname="suite" name="%s">%s</testcase>' % (name, "<failure/>" if name in failing else "")
                            for name in names)
            return "<testsuite>%s</testsuite>" % cases

        ws.write("reports/before.xml", junit(["t1", "t2", "t3"]))
        ws.write("reports/after.xml", junit(["t1", "t2", "t3", "t4"], failing=post_failures))
        os.utime(str(ws.root / "reports" / "before.xml"), (1_700_000_000, 1_700_000_000))
        os.utime(str(ws.root / "reports" / "after.xml"), (1_700_000_600, 1_700_000_600))
        record = json.loads((ws.root / FIXTURES.RECORD).read_text(encoding="utf-8"))
        for phase, source, out in (("baseline", "reports/before.xml", base_path), ("post", "reports/after.xml", post_path)):
            runner.build_suite_run(ws.root, suite_id="unit", command="<test command>", phase=phase, out_path=out,
                                   junit=[source], reference="tree:fixture")
        record["regression"]["coverage_map"] = [{"path": "src/orders", "checks": ["suite::t1"]}]
        ws.write(FIXTURES.RECORD, json.dumps(record))
        return CERTIFIER.certify(ws.root / FIXTURES.RECORD, ws.root, ws.root / FIXTURES.BASE)

    def test_a_clean_change_is_certified_with_run_files_from_run_suite(self):
        certificate = self.certify()
        self.assertEqual(certificate["verdict"], "CERTIFIED", certificate["gates"])
        self.assertEqual(certificate["metrics"], {"baseline_checks": 3, "post_checks": 4})

    def test_a_regression_in_the_post_run_is_detected(self):
        certificate = self.certify(post_failures=("t2",))
        self.assertEqual(certificate["verdict"], "NOT_CERTIFIED")
        self.assertEqual(next(item for item in certificate["gates"] if item["id"] == "G6")["status"], "FAIL")


if __name__ == "__main__":
    unittest.main()
