"""Tests for the scaffolding commands ``new``, ``approve``, ``migrate`` and ``replan`` and for the four templates."""
from __future__ import annotations

import contextlib
import copy
import importlib.util
import io
import json
import os
import shutil
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

SKILL = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import validate_handoff as vh  # noqa: E402
import wf  # noqa: E402
from wflib import scaffold  # noqa: E402
from wflib.common import WfError, dump_json, load_json, parse_ts, sha256_file  # noqa: E402
from wflib.digest import plan_digest  # noqa: E402
from wflib.scf_common import STAGES, iter_placeholders, load_template  # noqa: E402

try:
    import jsonschema  # noqa: F401

    HAVE_JSONSCHEMA = True
except ImportError:  # pragma: no cover
    HAVE_JSONSCHEMA = False

SLUG = "export-report"
TASK = "WORKFLOW_HANDOFFS/" + SLUG
CHAIN = {
    "brief": ("Promptizer", "Prompter"),
    "prompt": ("Prompter", "Planner"),
    "plan": ("Planner", "Executor"),
    "report": ("Executor", "User"),
}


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
        "condition": "The guide describes the export.",
        "verification": {
            "kind": "observation", "instruction": "Read the guide.", "expected_result": "The export is documented.",
        },
    },
]


def filled(node, overrides=None, where="$"):
    """Copy of ``node`` with every ``<FILL...>`` string replaced by a valid value (path fields get ``src/app.py``)."""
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


class Workspace:
    """A throw-away project folder with a few source files."""

    def __init__(self, clone_of=None):
        self._tmp = tempfile.TemporaryDirectory(prefix="wf-scaffold-")
        self.root = Path(self._tmp.name).resolve()
        if clone_of is not None:
            shutil.copytree(str(clone_of), str(self.root), dirs_exist_ok=True)
        else:
            self.write("src/app.py", "def export():\n    return None\n")
            self.write("docs/guide.md", "# Guide\n")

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

    def draft_chain(self, slug=SLUG):
        """brief -> prompt -> plan with every placeholder replaced; returns the plan draft path (relative)."""
        base = "WORKFLOW_HANDOFFS/%s/" % slug

        def criteria(document):
            document["acceptance_criteria"] = copy.deepcopy(CRITERIA)

        self.new("brief", slug, objective="Add an export function", allow=["src", "docs"])
        self.fill(base + "brief.r1.json", edit=criteria)
        self.new("prompt", slug)
        self.fill(base + "prompt.r1.json")
        self.new("plan", slug)

        def steps(document):
            first = document["payload"]["steps"][0]
            first["acceptance_refs"] = ["AC1"]
            second = copy.deepcopy(first)
            second.update({
                "id": "step-2", "action": "Describe the export in the guide", "paths": ["docs/guide.md"],
                "depends_on": ["step-1"], "acceptance_refs": ["AC2"],
                "verification": copy.deepcopy(CRITERIA[1]["verification"]),
            })
            document["payload"]["steps"].append(second)

        self.fill(base + "plan.r1.json", edit=steps)
        return base + "plan.r1.json"

    def approve(self, rel, approver="Ada Lovelace", **options):
        confirm = options.pop("confirm", plan_digest(self.load(rel))[:8])
        return scaffold.approve_plan(
            self.root, rel, approver=approver, confirm=confirm, out=io.StringIO(), err=io.StringIO(), **options
        )

    def validate(self, rel, **flags):
        return vh.validate_path(self.root / rel, self.root, **flags)


def legacy_chain(ws, slug="legacy-task"):
    """A schema 1.0 brief -> prompt -> plan built from the shipped legacy example; returns the three relative paths."""
    base = load_json(SKILL / "handoff.example.json")
    source = base["artifacts"][0]["path"]
    ws.write(source, "# Authoritative procedure\n")
    folder = ws.task(slug)
    folder.mkdir(parents=True, exist_ok=True)
    rel = "WORKFLOW_HANDOFFS/%s/" % slug
    brief = copy.deepcopy(base)
    brief.update({"task_id": slug, "handoff_id": slug + ".brief.r1"})
    dump_json(folder / "brief.r1.json", brief)

    def link(previous, name):
        return {
            "path": rel + name, "handoff_id": previous["handoff_id"], "revision": 1,
            "sha256": sha256_file(folder / name),
        }

    prompt = copy.deepcopy(brief)
    prompt.update({
        "handoff_id": slug + ".prompt.r1", "stage": "prompt", "producer": "Prompter", "consumer": "Planner",
        "predecessor": link(brief, "brief.r1.json"),
        "payload": {"implementation_prompt": "Clarify the procedure.", "done_when": "AC1 holds."},
    })
    dump_json(folder / "prompt.r1.json", prompt)
    plan = copy.deepcopy(brief)
    plan.update({
        "handoff_id": slug + ".plan.r1", "stage": "plan", "producer": "Planner", "consumer": "Executor",
        "predecessor": link(prompt, "prompt.r1.json"),
        "payload": {"summary": "One documentation step.", "decision_record": None, "steps": [{
            "id": "step-1", "action": "Edit the procedure", "paths": [source], "depends_on": [],
            "acceptance_refs": ["AC1"],
            "verification": {"kind": "observation", "instruction": "Read it.", "expected_result": "Clear."},
        }]},
    })
    dump_json(folder / "plan.r1.json", plan)
    return [rel + "brief.r1.json", rel + "prompt.r1.json", rel + "plan.r1.json"]


class WorkspaceCase(unittest.TestCase):
    def workspace(self, clone_of=None):
        ws = Workspace(clone_of)
        self.addCleanup(ws.cleanup)
        return ws


# --------------------------------------------------------------------------- templates

@unittest.skipUnless(HAVE_JSONSCHEMA, "jsonschema is not installed")
class Templates(unittest.TestCase):
    def errors(self, document):
        return vh.validate_handoff(document, vh.schema_for(document))

    def test_each_template_is_a_schema_2_envelope_of_the_fixed_chain(self):
        for stage in STAGES:
            template = load_template(stage)
            self.assertEqual((template["schema_version"], template["stage"]), ("2.0", stage))
            self.assertEqual((template["producer"], template["consumer"]), CHAIN[stage])
            self.assertEqual(template["approval"], {"status": "pending", "evidence": None})
            self.assertEqual(template["acceptance_criteria"][0]["verification"]["kind"], "command")
        self.assertEqual(load_template("brief")["intent"]["task_class"], "small_change")
        self.assertEqual(load_template("plan")["payload"]["risk"]["level"], "MEDIUM")
        self.assertIsNone(load_template("brief")["predecessor"])

    def test_placeholders_left_in_place_fail_with_unresolved_placeholder(self):
        for stage in STAGES:
            template = load_template(stage)
            found = [error for error in self.errors(template) if "unresolved placeholder" in error]
            self.assertEqual(len(found), len(list(iter_placeholders(template))), stage)
            self.assertTrue(found, stage)

    def test_templates_with_placeholders_replaced_by_valid_values_validate(self):
        for stage in STAGES:
            document = filled(load_template(stage))
            self.assertEqual(self.errors(document), [], stage)

    def test_a_single_leftover_placeholder_is_enough_to_fail(self):
        for stage in STAGES:
            document = filled(load_template(stage))
            document["next_action"] = "<FILL: what happens next>"
            errors = self.errors(document)
            self.assertEqual(len(errors), 1, (stage, errors))
            self.assertIn("unresolved placeholder", errors[0])

    def test_path_placeholders_survive_the_path_pattern(self):
        # `<FILL-name>` has no colon: the schema's path pattern accepts it, so only the placeholder rule fires
        document = load_template("brief")
        self.assertEqual(document["scope"]["allowed_paths"], ["<FILL-allowed-path>"])
        paths = [error for error in self.errors(document) if error.startswith(("scope.allowed_paths", "artifacts[0].path"))]
        self.assertEqual(len(paths), 2)
        self.assertTrue(all("unresolved placeholder" in error for error in paths), paths)


# --------------------------------------------------------------------------- new

@unittest.skipUnless(HAVE_JSONSCHEMA, "jsonschema is not installed")
class NewArtifacts(WorkspaceCase):
    def test_chain_from_brief_to_report_validates_at_every_stage(self):
        ws = self.workspace()
        brief = ws.new("brief", objective="Add an export function", task_class="substantial", allow=["src", "docs/"])
        self.assertEqual(brief, ws.task() / "brief.r1.json")
        document = load_json(brief)
        self.assertEqual(document["schema_version"], "2.0")
        self.assertEqual(document["handoff_id"], SLUG + ".brief.r1")
        self.assertEqual(document["intent"], {"objective": "Add an export function", "task_class": "substantial"})
        self.assertEqual(document["scope"]["allowed_paths"], ["src", "docs"])
        self.assertIsNone(document["predecessor"])
        self.assertEqual(document["approval"], {"status": "pending", "evidence": None})
        self.assertNotIn(b"\r", brief.read_bytes())
        parse_ts(document["created_at"], require_offset=True)
        self.assertTrue(any("unresolved placeholder" in e for e in ws.validate(brief.relative_to(ws.root).as_posix()).errors))
        with self.assertRaises(WfError) as context:  # the next stage waits for a finished brief
            ws.new("prompt")
        self.assertIn("does not validate yet", str(context.exception))
        ws.fill(TASK + "/brief.r1.json", edit=lambda d: d.update(acceptance_criteria=copy.deepcopy(CRITERIA)))
        self.assertEqual(ws.validate(TASK + "/brief.r1.json", check_files=True).errors, [])
        ws.new("prompt")
        ws.fill(TASK + "/prompt.r1.json")
        self.assertEqual(ws.validate(TASK + "/prompt.r1.json", check_files=True).errors, [])
        ws.new("plan")

        def steps(plan):
            plan["payload"]["steps"][0]["acceptance_refs"] = ["AC1"]
            second = copy.deepcopy(plan["payload"]["steps"][0])
            second.update({"id": "step-2", "paths": ["docs/guide.md"], "depends_on": ["step-1"], "acceptance_refs": ["AC2"],
                           "verification": copy.deepcopy(CRITERIA[1]["verification"])})
            plan["payload"]["steps"].append(second)

        ws.fill(TASK + "/plan.r1.json", edit=steps)
        self.assertEqual(ws.validate(TASK + "/plan.r1.json", check_files=True).errors, [])
        approved = ws.approve(TASK + "/plan.r1.json")
        self.assertEqual(approved.name, "plan.r1.approved.json")
        report = ws.new("report", plan=TASK + "/plan.r1.approved.json", step="step-1", cycles=1)
        self.assertEqual(report.name, "report.step-1.r1.json")
        skeleton = load_json(report)
        self.assertTrue(any("unresolved placeholder" in e for e in ws.validate(TASK + "/report.step-1.r1.json").errors))
        self.assertEqual(skeleton["handoff_id"], SLUG + ".report.step-1.r1")
        self.assertEqual((skeleton["producer"], skeleton["consumer"]), ("Executor", "User"))
        payload = skeleton["payload"]
        self.assertEqual((payload["status"], payload["correction_cycles"], payload["next_step"]), ("BLOCKED", 1, None))
        self.assertEqual([row["criterion_ref"] for row in payload["results"]], ["AC1"])
        self.assertTrue(all(row["status"] == "BLOCKED" and row["evidence"].startswith("<FILL") for row in payload["results"]))
        self.assertEqual(skeleton["scope"], load_json(approved)["scope"])
        self.assertEqual(skeleton["acceptance_criteria"], load_json(approved)["acceptance_criteria"])
        ws.fill(TASK + "/report.step-1.r1.json")
        self.assertEqual(ws.validate(TASK + "/report.step-1.r1.json", check_files=True).errors, [])

    def test_predecessor_links_carry_the_real_sha256_of_the_file_bytes(self):
        ws = self.workspace()
        plan = ws.draft_chain()
        ws.approve(plan)
        report = ws.new("report", plan=TASK + "/plan.r1.approved.json", step="step-1")
        chain = [("prompt", "brief.r1.json"), ("plan", "prompt.r1.json"), ("report", "plan.r1.approved.json")]
        for stage, previous in chain:
            name = "report.step-1.r1.json" if stage == "report" else stage + ".r1.json"
            document = ws.load("%s/%s" % (TASK, name))
            link = document["predecessor"]
            before = ws.load("%s/%s" % (TASK, previous))
            self.assertEqual(link["path"], "%s/%s" % (TASK, previous))
            self.assertEqual(link["sha256"], sha256_file(ws.root / link["path"]))
            self.assertEqual((link["handoff_id"], link["revision"]), (before["handoff_id"], before["revision"]))
            self.assertEqual(before["consumer"], document["producer"])
        document = load_json(report)
        self.assertEqual(document["artifacts"][0]["sha256"], sha256_file(ws.task() / "plan.r1.approved.json"))
        self.assertEqual(document["payload"]["plan_ref"], document["artifacts"][0]["id"])
        # the digest is real: changing the brief afterwards is detected by the validator
        brief = ws.task() / "brief.r1.json"
        brief.write_text(brief.read_text(encoding="utf-8").replace("Add an export function", "Add a different function"), encoding="utf-8")
        errors = ws.validate(TASK + "/prompt.r1.json", check_files=True).errors
        self.assertIn("Predecessor digest mismatch", errors)

    def test_prompt_and_plan_copy_their_content_from_the_previous_stage(self):
        ws = self.workspace()
        ws.draft_chain()
        brief, prompt, plan = (ws.load("%s/%s.r1.json" % (TASK, name)) for name in ("brief", "prompt", "plan"))
        for key in ("intent", "scope", "context", "artifacts", "acceptance_criteria"):
            self.assertEqual(brief[key], prompt[key], key)
            self.assertEqual(prompt[key], plan[key], key)
        self.assertEqual(plan["payload"]["risk"]["level"], "MEDIUM")
        self.assertIsNone(plan["payload"]["decision_record"])

    def test_plan_skeleton_has_one_step_with_the_first_criterion_check(self):
        ws = self.workspace()
        ws.new("brief", objective="Add an export function", allow=["src"])
        ws.fill(TASK + "/brief.r1.json", edit=lambda d: d.update(acceptance_criteria=copy.deepcopy(CRITERIA)))
        ws.new("prompt")
        ws.fill(TASK + "/prompt.r1.json")
        plan = load_json(ws.new("plan"))
        steps = plan["payload"]["steps"]
        self.assertEqual([step["id"] for step in steps], ["step-1"])
        self.assertEqual(steps[0]["acceptance_refs"], ["AC1", "AC2"])
        self.assertEqual(steps[0]["verification"], CRITERIA[0]["verification"])
        self.assertEqual(steps[0]["depends_on"], [])
        self.assertTrue(steps[0]["paths"][0].startswith("<FILL"))
        self.assertTrue(plan["payload"]["risk"]["triggers"][0].startswith("<FILL"))

    def test_revision_numbering_and_no_overwrite(self):
        ws = self.workspace()
        names = [ws.new("brief").name for _ in range(3)]
        self.assertEqual(names, ["brief.r1.json", "brief.r2.json", "brief.r3.json"])
        self.assertEqual(ws.new("brief", revision=7).name, "brief.r7.json")
        self.assertEqual(ws.new("brief").name, "brief.r8.json")
        before = (ws.task() / "brief.r2.json").read_bytes()
        with self.assertRaises(WfError) as context:
            ws.new("brief", revision=2)
        self.assertIn("refusing to overwrite", str(context.exception))
        self.assertEqual((ws.task() / "brief.r2.json").read_bytes(), before)
        with self.assertRaises(WfError):
            ws.new("brief", revision=0)

    def test_the_next_prompt_follows_the_latest_brief(self):
        ws = self.workspace()
        ws.new("brief")
        ws.new("brief")
        ws.fill(TASK + "/brief.r2.json")
        document = load_json(ws.new("prompt"))
        self.assertEqual(document["predecessor"]["path"], TASK + "/brief.r2.json")
        self.assertEqual(document["predecessor"]["revision"], 2)

    def test_an_approved_plan_revision_is_never_overwritten(self):
        ws = self.workspace()
        ws.approve(ws.draft_chain())
        self.assertEqual((ws.task() / "plan.r1.approved.json").is_file(), True)
        (ws.task() / "plan.r1.json").unlink()
        with self.assertRaises(WfError):
            ws.new("plan", revision=1)
        self.assertEqual(ws.new("plan").name, "plan.r2.json")

    def test_reports_are_numbered_per_step(self):
        ws = self.workspace()
        ws.approve(ws.draft_chain())
        plan = TASK + "/plan.r1.approved.json"
        names = [ws.new("report", plan=plan, step=step).name for step in ("step-1", "step-1", "step-2")]
        self.assertEqual(names, ["report.step-1.r1.json", "report.step-1.r2.json", "report.step-2.r1.json"])
        with self.assertRaises(WfError):
            ws.new("report", plan=plan, step="step-1", revision=2)

    def test_stage_options_and_inputs_are_checked(self):
        ws = self.workspace()
        with self.assertRaises(WfError):
            ws.new("prompt")  # no brief yet
        with self.assertRaises(WfError):
            ws.new("plan")
        with self.assertRaises(WfError):
            ws.new("brief", slug="../escape")
        with self.assertRaises(WfError):
            ws.new("brief", slug="bad slug")
        with self.assertRaises(WfError):
            ws.new("brief", task_class="huge")
        with self.assertRaises(WfError):
            ws.new("brief", objective="  ")
        ws.new("brief")
        ws.fill(TASK + "/brief.r1.json")
        with self.assertRaises(WfError):
            ws.new("prompt", objective="not allowed here")
        with self.assertRaises(WfError):
            ws.new("plan", cycles=1)
        for stage in ("report",):
            with self.assertRaises(WfError):
                ws.new(stage)  # --plan and --step are required

    def test_report_needs_an_approved_plan_of_the_same_task_and_a_real_step(self):
        ws = self.workspace()
        plan = ws.draft_chain()
        with self.assertRaises(WfError) as context:
            ws.new("report", plan=plan, step="step-1")
        self.assertIn("not executable", str(context.exception))
        ws.approve(plan)
        approved = TASK + "/plan.r1.approved.json"
        with self.assertRaises(WfError):
            ws.new("report", plan=approved, step="step-9")
        with self.assertRaises(WfError):
            ws.new("report", "other-task", plan=approved, step="step-1")
        with self.assertRaises(WfError):
            ws.new("report", plan=approved, step="step-1", cycles=6)
        self.assertEqual(sorted(path.name for path in ws.task().glob("report.*")), [])

    def test_allowed_paths_are_workspace_relative_and_never_globs(self):
        ws = self.workspace()
        inside = str(ws.root / "src" / "app.py")
        document = load_json(ws.new("brief", allow=[inside, "src\\util.py", "./docs/", "src/util.py"]))
        self.assertEqual(document["scope"]["allowed_paths"], ["src/app.py", "src/util.py", "docs"])
        for bad in ("../outside", "src/*.py", "/etc", "C:\\elsewhere", ".", "a:b", str(ws.root.parent / "outside")):
            with self.assertRaises(WfError, msg=bad):
                ws.new("brief", revision=None, allow=[bad])
        self.assertEqual(len(list(ws.task().glob("brief.*"))), 1)

    def test_a_brief_of_another_task_is_refused_as_predecessor(self):
        ws = self.workspace()
        ws.new("brief")
        ws.fill(TASK + "/brief.r1.json", edit=lambda d: d.update(task_id="someone-else"))
        with self.assertRaises(WfError) as context:
            ws.new("prompt")
        self.assertIn("belongs to task", str(context.exception))

    def test_missing_validator_still_refuses_an_unfinished_predecessor(self):
        ws = self.workspace()
        ws.new("brief")
        with mock.patch.object(vh, "Draft202012Validator", None):
            with self.assertRaises(WfError) as context:
                ws.new("prompt")
        self.assertIn("unresolved placeholder", str(context.exception))
        ws.fill(TASK + "/brief.r1.json")
        err = io.StringIO()
        with mock.patch.object(vh, "Draft202012Validator", None):
            scaffold.new_artifact(ws.root, "prompt", SLUG, err=err)
        self.assertIn("jsonschema", err.getvalue())

    def test_non_ascii_text_survives_the_round_trip_as_utf_8(self):
        ws = self.workspace()
        objective = "Exportaci\u00f3n de informes \u2013 a\u00f1adir \u65e5\u672c\u8a9e (\u00fc, \u00e9)"
        path = ws.new("brief", objective=objective, allow=["src"])
        self.assertIn(objective.encode("utf-8"), path.read_bytes())  # stored as UTF-8, not as \u escapes
        self.assertEqual(load_json(path)["intent"]["objective"], objective)
        ws.fill(TASK + "/brief.r1.json")
        self.assertEqual(ws.validate(TASK + "/brief.r1.json", check_files=True).errors, [])
        prompt = load_json(ws.new("prompt"))
        self.assertEqual(prompt["intent"]["objective"], objective)

    def test_cli_new_reports_the_file_and_the_placeholders(self):
        ws = self.workspace()
        code, out, err = ws.cli("new", "brief", SLUG, "--objective", "Add an export function", "--allow", "src", "docs")
        self.assertEqual(code, 0, err)
        self.assertIn("Created %s/brief.r1.json" % TASK, out)
        self.assertIn("placeholder", out)
        self.assertIn("validate", out)
        code, out, err = ws.cli("new", "prompt", SLUG)
        self.assertEqual(code, 2)
        self.assertIn("BLOCKED", err)
        ws.fill(TASK + "/brief.r1.json")
        self.assertEqual(ws.cli("new", "prompt", SLUG)[0], 0)
        self.assertEqual(ws.cli("new", "brief", SLUG, "--revision", "1")[0], 2)
        self.assertEqual(ws.cli("new", "brief", "../x")[0], 2)
        self.assertEqual(ws.cli("new", "brief", SLUG, "--task-class", "question")[0], 0)


# --------------------------------------------------------------------------- approve

@unittest.skipUnless(HAVE_JSONSCHEMA, "jsonschema is not installed")
class Approve(WorkspaceCase):
    @classmethod
    def setUpClass(cls):
        cls._base = Workspace()
        cls.addClassCleanup(cls._base.cleanup)
        cls.plan = cls._base.draft_chain()

    def setUp(self):
        self.ws = self.workspace(self._base.root)
        self.draft = self.plan

    def approve_error(self, **options):
        with self.assertRaises(WfError) as context:
            scaffold.approve_plan(
                self.ws.root, self.draft, approver="Ada", out=io.StringIO(), err=io.StringIO(), **options
            )
        self.assertEqual((self.ws.task() / "plan.r1.approved.json").exists(), False)
        return str(context.exception)

    def test_a_wrong_confirmation_is_rejected_and_nothing_is_written(self):
        self.assertIn("does not match", self.approve_error(confirm="00000000"))
        self.assertIn("does not match", self.approve_error(confirm="not-a-digest"))
        self.assertIn("does not match", self.approve_error(confirm=plan_digest(self.ws.load(self.draft))))  # 64 chars, not 8

    def test_without_a_terminal_and_without_confirm_nothing_is_approved(self):
        message = self.approve_error(interactive=False)
        self.assertIn("needs a human", message)
        self.assertIn(plan_digest(self.ws.load(self.draft))[:8], message)
        with mock.patch.object(sys, "stdin", io.StringIO("")):  # not a TTY
            self.assertIn("needs a human", self.approve_error())

    def test_interactive_confirmation_needs_the_typed_digest(self):
        token = plan_digest(self.ws.load(self.draft))[:8]
        with mock.patch("builtins.input", return_value="APPROVE 12345678") as typed:
            self.assertIn("did not match", self.approve_error(interactive=True))
        self.assertEqual(typed.call_args[0][0], "Type APPROVE %s to approve revision 1: " % token)
        with mock.patch("builtins.input", side_effect=EOFError):
            self.assertIn("did not match", self.approve_error(interactive=True))
        with mock.patch("builtins.input", return_value="approve %s" % token):
            target = scaffold.approve_plan(
                self.ws.root, self.draft, approver="Ada", interactive=True, out=io.StringIO(), err=io.StringIO()
            )
        self.assertTrue(target.is_file())
        self.assertIn("typed APPROVE", self.ws.load(TASK + "/plan.r1.approved.json")["approval"]["evidence"]["statement"])

    def test_snapshot_validates_for_execution_and_is_bound_to_the_content(self):
        draft_bytes = (self.ws.root / self.draft).read_bytes()
        target = self.ws.approve(self.draft, approver="Ada Lovelace", statement="Reviewed all steps.", source_ref="ticket-42")
        self.assertEqual(target, self.ws.task() / "plan.r1.approved.json")
        result = self.ws.validate(TASK + "/plan.r1.approved.json", check_files=True, require_approved_plan=True)
        self.assertEqual((result.errors, result.warnings), ([], []))
        draft, snapshot = self.ws.load(self.draft), load_json(target)
        self.assertEqual((self.ws.root / self.draft).read_bytes(), draft_bytes)  # the reviewed draft is never touched
        self.assertEqual(snapshot["handoff_id"], SLUG + ".plan.r1.approved")
        self.assertEqual(snapshot["approval"]["status"], "approved")
        evidence = snapshot["approval"]["evidence"]
        self.assertEqual(evidence["approved_sha256"], plan_digest(draft))
        self.assertEqual((evidence["approved_by"], evidence["approved_revision"]), ("Ada Lovelace", 1))
        self.assertEqual((evidence["statement"], evidence["source_ref"]), ("Reviewed all steps.", "ticket-42"))
        parse_ts(evidence["approved_at"], require_offset=True)
        self.assertEqual(plan_digest(snapshot), plan_digest(draft))
        self.assertEqual({k: v for k, v in snapshot.items() if k not in ("handoff_id", "created_at", "approval")},
                         {k: v for k, v in draft.items() if k not in ("handoff_id", "created_at", "approval")})

    def test_default_statement_and_source_are_filled_in(self):
        target = self.ws.approve(self.draft)
        evidence = load_json(target)["approval"]["evidence"]
        self.assertIn("revision 1", evidence["statement"])
        self.assertIn(evidence["approved_sha256"][:12], evidence["statement"])
        self.assertEqual(evidence["source_ref"], "wf approve " + self.draft)

    def test_editing_a_step_after_approval_fails_validation(self):
        target = self.ws.approve(self.draft)
        snapshot = load_json(target)
        snapshot["payload"]["steps"][0]["action"] = "Silently changed action"
        dump_json(target, snapshot)
        errors = self.ws.validate(TASK + "/plan.r1.approved.json", check_files=True, require_approved_plan=True).errors
        self.assertTrue(any("approved_sha256 mismatch" in error for error in errors), errors)
        code, out, _ = self.ws.cli("validate", str(target), "--require-approved-plan")
        self.assertEqual(code, 1)
        self.assertIn("FAIL", out)

    def test_editing_the_reviewed_draft_after_approval_fails_the_sibling_check(self):
        self.ws.approve(self.draft)
        draft = self.ws.load(self.draft)
        draft["payload"]["steps"][1]["action"] = "Another action nobody reviewed"
        dump_json(self.ws.root / self.draft, draft)
        errors = self.ws.validate(TASK + "/plan.r1.approved.json", check_files=True).errors
        self.assertTrue(any("differs from the reviewed draft" in error for error in errors), errors)

    def test_an_existing_snapshot_is_never_overwritten(self):
        self.ws.approve(self.draft)
        before = (self.ws.task() / "plan.r1.approved.json").read_bytes()
        with self.assertRaises(WfError) as context:
            self.ws.approve(self.draft)
        self.assertIn("refusing to overwrite", str(context.exception))
        self.assertEqual((self.ws.task() / "plan.r1.approved.json").read_bytes(), before)

    def test_only_complete_pending_plan_drafts_can_be_approved(self):
        def edit(mutate):
            document = self.ws.load(self.draft)
            mutate(document)
            dump_json(self.ws.root / self.draft, document)

        edit(lambda d: d["payload"].update(summary="<FILL: summary>"))
        self.assertIn("does not validate", self.approve_error(confirm="00000000"))
        edit(lambda d: d["payload"].update(summary="Filled summary"))
        edit(lambda d: d["context"].update(blocking_unknowns=["Which format?"]))
        self.assertIn("blocking unknowns", self.approve_error(confirm="00000000"))
        edit(lambda d: d["context"].update(blocking_unknowns=[]))
        edit(lambda d: d["approval"].update(status="rejected"))
        self.assertIn("rejected", self.approve_error(confirm="00000000"))
        with self.assertRaises(WfError):
            scaffold.approve_plan(self.ws.root, TASK + "/brief.r1.json", approver="Ada", confirm="00000000",
                                  out=io.StringIO(), err=io.StringIO())
        with self.assertRaises(WfError):
            scaffold.approve_plan(self.ws.root, TASK + "/missing.json", approver="Ada", confirm="00000000",
                                  out=io.StringIO(), err=io.StringIO())
        with self.assertRaises(WfError):
            scaffold.approve_plan(self.ws.root, self.draft, approver=" ", confirm="00000000",
                                  out=io.StringIO(), err=io.StringIO())

    def test_an_approved_snapshot_cannot_be_approved_again(self):
        target = self.ws.approve(self.draft)
        with self.assertRaises(WfError) as context:
            scaffold.approve_plan(self.ws.root, target, approver="Ada", confirm="00000000", out=io.StringIO(), err=io.StringIO())
        self.assertIn("not a plan draft", str(context.exception))

    def test_the_review_shows_what_is_being_approved(self):
        out = io.StringIO()
        scaffold.approve_plan(self.ws.root, self.draft, approver="Ada", confirm=plan_digest(self.ws.load(self.draft))[:8],
                              out=out, err=io.StringIO())
        text = out.getvalue()
        for expected in ("Add an export function", SLUG, "revision 1", "MEDIUM", "one step per Executor invocation", "[step-1]",
                         "[step-2]", "src/app.py", "docs/guide.md", "depends on:  step-1", "Criteria:    2", "Digest:",
                         plan_digest(self.ws.load(self.draft))[:12], "exit_code", "APPROVED"):
            self.assertIn(expected, text)

    def test_high_risk_triggers_are_acknowledged_in_the_statement(self):
        document = self.ws.load(self.draft)
        document["payload"]["risk"] = {"level": "HIGH", "triggers": ["Touches the data model"]}
        dump_json(self.ws.root / self.draft, document)
        evidence = load_json(self.ws.approve(self.draft))["approval"]["evidence"]
        self.assertIn("HIGH-risk triggers acknowledged: Touches the data model", evidence["statement"])

    def test_batch_execution_is_shown_in_the_review(self):
        document = self.ws.load(self.draft)
        document["payload"]["risk"] = {"level": "LOW", "triggers": ["Documentation only"]}
        document["payload"]["execution"] = {"mode": "batch", "steps": ["step-1", "step-2"]}
        dump_json(self.ws.root / self.draft, document)
        out = io.StringIO()
        scaffold.approve_plan(self.ws.root, self.draft, approver="Ada", confirm=plan_digest(document)[:8], out=out, err=io.StringIO())
        self.assertIn("batch of 2 steps (step-1, step-2)", out.getvalue())

    def test_the_approver_defaults_to_the_environment_then_git_then_the_os_user(self):
        with mock.patch.dict(os.environ, {"WF_APPROVER": "  Grace Hopper "}):
            self.assertEqual(scaffold.default_approver(self.ws.root), "Grace Hopper")
        with mock.patch.dict(os.environ, {"WF_APPROVER": ""}):
            with mock.patch.object(scaffold, "run_git", return_value=(0, "Git User\n")):
                self.assertEqual(scaffold.default_approver(self.ws.root), "Git User")
            with mock.patch.object(scaffold, "run_git", return_value=None):
                with mock.patch.object(scaffold.getpass, "getuser", return_value="osuser"):
                    self.assertEqual(scaffold.default_approver(self.ws.root), "osuser")
                with mock.patch.object(scaffold.getpass, "getuser", side_effect=OSError):
                    self.assertEqual(scaffold.default_approver(self.ws.root), "unknown")

    def test_cli_approve_exit_codes(self):
        code, out, err = self.ws.cli("approve", self.draft, "--confirm", "00000000", "--approver", "Ada")
        self.assertEqual(code, 2)
        self.assertIn("BLOCKED", err)
        with mock.patch.object(sys, "stdin", io.StringIO("")):
            code, _, err = self.ws.cli("approve", self.draft)
        self.assertEqual(code, 2)
        self.assertIn("needs a human", err)
        self.assertFalse((self.ws.task() / "plan.r1.approved.json").exists())
        token = plan_digest(self.ws.load(self.draft))[:8]
        code, out, err = self.ws.cli("approve", self.draft, "--confirm", token, "--approver", "Ada", "--statement", "Looks right.")
        self.assertEqual(code, 0, err)
        self.assertIn("APPROVED %s/plan.r1.approved.json" % TASK, out)
        self.assertEqual(self.ws.cli("validate", str(self.ws.task() / "plan.r1.approved.json"), "--check-files",
                                     "--require-approved-plan")[0], 0)
        code, _, err = self.ws.cli("approve", self.draft, "--confirm", token)
        self.assertEqual(code, 2)
        self.assertIn("refusing to overwrite", err)

    def test_cli_new_plan_and_report_after_the_approval(self):
        self.ws.approve(self.draft)
        approved = TASK + "/plan.r1.approved.json"
        code, out, err = self.ws.cli("new", "report", SLUG, "--plan", approved, "--step", "step-2", "--cycles", "2")
        self.assertEqual(code, 0, err)
        self.assertIn("Created %s/report.step-2.r1.json" % TASK, out)
        report = self.ws.load(TASK + "/report.step-2.r1.json")
        self.assertEqual((report["payload"]["step_id"], report["payload"]["correction_cycles"]), ("step-2", 2))
        self.assertEqual(self.ws.cli("new", "report", SLUG, "--plan", approved)[0], 2)  # --step is required
        self.assertEqual(self.ws.cli("new", "report", SLUG, "--plan", self.draft, "--step", "step-1")[0], 2)  # not approved
        code, out, err = self.ws.cli("new", "plan", SLUG)
        self.assertEqual(code, 0, err)
        self.assertIn("Created %s/plan.r2.json" % TASK, out)

    def test_the_approver_name_comes_from_the_command_line_or_the_environment(self):
        with mock.patch.dict(os.environ, {"WF_APPROVER": "Env Person"}):
            token = plan_digest(self.ws.load(self.draft))[:8]
            self.assertEqual(self.ws.cli("approve", self.draft, "--confirm", token)[0], 0)
        evidence = self.ws.load(TASK + "/plan.r1.approved.json")["approval"]["evidence"]
        self.assertEqual(evidence["approved_by"], "Env Person")


@unittest.skipUnless(HAVE_JSONSCHEMA, "jsonschema is not installed")
class LegacyApproval(WorkspaceCase):
    def test_a_schema_1_plan_gets_a_legacy_snapshot_with_three_evidence_fields(self):
        ws = self.workspace()
        brief, prompt, plan = legacy_chain(ws)
        digest = plan_digest(ws.load(plan))
        err = io.StringIO()
        target = scaffold.approve_plan(ws.root, plan, approver="Ada", confirm=digest[:8], out=io.StringIO(), err=err,
                                       statement="I reviewed the plan and approve it.")
        snapshot = load_json(target)
        self.assertEqual(snapshot["schema_version"], "1.0")
        self.assertEqual(sorted(snapshot["approval"]["evidence"]), ["approved_revision", "source_ref", "statement"])
        self.assertIn("I reviewed the plan and approve it.", snapshot["approval"]["evidence"]["statement"])
        self.assertIn("Ada", snapshot["approval"]["evidence"]["statement"])
        self.assertIn("legacy schema 1.0", err.getvalue())
        self.assertIn("NOTE", err.getvalue())
        result = ws.validate(plan.replace("plan.r1.json", "plan.r1.approved.json"), check_files=True, require_approved_plan=True)
        self.assertEqual(result.errors, [])
        self.assertTrue(any("legacy approval" in warning for warning in result.warnings))
        strict = ws.validate(plan.replace("plan.r1.json", "plan.r1.approved.json"), check_files=True,
                             require_approved_plan=True, strict=True)
        self.assertTrue(any(error.startswith("strict:") for error in strict.errors))
        self.assertEqual(ws.load(plan)["approval"], {"status": "pending", "evidence": None})

    def test_legacy_approval_still_checks_confirmation_and_the_draft(self):
        ws = self.workspace()
        _, _, plan = legacy_chain(ws)
        with self.assertRaises(WfError):
            scaffold.approve_plan(ws.root, plan, approver="Ada", confirm="00000000", out=io.StringIO(), err=io.StringIO())
        with self.assertRaises(WfError):
            scaffold.approve_plan(ws.root, plan, approver="Ada", interactive=False, out=io.StringIO(), err=io.StringIO())
        self.assertFalse((ws.task("legacy-task") / "plan.r1.approved.json").exists())

    def test_legacy_chain_to_a_content_bound_approval_through_migrate(self):
        ws = self.workspace()
        brief, prompt, plan = legacy_chain(ws)
        migrated = scaffold.migrate_draft(ws.root, plan, err=io.StringIO())
        rel = migrated.relative_to(ws.root).as_posix()
        self.assertEqual(migrated.name, "plan.r2.json")
        errors = ws.validate(rel).errors
        self.assertTrue(errors and all("unresolved placeholder" in error for error in errors), errors)
        ws.fill(rel, overrides={"triggers[0]": "Documentation only; no higher trigger applies"})
        self.assertEqual(ws.validate(rel, check_files=True).errors, [])
        snapshot = ws.approve(rel)
        self.assertEqual(load_json(snapshot)["schema_version"], "2.0")
        self.assertEqual(ws.validate(snapshot.relative_to(ws.root).as_posix(), check_files=True, require_approved_plan=True).errors, [])
        self.assertIn("approved_sha256", load_json(snapshot)["approval"]["evidence"])


# --------------------------------------------------------------------------- migrate

@unittest.skipUnless(HAVE_JSONSCHEMA, "jsonschema is not installed")
class Migrate(WorkspaceCase):
    def test_brief_and_prompt_drafts_become_the_next_2_0_revision(self):
        ws = self.workspace()
        brief, prompt, plan = legacy_chain(ws)
        for rel in (brief, prompt):
            before = (ws.root / rel).read_bytes()
            target = scaffold.migrate_draft(ws.root, rel, err=io.StringIO())
            old, new = load_json(ws.root / rel), load_json(target)
            self.assertEqual(target.name, Path(rel).name.replace("r1", "r2"))
            self.assertEqual((new["schema_version"], new["revision"]), ("2.0", 2))
            self.assertEqual(new["handoff_id"], "legacy-task.%s.r2" % old["stage"])
            self.assertEqual(new["approval"], {"status": "pending", "evidence": None})
            self.assertEqual(new["predecessor"], old["predecessor"])
            parse_ts(new["created_at"], require_offset=True)
            volatile = ("schema_version", "revision", "handoff_id", "created_at")
            self.assertEqual({k: v for k, v in new.items() if k not in volatile}, {k: v for k, v in old.items() if k not in volatile})
            self.assertEqual((ws.root / rel).read_bytes(), before)  # the 1.0 draft is untouched
            self.assertEqual(vh.validate_path(target, ws.root, check_files=True).errors, [])

    def test_a_plan_gets_a_medium_risk_placeholder_that_still_needs_a_human(self):
        ws = self.workspace()
        _, _, plan = legacy_chain(ws)
        target = scaffold.migrate_draft(ws.root, plan, err=io.StringIO())
        document = load_json(target)
        self.assertEqual(document["payload"]["risk"]["level"], "MEDIUM")
        self.assertTrue(document["payload"]["risk"]["triggers"][0].startswith("<FILL"))
        self.assertEqual(list(document["payload"])[:3], ["summary", "decision_record", "risk"])
        self.assertEqual(document["payload"]["steps"], load_json(ws.root / plan)["payload"]["steps"])
        with self.assertRaises(WfError) as context:  # unfinished: not approvable
            scaffold.approve_plan(ws.root, target, approver="Ada", confirm="00000000", out=io.StringIO(), err=io.StringIO())
        self.assertIn("unresolved placeholder", str(context.exception))

    def test_revisions_keep_counting_up(self):
        ws = self.workspace()
        _, _, plan = legacy_chain(ws)
        first = scaffold.migrate_draft(ws.root, plan, err=io.StringIO())
        second = scaffold.migrate_draft(ws.root, plan, err=io.StringIO())
        self.assertEqual((first.name, second.name), ("plan.r2.json", "plan.r3.json"))
        self.assertEqual(load_json(second)["handoff_id"], "legacy-task.plan.r3")

    def test_approved_documents_reports_and_schema_2_are_refused(self):
        ws = self.workspace()
        _, _, plan = legacy_chain(ws)
        approved = scaffold.approve_plan(ws.root, plan, approver="Ada", confirm=plan_digest(ws.load(plan))[:8],
                                         out=io.StringIO(), err=io.StringIO())
        with self.assertRaises(WfError) as context:
            scaffold.migrate_draft(ws.root, approved, err=io.StringIO())
        self.assertIn("is approved", str(context.exception))
        report = ws.load(plan)
        report.update(stage="report", producer="Executor", consumer="User", handoff_id="legacy-task.report.step-1.r1")
        dump_json(ws.task("legacy-task") / "report.step-1.r1.json", report)
        with self.assertRaises(WfError) as context:
            scaffold.migrate_draft(ws.root, ws.task("legacy-task") / "report.step-1.r1.json", err=io.StringIO())
        self.assertIn("never migrated", str(context.exception))
        v2 = ws.new("brief", "fresh-task")
        with self.assertRaises(WfError) as context:
            scaffold.migrate_draft(ws.root, v2, err=io.StringIO())
        self.assertIn("already schema 2.0", str(context.exception))
        draft = ws.load(plan)
        draft["approval"] = {"status": "approved", "evidence": {"source_ref": "x", "statement": "y", "approved_revision": 1}}
        dump_json(ws.task("legacy-task") / "plan.r9.json", dict(draft, revision=9, handoff_id="legacy-task.plan.r9"))
        with self.assertRaises(WfError):
            scaffold.migrate_draft(ws.root, ws.task("legacy-task") / "plan.r9.json", err=io.StringIO())
        with self.assertRaises(WfError):
            scaffold.migrate_draft(ws.root, ws.task("legacy-task") / "nothing.json", err=io.StringIO())
        broken = ws.load(plan)
        broken["schema_version"] = "3.0"
        dump_json(ws.task("legacy-task") / "plan.r8.json", broken)
        with self.assertRaises(WfError):
            scaffold.migrate_draft(ws.root, ws.task("legacy-task") / "plan.r8.json", err=io.StringIO())

    def test_an_invalid_1_0_draft_is_not_migrated(self):
        ws = self.workspace()
        brief, _, _ = legacy_chain(ws)
        broken = ws.load(brief)
        del broken["intent"]
        dump_json(ws.root / brief, broken)
        with self.assertRaises(WfError) as context:
            scaffold.migrate_draft(ws.root, brief, err=io.StringIO())
        self.assertIn("does not validate", str(context.exception))
        self.assertEqual(sorted(path.name for path in ws.task("legacy-task").glob("brief.*")), ["brief.r1.json"])

    def test_cli_migrate(self):
        ws = self.workspace()
        brief, prompt, plan = legacy_chain(ws)
        code, out, err = ws.cli("migrate", plan)
        self.assertEqual(code, 0, err)
        self.assertIn("Created WORKFLOW_HANDOFFS/legacy-task/plan.r2.json", out)
        self.assertIn("Fill in before validating or approving", out)
        self.assertIn("approve", out)
        self.assertEqual(ws.cli("migrate", "WORKFLOW_HANDOFFS/legacy-task/plan.r2.json")[0], 2)  # already 2.0
        self.assertEqual(ws.cli("migrate", brief)[0], 0)
        self.assertEqual(ws.cli("migrate", "WORKFLOW_HANDOFFS/legacy-task/nothing.json")[0], 2)


# --------------------------------------------------------------------------- replan

def load_certifier_fixtures():
    """The certifier module and the documents of its own test fixtures (None when they are not shipped)."""
    folder = SKILL.parent / "change-assurance"
    script, tests = folder / "certify_change.py", folder / "test_certify_change.py"
    if not (script.is_file() and tests.is_file()):
        return None, None
    sys.path.insert(0, str(folder))
    try:
        spec = importlib.util.spec_from_file_location("certifier_fixtures_for_wf", str(tests))
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
    finally:
        sys.path.remove(str(folder))
    return module.cc, module


CERTIFIER, FIXTURES = load_certifier_fixtures()


@unittest.skipUnless(CERTIFIER is not None, "the change-assurance certifier is not shipped")
class Replan(WorkspaceCase):
    def write_documents(self, ws, docs):
        for relative, document in docs.items():
            target = ws.root / relative
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(document if isinstance(document, str) else json.dumps(document), encoding="utf-8")

    def test_the_skeleton_equals_the_certifier_diff_on_its_own_fixtures(self):
        ws = self.workspace()
        docs = FIXTURES.make_documents()
        self.write_documents(ws, docs)
        skeleton = scaffold.replan_skeleton(ws.root, FIXTURES.OLD_PLAN, FIXTURES.NEW_PLAN)
        flags = CERTIFIER.compute_diff(CERTIFIER.step_map(docs[FIXTURES.OLD_PLAN]), CERTIFIER.step_map(docs[FIXTURES.NEW_PLAN]))
        self.assertEqual({entry["step_id"]: entry["disposition"] for entry in skeleton},
                         {step: sorted(found) for step, found in flags.items()})
        self.assertEqual([entry["step_id"] for entry in skeleton], ["C1-BASE", "C2-CHANGE", "C3-VERIFY", "C4-POST", "C5-CERT"])
        for entry in skeleton:
            self.assertEqual(entry["reason"], "<FILL: reason>")
            self.assertEqual(entry["role"], "<FILL: pin|baseline|change|verify|post|certify>")
            self.assertEqual(sorted(entry), ["disposition", "reason", "role", "step_id"])

    def test_the_certifier_accepts_a_skeleton_completed_by_hand(self):
        ws = self.workspace()
        docs = FIXTURES.make_documents()
        declared = {entry["step_id"]: entry for entry in docs[FIXTURES.RECORD]["replan"]}
        self.write_documents(ws, docs)
        replan = [
            dict(entry, reason="Declared from the skeleton.", **({"role": declared[entry["step_id"]]["role"]} if "role" in entry else {}))
            for entry in scaffold.replan_skeleton(ws.root, FIXTURES.OLD_PLAN, FIXTURES.NEW_PLAN)
        ]
        replan.append(declared["S1"])  # `reopened` is judged by a human and added by hand
        docs[FIXTURES.RECORD]["replan"] = replan
        self.write_documents(ws, docs)
        certificate = CERTIFIER.certify(ws.root / FIXTURES.RECORD, ws.root, ws.root / FIXTURES.BASE)
        gate = next(item for item in certificate["gates"] if item["id"] == "G3")
        self.assertEqual((gate["status"], gate["details"]), ("PASS", []))
        self.assertEqual(certificate["verdict"], "CERTIFIED", certificate["gates"])

    def test_modified_removed_added_and_reordered_steps(self):
        ws = self.workspace()

        def step(step_id, action="do"):
            return {"id": step_id, "action": action, "paths": ["src"], "depends_on": [], "acceptance_refs": ["AC1"],
                    "verification": {"kind": "command", "instruction": "x", "expected_result": "y"}}

        def plan(revision, steps):
            return {"stage": "plan", "task_id": SLUG, "revision": revision, "payload": {"steps": steps}}

        ws.write(TASK + "/plan.r1.json", json.dumps(plan(1, [step("A"), step("B"), step("C"), step("D")])))
        ws.write(TASK + "/plan.r2.json", json.dumps(plan(2, [step("A"), step("D"), step("B", "changed"), step("E")])))
        skeleton = scaffold.replan_skeleton(ws.root, TASK + "/plan.r1.json", TASK + "/plan.r2.json")
        found = {entry["step_id"]: entry["disposition"] for entry in skeleton}
        self.assertEqual(found, {"B": ["modified", "reordered"], "D": ["reordered"], "E": ["added"], "C": ["removed"]})
        self.assertEqual([entry["step_id"] for entry in skeleton], ["D", "B", "E", "C"])  # new plan order, then removed steps
        self.assertEqual([entry["step_id"] for entry in skeleton if "role" in entry], ["E"])
        ws.write(TASK + "/plan.r3.json", json.dumps(plan(3, [step("A"), step("B"), step("C"), step("D")])))
        self.assertEqual(scaffold.replan_skeleton(ws.root, TASK + "/plan.r1.json", TASK + "/plan.r3.json"), [])

    def test_inputs_are_checked(self):
        ws = self.workspace()
        ws.write(TASK + "/plan.r1.json", json.dumps({"stage": "plan", "task_id": "a", "payload": {"steps": []}}))
        ws.write(TASK + "/plan.r2.json", json.dumps({"stage": "plan", "task_id": "b", "payload": {"steps": []}}))
        ws.write(TASK + "/brief.r1.json", json.dumps({"stage": "brief", "task_id": "a"}))
        with self.assertRaises(WfError) as context:
            scaffold.replan_skeleton(ws.root, TASK + "/plan.r1.json", TASK + "/plan.r2.json")
        self.assertIn("different tasks", str(context.exception))
        with self.assertRaises(WfError):
            scaffold.replan_skeleton(ws.root, TASK + "/plan.r1.json", TASK + "/brief.r1.json")
        with self.assertRaises(WfError):
            scaffold.replan_skeleton(ws.root, TASK + "/plan.r1.json", TASK + "/missing.json")

    def test_a_missing_certifier_is_an_error_not_a_guess(self):
        ws = self.workspace()
        ws.write(TASK + "/plan.r1.json", json.dumps({"stage": "plan", "task_id": "a", "payload": {"steps": []}}))
        with mock.patch.object(scaffold, "SKILL_DIR", ws.root / "nowhere" / "agent-workflow"):
            with self.assertRaises(WfError) as context:
                scaffold.replan_skeleton(ws.root, TASK + "/plan.r1.json", TASK + "/plan.r1.json")
        self.assertIn("certifier", str(context.exception))

    def test_cli_replan_prints_json_and_a_reminder(self):
        ws = self.workspace()
        self.write_documents(ws, FIXTURES.make_documents())
        code, out, err = ws.cli("replan", FIXTURES.OLD_PLAN, FIXTURES.NEW_PLAN)
        self.assertEqual(code, 0, err)
        self.assertEqual(len(json.loads(out)), 5)
        self.assertIn("reopened", err)
        code, out, err = ws.cli("replan", FIXTURES.OLD_PLAN, FIXTURES.OLD_PLAN)
        self.assertEqual((code, json.loads(out)), (0, []))
        self.assertIn("identical", err)
        self.assertEqual(ws.cli("replan", FIXTURES.OLD_PLAN, "WORKFLOW_HANDOFFS/demo/none.json")[0], 2)


if __name__ == "__main__":
    unittest.main()
