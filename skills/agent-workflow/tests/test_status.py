"""Tests for ``wf status`` and ``wf next``: the state of a task derived from its artifacts and the decision table."""
from __future__ import annotations

import contextlib
import copy
import io
import json
import re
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
from wflib import frontmatter, runner, scaffold, scf_next, status  # noqa: E402
from wflib.common import dump_json, load_json, read_text  # noqa: E402
from wflib.digest import plan_digest  # noqa: E402

try:
    import jsonschema  # noqa: F401

    HAVE_JSONSCHEMA = True
except ImportError:  # pragma: no cover
    HAVE_JSONSCHEMA = False

SLUG = "export-report"
TASK = "WORKFLOW_HANDOFFS/" + SLUG
PLAN = TASK + "/plan.r1.approved.json"
TEMPLATE_AGENTS = SKILL.parent.parent / "agents"


def py(code: str) -> str:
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
    """A throw-away project folder."""

    def __init__(self, clone_of=None):
        self._tmp = tempfile.TemporaryDirectory(prefix="wf-status-")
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

    def edit(self, rel, mutate):
        document = self.load(rel)
        mutate(document)
        dump_json(self.root / rel, document)
        return document

    def cli(self, *argv):
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = wf.main([str(item) for item in argv] + ["--root", str(self.root)])
        return code, out.getvalue(), err.getvalue()

    def new(self, stage, slug=SLUG, **options):
        return scaffold.new_artifact(self.root, stage, slug, err=io.StringIO(), **options)

    def fill(self, rel, edit=None):
        document = filled(load_json(self.root / rel))
        if edit:
            edit(document)
        dump_json(self.root / rel, document)
        return document

    def approve(self, rel):
        return scaffold.approve_plan(
            self.root, rel, approver="Ada Lovelace", confirm=plan_digest(self.load(rel))[:8],
            out=io.StringIO(), err=io.StringIO(),
        )

    def report(self, step, state="PASS", plan=PLAN, slug=SLUG, **options):
        """A complete report of ``step`` with ``state`` for every criterion of the step; returns its relative path."""
        refs = next(item for item in self.load(plan)["payload"]["steps"] if item["id"] == step)["acceptance_refs"]
        path = runner.create_report(
            self.root, slug, plan, step, status=state, results=["%s=%s" % (ref, state) for ref in refs],
            err=io.StringIO(), **options
        )
        rel = path.relative_to(self.root).as_posix()
        self.fill(rel)
        return rel

    def start(self, step):
        return runner.start_step(self.root, PLAN, step, out=io.StringIO(), err=io.StringIO())

    def finish(self):
        return runner.finish_step(self.root, SLUG, out=io.StringIO(), err=io.StringIO())

    def stamp(self, rel, created_at):
        self.edit(rel, lambda document: document.update(created_at=created_at))


class Snapshots:
    """Read-only copies of one task at every stage of its life (status and next never write)."""

    def __init__(self):
        self._store = tempfile.TemporaryDirectory(prefix="wf-snapshots-")
        self.roots = {}
        ws = Workspace()
        try:
            self.build(ws)
        finally:
            ws.cleanup()

    def cleanup(self):
        self._store.cleanup()

    def snap(self, ws, name):
        target = Path(self._store.name) / name
        shutil.copytree(str(ws.root), str(target))
        self.roots[name] = target

    def build(self, ws):
        base = TASK + "/"
        self.snap(ws, "empty")
        ws.new("brief", objective="Add an export function", allow=["src", "docs"])
        self.snap(ws, "brief-skeleton")
        ws.fill(base + "brief.r1.json", edit=lambda d: d.update(acceptance_criteria=copy.deepcopy(CRITERIA)))
        self.snap(ws, "brief-ready")
        ws.new("prompt")
        self.snap(ws, "prompt-skeleton")
        ws.fill(base + "prompt.r1.json")
        self.snap(ws, "prompt-ready")
        ws.new("plan")
        self.snap(ws, "plan-skeleton")

        def steps(document):
            first = document["payload"]["steps"][0]
            first.update(paths=["src"], acceptance_refs=["AC1"])
            second = copy.deepcopy(first)
            second.update({
                "id": "step-2", "action": "Describe the export in the guide", "paths": ["docs/guide.md"],
                "depends_on": ["step-1"], "acceptance_refs": ["AC2"],
                "verification": copy.deepcopy(CRITERIA[1]["verification"]),
            })
            document["payload"]["steps"].append(second)

        ws.fill(base + "plan.r1.json", edit=steps)
        self.snap(ws, "plan-ready")
        ws.approve(base + "plan.r1.json")
        self.snap(ws, "approved")
        ws.start("step-1")
        self.snap(ws, "active")
        path = runner.create_report(ws.root, SLUG, PLAN, "step-1", cycles=2, err=io.StringIO())
        self.snap(ws, "report-skeleton")
        ws.fill(path.relative_to(ws.root).as_posix())
        self.snap(ws, "step1-blocked")
        ws.report("step-1", "FAIL", cycles=3)
        self.snap(ws, "step1-fail")
        ws.report("step-1", "PASS", cycles=1)
        self.snap(ws, "step1-pass-marker")
        ws.finish()
        self.snap(ws, "step1-pass")
        ws.start("step-2")
        ws.report("step-2", "PASS")
        ws.finish()
        self.snap(ws, "done")

    def root(self, name):
        return self.roots[name]

    def clone(self, name):
        return Workspace(self.roots[name])


SNAPSHOTS = None


def setUpModule():
    global SNAPSHOTS
    if HAVE_JSONSCHEMA:
        SNAPSHOTS = Snapshots()


def tearDownModule():
    if SNAPSHOTS is not None:
        SNAPSHOTS.cleanup()


def normalized(text):
    return " ".join(text.split())


def shipped_handoff(source, target):
    """The ``prompt`` of the shipped agent file ``source`` for the handoff to ``target`` (None when not shipped)."""
    path = TEMPLATE_AGENTS / ("%s.agent.md" % source.lower())
    if not path.is_file():
        return None
    for entry in frontmatter.get_handoffs(read_text(path)):
        if entry.get("agent") == target:
            return entry["prompt"]
    return None


class WorkspaceCase(unittest.TestCase):
    def workspace(self, snapshot=None):
        ws = SNAPSHOTS.clone(snapshot) if snapshot else Workspace()
        self.addCleanup(ws.cleanup)
        return ws

    def action(self, snapshot):
        return status.next_action(SNAPSHOTS.root(snapshot), SLUG)


# --------------------------------------------------------------------------- the decision table

@unittest.skipUnless(HAVE_JSONSCHEMA, "jsonschema is not installed")
class DecisionTable(WorkspaceCase):
    def assertRow(self, action, role, situation, **expected):
        self.assertEqual((action["role"], action["situation"]), (role, situation), action["summary"])
        for key, value in expected.items():
            self.assertEqual(action[key], value, key)
        self.assertEqual(sorted(action), sorted(["role", "situation", "summary", "prompt", "artifact", "step", "commands", "prompt_source"]))

    def test_nothing_yet_the_promptizer_starts_from_the_user_request(self):
        action = self.action("empty")
        self.assertRow(action, "Promptizer", "start", artifact=None, step=None)
        self.assertIn(TASK + "/brief.r1.json", action["prompt"])
        self.assertIn("Request:", action["prompt"])
        self.assertIn("new brief %s" % SLUG, action["commands"][0])
        self.assertIn(SLUG, action["summary"])

    def test_an_unfinished_brief_goes_back_to_the_promptizer(self):
        action = self.action("brief-skeleton")
        self.assertRow(action, "Promptizer", "brief-unfinished", artifact=TASK + "/brief.r1.json")
        self.assertIn("unresolved placeholder", action["summary"])
        self.assertIn("Complete the brief draft", action["prompt"])
        self.assertIn("Artifact: %s/brief.r1.json | task_id=%s | handoff_id=%s.brief.r1 | revision=1" % (TASK, SLUG, SLUG), action["prompt"])
        self.assertIn("validate %s/brief.r1.json --check-files" % TASK, action["commands"][0])

    def test_a_finished_brief_goes_to_the_prompter_with_the_handoff_text(self):
        action = self.action("brief-ready")
        self.assertRow(action, "Prompter", "brief-ready", artifact=TASK + "/brief.r1.json")
        handoff = shipped_handoff("Promptizer", "Prompter") or scf_next.FALLBACK_HANDOFFS[("Promptizer", "Prompter")]
        self.assertTrue(action["prompt"].startswith(normalized(handoff)))
        self.assertTrue(action["prompt"].endswith(
            "Artifact: %s/brief.r1.json | task_id=%s | handoff_id=%s.brief.r1 | revision=1" % (TASK, SLUG, SLUG)))
        self.assertIn("new prompt %s" % SLUG, action["commands"][0])

    def test_an_unfinished_prompt_goes_back_to_the_prompter_and_a_finished_one_to_the_planner(self):
        self.assertRow(self.action("prompt-skeleton"), "Prompter", "prompt-unfinished", artifact=TASK + "/prompt.r1.json")
        action = self.action("prompt-ready")
        self.assertRow(action, "Planner", "prompt-ready", artifact=TASK + "/prompt.r1.json")
        handoff = shipped_handoff("Prompter", "Planner") or scf_next.FALLBACK_HANDOFFS[("Prompter", "Planner")]
        self.assertTrue(action["prompt"].startswith(normalized(handoff)))
        self.assertIn("handoff_id=%s.prompt.r1 | revision=1" % SLUG, action["prompt"])
        self.assertIn("new plan %s" % SLUG, action["commands"][0])

    def test_an_unfinished_plan_goes_back_to_the_planner(self):
        action = self.action("plan-skeleton")
        self.assertRow(action, "Planner", "plan-unfinished", artifact=TASK + "/plan.r1.json")
        self.assertIn("4 unresolved placeholder(s)", action["summary"])

    def test_a_complete_unapproved_plan_waits_for_the_human_to_approve_it(self):
        action = self.action("plan-ready")
        self.assertRow(action, "HUMAN", "plan-review", artifact=TASK + "/plan.r1.json", prompt=None)
        self.assertTrue(action["commands"][-1].endswith("approve %s/plan.r1.json" % TASK))
        self.assertIn("agents never run it", action["summary"])

    def test_a_rejected_plan_goes_back_to_the_planner(self):
        ws = self.workspace("plan-ready")
        ws.edit(TASK + "/plan.r1.json", lambda d: d["approval"].update(status="rejected"))
        action = status.next_action(ws.root, SLUG)
        self.assertRow(action, "Planner", "plan-rejected", artifact=TASK + "/plan.r1.json")
        self.assertIn("next plan revision", action["prompt"])

    def test_blocking_unknowns_stop_the_approval(self):
        ws = self.workspace("plan-ready")
        ws.edit(TASK + "/plan.r1.json", lambda d: d["context"].update(blocking_unknowns=["Which output format is wanted?"]))
        action = status.next_action(ws.root, SLUG)
        self.assertRow(action, "HUMAN", "plan-blocked")
        self.assertIn("Which output format is wanted?", action["summary"])
        self.assertEqual(status.task_status(ws.root, SLUG)["blockers"], [
            "plan.r1.json: blocking unknowns: Which output format is wanted?"])

    def test_an_approved_plan_sends_the_executor_to_the_first_step(self):
        action = self.action("approved")
        self.assertRow(action, "Executor", "step-ready", artifact=PLAN, step="step-1")
        handoff = shipped_handoff("Planner", "Executor") or scf_next.FALLBACK_HANDOFFS[("Planner", "Executor")]
        self.assertTrue(action["prompt"].startswith(normalized(handoff)))
        self.assertTrue(action["prompt"].endswith(
            "Artifact: %s | task_id=%s | handoff_id=%s.plan.r1.approved | revision=1 | step=step-1" % (PLAN, SLUG, SLUG)))
        commands = action["commands"]
        self.assertTrue(commands[0].endswith("step start %s step-1" % PLAN))
        self.assertTrue(commands[1].endswith("check %s step-1" % PLAN))
        self.assertTrue(commands[2].endswith("report %s --plan %s --step step-1 --cycles 0" % (SLUG, PLAN)))
        self.assertTrue(commands[3].endswith("validate %s/report.step-1.r1.json --check-files" % TASK))
        self.assertTrue(commands[4].endswith("step finish %s" % SLUG))
        self.assertEqual(len(commands), 5)
        self.assertIn("0 of 2 step(s) are done", action["summary"])
        self.assertNotIn("go-ahead", action["summary"])

    def test_a_batch_plan_gets_a_hint(self):
        ws = self.workspace("plan-ready")

        def batch(document):
            document["payload"]["risk"] = {"level": "LOW", "triggers": ["Documentation and a tiny function"]}
            document["payload"]["execution"] = {"mode": "batch", "steps": ["step-1", "step-2"]}
            document["payload"]["steps"][1]["depends_on"] = []

        ws.edit(TASK + "/plan.r1.json", batch)
        ws.approve(TASK + "/plan.r1.json")
        action = status.next_action(ws.root, SLUG)
        self.assertRow(action, "Executor", "step-ready", step="step-1")
        self.assertIn("LOW-risk batch: step-1, step-2", action["summary"])

    def test_the_active_step_is_continued_not_restarted(self):
        action = self.action("active")
        self.assertRow(action, "Executor", "step-active", artifact=PLAN, step="step-1")
        self.assertIn("is active since", action["summary"])
        self.assertFalse(any("step start" in command for command in action["commands"]))
        self.assertTrue(action["prompt"].endswith("step=step-1"))

    def test_a_report_that_is_still_a_skeleton_goes_back_to_the_executor(self):
        action = self.action("report-skeleton")
        self.assertRow(action, "Executor", "report-invalid", artifact=TASK + "/report.step-1.r1.json", step="step-1")
        self.assertIn("unresolved placeholder", action["summary"])
        self.assertTrue(action["commands"][0].endswith("validate %s/report.step-1.r1.json --check-files" % TASK))
        self.assertTrue(action["prompt"].startswith("Resume step step-1 of task %s" % SLUG))
        self.assertIn("never turned into PASS without proof", action["prompt"])
        self.assertTrue(action["prompt"].endswith("revision=1 | step=step-1"))

    def test_a_failed_or_blocked_step_waits_for_the_human_outcome(self):
        for snapshot, state, report, cycles in (
            ("step1-blocked", "BLOCKED", "report.step-1.r1.json", 2), ("step1-fail", "FAIL", "report.step-1.r2.json", 3),
        ):
            action = self.action(snapshot)
            self.assertRow(action, "HUMAN", "step-failed", artifact="%s/%s" % (TASK, report), step="step-1", prompt=None)
            self.assertIn("Step step-1 is %s" % state, action["summary"])
            self.assertIn("correction cycles %d" % cycles, action["summary"])
            for outcome in ("R1", "R2", "R3", "R4", "R5", "R6"):
                self.assertIn(outcome + " ", action["summary"])
            self.assertIn("Only R1 and R2 lead to a new plan revision", action["summary"])

    def test_the_next_step_waits_for_the_go_ahead_after_a_passed_one(self):
        action = self.action("step1-pass")
        self.assertRow(action, "Executor", "step-ready", artifact=PLAN, step="step-2")
        self.assertIn("1 of 2 step(s) are done", action["summary"])
        self.assertIn("gave the go-ahead", action["summary"])
        self.assertTrue(action["prompt"].endswith("step=step-2"))

    def test_all_steps_passed_is_done_and_nobody_is_waited_for(self):
        action = self.action("done")
        self.assertRow(action, "none", "done", artifact=None, prompt=None, step=None, commands=[])
        self.assertIn("all 2 step(s)", action["summary"])

    def test_a_tampered_approved_plan_is_not_executable(self):
        ws = self.workspace("approved")
        ws.edit(PLAN, lambda d: d["payload"]["steps"][0].update(action="Silently changed after approval"))
        action = status.next_action(ws.root, SLUG)
        self.assertRow(action, "HUMAN", "plan-approval-invalid", artifact=PLAN)
        self.assertIn("approved_sha256", action["summary"])
        self.assertIn("Do not execute it", action["summary"])
        self.assertEqual(action["prompt"], None)
        state = status.task_status(ws.root, SLUG)
        self.assertEqual(state["plan"]["validation"], "invalid")
        self.assertTrue(any("approved_sha256" in item for item in state["blockers"]))

    def test_a_corrupt_marker_needs_the_human(self):
        ws = self.workspace("active")
        (ws.task() / ".active-step.json").write_text("{not json", encoding="utf-8")
        action = status.next_action(ws.root, SLUG)
        self.assertRow(action, "HUMAN", "marker-corrupt")
        self.assertIn("unreadable", action["summary"])
        self.assertTrue(any("corrupt active-step marker" in item for item in status.task_status(ws.root, SLUG)["blockers"]))

    def test_an_unreadable_report_makes_the_step_invalid(self):
        ws = self.workspace("step1-pass")
        (ws.task() / "report.step-1.r9.json").write_text("{broken", encoding="utf-8")
        action = status.next_action(ws.root, SLUG)
        self.assertRow(action, "Executor", "report-invalid", step="step-1")

    def test_a_replan_keeps_completed_steps_and_waits_for_its_own_approval(self):
        ws = self.workspace("step1-pass")
        ws.new("plan")
        ws.fill(TASK + "/plan.r2.json", edit=lambda d: d["payload"].update(steps=copy.deepcopy(ws.load(PLAN)["payload"]["steps"])))
        action = status.next_action(ws.root, SLUG)
        self.assertRow(action, "HUMAN", "plan-review", artifact=TASK + "/plan.r2.json")
        state = status.task_status(ws.root, SLUG)
        self.assertEqual((state["plan"]["revision"], state["plan"]["approved"], state["plan"]["done"]), (2, False, 1))
        self.assertEqual(state["plan"]["steps"][0]["carried_from"], PLAN)
        ws.approve(TASK + "/plan.r2.json")
        action = status.next_action(ws.root, SLUG)
        self.assertRow(action, "Executor", "step-ready", artifact=TASK + "/plan.r2.approved.json", step="step-2")
        self.assertIn("1 of 2 step(s) are done", action["summary"])

    def test_a_failed_attempt_of_an_earlier_revision_is_not_carried_over_a_replan(self):
        ws = self.workspace("step1-fail")
        ws.new("plan")
        ws.fill(TASK + "/plan.r2.json", edit=lambda d: d["payload"].update(steps=copy.deepcopy(ws.load(PLAN)["payload"]["steps"])))
        ws.approve(TASK + "/plan.r2.json")
        state = status.task_status(ws.root, SLUG)
        self.assertEqual([item["state"] for item in state["plan"]["steps"]], ["pending", "pending"])
        self.assertEqual(state["plan"]["steps"][0]["carried_from"], None)
        action = status.next_action(ws.root, SLUG)
        self.assertRow(action, "Executor", "step-ready", artifact=TASK + "/plan.r2.approved.json", step="step-1")

    def test_a_newer_unfinished_revision_is_the_planners_again(self):
        ws = self.workspace("step1-pass")
        ws.new("plan")
        action = status.next_action(ws.root, SLUG)
        self.assertRow(action, "Planner", "plan-unfinished", artifact=TASK + "/plan.r2.json")

    def test_certification_of_a_change_follows_the_certificate_verdict(self):
        ws = self.workspace("done")
        record = TASK + "/change/change-record.r2.json"
        ws.write(record, "{}\n")
        action = status.next_action(ws.root, SLUG)
        self.assertRow(action, "Executor", "certify", artifact=record)
        self.assertIn("never edit the record or the run files", action["prompt"])
        self.assertTrue(action["prompt"].endswith("Change record: %s | task_id=%s" % (record, SLUG)))
        self.assertEqual(len(action["commands"]), 2)
        self.assertRegex(action["commands"][0], r'certify_change\.py"? %s$' % re.escape(record))
        self.assertRegex(action["commands"][1], r'certify_change\.py"? %s --write$' % re.escape(record))
        self.assertEqual(status.task_status(ws.root, SLUG)["change"]["pending_certificate"], record)
        certificate = TASK + "/change/change-certificate.r2.json"
        for verdict, role, situation in (
            ("CERTIFIED", "none", "done"), ("CERTIFIED_WITH_RESERVATIONS", "HUMAN", "certificate-reservations"),
            ("NOT_CERTIFIED", "HUMAN", "certificate-failed"),
        ):
            ws.write(certificate, json.dumps({"verdict": verdict}))
            self.assertRow(status.next_action(ws.root, SLUG), role, situation)
        change = status.task_status(ws.root, SLUG)["change"]
        self.assertEqual(change["pending_certificate"], None)
        self.assertEqual(change["records"], [{"revision": 2, "record": record, "certificate": certificate, "verdict": "NOT_CERTIFIED"}])

    def test_a_task_that_starts_with_a_prompt_is_handled(self):
        ws = self.workspace("prompt-ready")
        (ws.task() / "brief.r1.json").unlink()
        ws.edit(TASK + "/prompt.r1.json", lambda d: d.update(predecessor=None))  # a direct request: no brief behind it
        self.assertRow(status.next_action(ws.root, SLUG), "Planner", "prompt-ready")

    def test_a_legacy_schema_1_chain_follows_the_same_table(self):
        ws = self.workspace()
        base = load_json(SKILL / "handoff.example.json")
        ws.write(base["artifacts"][0]["path"], "# Authoritative procedure\n")
        folder = ws.task("legacy")
        folder.mkdir(parents=True)
        brief = dict(base, task_id="legacy", handoff_id="legacy.brief.r1")
        dump_json(folder / "brief.r1.json", brief)
        self.assertRow(status.next_action(ws.root, "legacy"), "Prompter", "brief-ready")
        state = status.task_status(ws.root, "legacy")
        self.assertEqual(state["artifacts"]["brief"][0]["schema_version"], "1.0")
        self.assertEqual(state["artifacts"]["brief"][0]["validation"], "valid")
        broken = copy.deepcopy(brief)
        del broken["intent"]
        dump_json(folder / "brief.r2.json", dict(broken, revision=2, handoff_id="legacy.brief.r2"))
        action = status.next_action(ws.root, "legacy")
        self.assertRow(action, "Promptizer", "brief-unfinished", artifact="WORKFLOW_HANDOFFS/legacy/brief.r2.json")
        self.assertIn("does not validate", action["summary"])

    def test_the_slug_is_validated_for_new_tasks_only(self):
        ws = self.workspace()
        for bad in ("../escape", "bad slug", ""):
            with self.assertRaises(status.WfError):
                status.next_action(ws.root, bad)
        ws.task("odd name").mkdir(parents=True)  # a folder that exists is read as it is
        self.assertRow(status.next_action(ws.root, "odd name"), "Promptizer", "start")


# --------------------------------------------------------------------------- handoff texts

@unittest.skipUnless(HAVE_JSONSCHEMA, "jsonschema is not installed")
class HandoffTexts(WorkspaceCase):
    def agent(self, root, directory, name, target, text, extra=""):
        folder = root.joinpath(*directory)
        folder.mkdir(parents=True, exist_ok=True)
        front = "---\nname: %s\ndescription: test agent\n%shandoffs:\n  - label: Send on\n    agent: %s\n    prompt: >-\n      %s\n    send: true\n---\n# Body\n" % (
            name, extra, target, text)
        (folder / ("%s.agent.md" % name.lower())).write_bytes(front.replace("\n", "\r\n").encode("utf-8"))

    def test_the_text_comes_from_the_handoffs_of_the_agent_files_of_the_project(self):
        ws = self.workspace("brief-ready")
        self.agent(ws.root, ("agents",), "Promptizer", "Prompter", "Custom text for the Prompter that names the exact brief.")
        action = status.next_action(ws.root, SLUG)
        self.assertTrue(action["prompt"].startswith("Custom text for the Prompter that names the exact brief.\n\nArtifact: "))
        # Built from two parts so that the layout rewriting of installed copies does not turn the expectation into a prefixed path.
        self.assertEqual(action["prompt_source"], "agents" + "/promptizer.agent.md")

    def test_the_search_order_is_project_agents_then_github_then_the_installed_layout_then_the_template(self):
        ws = self.workspace("brief-ready")
        self.agent(ws.root, (".github", "agents"), "Promptizer", "Prompter", "Text of the github folder.")
        self.assertTrue(status.next_action(ws.root, SLUG)["prompt"].startswith("Text of the github folder."))
        self.agent(ws.root, ("agents",), "Promptizer", "Prompter", "Text of the template folder.")
        self.assertTrue(status.next_action(ws.root, SLUG)["prompt"].startswith("Text of the template folder."))
        ws2 = self.workspace("brief-ready")
        self.agent(ws2.root, ("config", "roles"), "Promptizer", "Prompter", "Text of the configured layout.")
        ws2.write(".agent-workflow/install.json", json.dumps({"schema": 1, "layout": {"agents": "config/roles"}}))
        action = status.next_action(ws2.root, SLUG)
        self.assertTrue(action["prompt"].startswith("Text of the configured layout."))
        self.assertEqual(action["prompt_source"], "config/roles/promptizer.agent.md")
        ws2.write(".agent-workflow/install.json", json.dumps({"schema": 1, "layout": {"agents": "../escape"}}))
        self.assertNotIn("escape", " ".join(map(str, scf_next.agent_dirs(ws2.root))))

    def test_agent_files_are_found_by_their_name_too(self):
        ws = self.workspace("prompt-ready")
        folder = ws.root / "agents"
        folder.mkdir()
        (folder / "someone-else.agent.md").write_text(
            "---\nname: Prompter\nhandoffs:\n  - label: x\n    agent: Planner\n    prompt: Found through the front matter name.\n---\n",
            encoding="utf-8")
        action = status.next_action(ws.root, SLUG)
        self.assertTrue(action["prompt"].startswith("Found through the front matter name."))

    def test_a_missing_or_button_less_agent_file_falls_back_to_the_built_in_text(self):
        ws = self.workspace("brief-ready")
        with mock.patch.object(scf_next, "agent_dirs", lambda root: []):
            action = status.next_action(ws.root, SLUG)
        self.assertTrue(action["prompt"].startswith(scf_next.FALLBACK_HANDOFFS[("Promptizer", "Prompter")]))
        self.assertEqual(action["prompt_source"], "built-in")
        # the copilot harness renders the agent files without `handoffs`: the built-in text is used as well
        (ws.root / "agents").mkdir()
        (ws.root / "agents" / "promptizer.agent.md").write_text("---\nname: Promptizer\n---\n# Body\n", encoding="utf-8")
        with mock.patch.object(scf_next, "agent_dirs", lambda root: [ws.root / "agents"]):
            self.assertEqual(status.next_action(ws.root, SLUG)["prompt_source"], "built-in")

    def test_the_built_in_texts_mirror_the_shipped_agent_buttons(self):
        compared = 0
        for source, target in scf_next.FALLBACK_HANDOFFS:
            shipped = shipped_handoff(source, target)
            if shipped is None:
                continue
            compared += 1
            self.assertEqual(normalized(scf_next.FALLBACK_HANDOFFS[(source, target)]), normalized(shipped), (source, target))
        if not compared:
            self.skipTest("the template agent files are not shipped here")

    def test_the_artifact_line_names_the_exact_handoff(self):
        document = {"task_id": "t", "handoff_id": "t.plan.r2", "revision": 2}
        self.assertEqual(scf_next.artifact_line("t", "WORKFLOW_HANDOFFS/t/plan.r2.json", document),
                         "Artifact: WORKFLOW_HANDOFFS/t/plan.r2.json | task_id=t | handoff_id=t.plan.r2 | revision=2")
        self.assertTrue(scf_next.artifact_line("t", "WORKFLOW_HANDOFFS/t/plan.r2.json", document, "step-3").endswith(" | step=step-3"))
        self.assertIn("handoff_id=plan.r1 | revision=?", scf_next.artifact_line("t", "WORKFLOW_HANDOFFS/t/plan.r1.json", None))


# --------------------------------------------------------------------------- status

@unittest.skipUnless(HAVE_JSONSCHEMA, "jsonschema is not installed")
class TaskStatus(WorkspaceCase):
    def test_an_unknown_task_has_no_folder(self):
        state = status.task_status(SNAPSHOTS.root("empty"), SLUG)
        self.assertEqual((state["exists"], state["phase"], state["plan"], state["active_step"]), (False, "empty", None, None))
        self.assertEqual(state["next"]["situation"], "start")
        self.assertEqual(state["artifacts"], {"brief": [], "prompt": [], "plan": [], "report": []})

    def test_every_stage_lists_its_artifacts_with_schema_revision_approval_and_verdict(self):
        state = status.task_status(SNAPSHOTS.root("step1-pass"), SLUG)
        self.assertEqual((state["task_id"], state["path"], state["exists"], state["jsonschema"]), (SLUG, TASK, True, True))
        self.assertEqual(state["phase"], "executing")
        brief, prompt = state["artifacts"]["brief"][0], state["artifacts"]["prompt"][0]
        for row, stage in ((brief, "brief"), (prompt, "prompt")):
            self.assertEqual((row["stage"], row["revision"], row["schema_version"], row["approval"], row["validation"]),
                             (stage, 1, "2.0", "pending", "valid"))
            self.assertEqual((row["path"], row["errors"], row["placeholders"]), ("%s/%s.r1.json" % (TASK, stage), [], 0))
            self.assertEqual(row["handoff_id"], "%s.%s.r1" % (SLUG, stage))
        draft, approved = state["artifacts"]["plan"]
        self.assertEqual((draft["kind"], draft["approval"], draft["validation"]), ("draft", "pending", "valid"))
        self.assertEqual((approved["kind"], approved["approval"], approved["validation"]), ("approved", "approved", "valid"))
        self.assertEqual([(row["step"], row["revision"], row["status"], row["correction_cycles"]) for row in state["artifacts"]["report"]],
                         [("step-1", 1, "BLOCKED", 2), ("step-1", 2, "FAIL", 3), ("step-1", 3, "PASS", 1)])
        self.assertEqual(state["latest"], {
            "brief": TASK + "/brief.r1.json", "prompt": TASK + "/prompt.r1.json", "plan": PLAN, "approved_plan": PLAN})

    def test_the_latest_plan_has_a_state_per_step(self):
        state = status.task_status(SNAPSHOTS.root("step1-pass"), SLUG)
        plan = state["plan"]
        self.assertEqual((plan["path"], plan["revision"], plan["approved"], plan["approval"], plan["validation"]),
                         (PLAN, 1, True, "approved", "valid"))
        self.assertEqual((plan["done"], plan["total"], plan["objective"]), (1, 2, "Add an export function"))
        self.assertEqual(plan["risk"]["level"], "MEDIUM")
        self.assertIsNone(plan["execution"])
        first, second = plan["steps"]
        self.assertEqual((first["id"], first["state"], first["report"], first["report_revision"], first["correction_cycles"], first["schema_version"]),
                         ("step-1", "PASS", TASK + "/report.step-1.r3.json", 3, 1, "2.0"))
        self.assertEqual((second["id"], second["state"], second["report"], second["correction_cycles"], second["depends_on"], second["paths"]),
                         ("step-2", "pending", None, None, ["step-1"], ["docs/guide.md"]))
        self.assertEqual(first["paths"], ["src"])

    def test_phases(self):
        expected = {
            "empty": "empty", "brief-skeleton": "brief", "brief-ready": "brief", "prompt-ready": "prompt", "plan-skeleton": "plan-draft",
            "plan-ready": "plan-draft", "approved": "approved", "active": "executing", "step1-fail": "executing", "done": "done",
        }
        for snapshot, phase in expected.items():
            self.assertEqual(status.task_status(SNAPSHOTS.root(snapshot), SLUG)["phase"], phase, snapshot)

    def test_the_active_step_is_reported(self):
        state = status.task_status(SNAPSHOTS.root("active"), SLUG)
        marker = state["active_step"]
        self.assertEqual((marker["step_id"], marker["plan_path"], marker["allowed_paths"]), ("step-1", PLAN, ["src"]))
        self.assertEqual(sorted(marker), ["allowed_paths", "plan_path", "started_at", "step_id"])
        self.assertIsNone(status.task_status(SNAPSHOTS.root("approved"), SLUG)["active_step"])
        text = status.format_status(state)
        self.assertIn("Active step: step-1 of %s" % PLAN, text)

    def test_a_marker_whose_step_already_has_a_report_is_a_note(self):
        state = status.task_status(SNAPSHOTS.root("step1-pass-marker"), SLUG)
        self.assertIn("step step-1 already has a report: run `wf step finish %s` to close it" % SLUG, state["notes"])
        self.assertEqual(state["next"]["step"], "step-2")

    def test_blockers_name_the_failed_steps_and_the_unfinished_artifacts(self):
        state = status.task_status(SNAPSHOTS.root("step1-fail"), SLUG)
        self.assertEqual(state["blockers"], ["step step-1 is FAIL (%s/report.step-1.r2.json)" % TASK])
        state = status.task_status(SNAPSHOTS.root("report-skeleton"), SLUG)
        self.assertEqual(len(state["blockers"]), 1)
        self.assertIn("report.step-1.r1.json does not validate", state["blockers"][0])
        state = status.task_status(SNAPSHOTS.root("brief-skeleton"), SLUG)
        self.assertEqual(state["blockers"], ["brief.r1.json: 10 unresolved placeholder(s)"])
        self.assertEqual(state["artifacts"]["brief"][0]["placeholders"], 10)
        self.assertEqual(state["artifacts"]["brief"][0]["validation"], "invalid")
        self.assertEqual(status.task_status(SNAPSHOTS.root("done"), SLUG)["blockers"], [])

    def test_a_newer_upstream_artifact_is_a_note(self):
        ws = self.workspace("step1-pass")
        ws.new("brief")
        notes = status.task_status(ws.root, SLUG)["notes"]
        self.assertTrue(any("prompt.r1.json was derived from %s/brief.r1.json, but the newer brief.r2.json exists" % TASK in note for note in notes), notes)

    def test_metrics_come_from_created_at_and_the_reports(self):
        ws = self.workspace()
        base = TASK + "/"
        ws.new("brief", objective="Add an export function", allow=["src", "docs"])
        ws.fill(base + "brief.r1.json", edit=lambda d: d.update(acceptance_criteria=copy.deepcopy(CRITERIA)))
        ws.stamp(base + "brief.r1.json", "2026-01-05T10:00:00Z")
        ws.new("prompt")
        ws.fill(base + "prompt.r1.json")
        ws.stamp(base + "prompt.r1.json", "2026-01-05T10:01:00Z")
        ws.new("plan")

        def steps(document):
            document["payload"]["steps"][0].update(paths=["src"], acceptance_refs=["AC1", "AC2"])

        ws.fill(base + "plan.r1.json", edit=steps)
        ws.stamp(base + "plan.r1.json", "2026-01-05T10:03:00+00:00")
        ws.approve(base + "plan.r1.json")
        ws.stamp(base + "plan.r1.approved.json", "2026-01-05T10:03:30Z")
        ws.start("step-1")
        path = ws.report("step-1", "PASS", cycles=2)
        ws.stamp(path, "2026-01-05T12:10:00+02:00")  # 10:10:00 UTC
        ws.finish()
        metrics = status.task_status(ws.root, SLUG)["metrics"]
        self.assertEqual(metrics["revisions"], {"brief": 1, "prompt": 1, "plan": 1, "report": 1})
        self.assertEqual([(gap["from"], gap["to"], gap["seconds"]) for gap in metrics["stage_seconds"]], [
            ("brief.r1.json", "prompt.r1.json", 60.0), ("prompt.r1.json", "plan.r1.json", 120.0),
            ("plan.r1.json", "plan.r1.approved.json", 30.0), ("plan.r1.approved.json", "report.step-1.r1.json", 390.0)])
        self.assertEqual(metrics["total_seconds"], 600.0)
        self.assertEqual(metrics["correction_cycles"], {"total": 2, "by_step": {"step-1": 2}})
        self.assertEqual(metrics["steps"], {"done": 1, "total": 1})
        text = status.format_status(status.task_status(ws.root, SLUG))
        self.assertIn("brief.r1.json -> prompt.r1.json: 1m 00s", text)
        self.assertIn("total from the first to the last stage: 10m 00s", text)
        self.assertIn("correction cycles: 2 (step-1: 2)", text)
        self.assertIn("steps done: 1/1", text)

    def test_metrics_count_every_correction_cycle_and_revision(self):
        state = status.task_status(SNAPSHOTS.root("step1-pass"), SLUG)
        self.assertEqual(state["metrics"]["revisions"], {"brief": 1, "prompt": 1, "plan": 1, "report": 3})
        self.assertEqual(state["metrics"]["correction_cycles"], {"total": 6, "by_step": {"step-1": 1}})  # 2 + 3 + 1 over all reports
        self.assertEqual(state["metrics"]["steps"], {"done": 1, "total": 2})

    def test_unparseable_timestamps_are_skipped_without_a_crash(self):
        ws = self.workspace("step1-pass")
        ws.stamp(TASK + "/prompt.r1.json", "garbage")
        metrics = status.task_status(ws.root, SLUG)["metrics"]
        self.assertTrue(all(isinstance(gap["seconds"], float) for gap in metrics["stage_seconds"]))
        self.assertNotIn("prompt.r1.json", [gap["to"] for gap in metrics["stage_seconds"]])

    def test_without_the_validator_artifacts_are_unchecked_but_placeholders_are_still_found(self):
        with mock.patch.object(vh, "Draft202012Validator", None):
            skeleton = status.task_status(SNAPSHOTS.root("brief-skeleton"), SLUG)
            self.assertFalse(skeleton["jsonschema"])
            self.assertEqual(skeleton["artifacts"]["brief"][0]["validation"], "unchecked")
            self.assertEqual(skeleton["next"]["situation"], "brief-unfinished")
            self.assertTrue(any("jsonschema is not installed" in note for note in skeleton["notes"]))
            self.assertIn("unchecked", status.format_status(skeleton))
            ready = status.task_status(SNAPSHOTS.root("plan-ready"), SLUG)
            self.assertEqual(ready["next"]["situation"], "plan-review")
            self.assertEqual({row["validation"] for stage in ready["artifacts"].values() for row in stage}, {"unchecked"})
            skeleton_report = status.task_status(SNAPSHOTS.root("report-skeleton"), SLUG)
            self.assertEqual(skeleton_report["next"]["situation"], "report-invalid")
            progress = status.task_status(SNAPSHOTS.root("step1-pass"), SLUG)
            self.assertEqual((progress["plan"]["done"], progress["next"]["step"]), (1, "step-2"))

    def test_the_status_is_json_serialisable_and_stable(self):
        for snapshot in ("empty", "brief-skeleton", "plan-ready", "active", "step1-fail", "done"):
            state = status.task_status(SNAPSHOTS.root(snapshot), SLUG)
            self.assertEqual(json.loads(json.dumps(state)), state, snapshot)
            self.assertEqual(state, status.task_status(SNAPSHOTS.root(snapshot), SLUG), snapshot)
            self.assertEqual(sorted(state), sorted([
                "task_id", "path", "exists", "phase", "jsonschema", "artifacts", "latest", "plan", "active_step", "blockers",
                "notes", "change", "metrics", "next"]))

    def test_the_status_never_writes(self):
        root = SNAPSHOTS.root("active")
        before = sorted((path.relative_to(root).as_posix(), path.stat().st_mtime_ns) for path in root.rglob("*") if path.is_file())
        status.task_status(root, SLUG)
        status.next_action(root, SLUG)
        status.list_tasks(root)
        after = sorted((path.relative_to(root).as_posix(), path.stat().st_mtime_ns) for path in root.rglob("*") if path.is_file())
        self.assertEqual(before, after)

    def test_malformed_plans_do_not_crash_the_report(self):
        ws = self.workspace("approved")
        ws.edit(PLAN, lambda d: d.update(revision="two"))
        state = status.task_status(ws.root, SLUG)
        self.assertEqual(state["next"]["situation"], "plan-approval-invalid")
        ws2 = self.workspace("approved")
        ws2.edit(PLAN, lambda d: d["payload"].update(steps="nothing"))
        self.assertEqual(status.task_status(ws2.root, SLUG)["next"]["situation"], "plan-approval-invalid")
        ws3 = self.workspace("approved")
        (ws3.task() / "plan.r1.approved.json").write_text("{not json", encoding="utf-8")
        self.assertEqual(status.task_status(ws3.root, SLUG)["next"]["situation"], "plan-approval-invalid")

    def test_format_duration(self):
        self.assertEqual([status.format_duration(value) for value in (0, 4, 59.6, 60, 125, 3600, 3725, 90000, -90)],
                         ["0s", "4s", "1m 00s", "1m 00s", "2m 05s", "1h 00m 00s", "1h 02m 05s", "1d 01h 00m", "-1m 30s"])


# --------------------------------------------------------------------------- list and CLI

@unittest.skipUnless(HAVE_JSONSCHEMA, "jsonschema is not installed")
class Commands(WorkspaceCase):
    def two_tasks(self):
        ws = self.workspace("step1-pass")
        skeleton = (SNAPSHOTS.root("brief-skeleton") / TASK / "brief.r1.json").read_text(encoding="utf-8")
        ws.write("WORKFLOW_HANDOFFS/second-task/brief.r1.json", skeleton)
        ws.edit("WORKFLOW_HANDOFFS/second-task/brief.r1.json", lambda d: d.update(task_id="second-task", handoff_id="second-task.brief.r1"))
        ws.write("WORKFLOW_HANDOFFS/README.txt", "not a task\n")
        ws.task(".hidden").mkdir()
        return ws

    def test_the_list_has_one_line_per_task(self):
        ws = self.two_tasks()
        tasks = status.list_tasks(ws.root)
        self.assertEqual([item["task_id"] for item in tasks], [SLUG, "second-task"])
        first, second = tasks
        self.assertEqual((first["phase"], first["plan_revision"], first["approved"], first["steps_done"], first["steps_total"],
                          first["active_step"], first["next_role"], first["next_step"]),
                         ("executing", 1, True, 1, 2, None, "Executor", "step-2"))
        self.assertEqual((second["phase"], second["plan_revision"], second["steps_total"], second["next_role"], second["next_situation"]),
                         ("brief", None, 0, "Promptizer", "brief-unfinished"))
        text = status.format_list(tasks)
        self.assertEqual(text.splitlines()[0].split(), ["TASK", "PHASE", "PLAN", "STEPS", "ACTIVE", "NEXT"])
        self.assertIn("export-report", text)
        self.assertIn("Executor (step-2)", text)
        self.assertEqual(status.list_tasks(self.workspace().root), [])
        self.assertIn("No task folders", status.format_list([]))

    def test_cli_status_without_a_slug_lists_the_tasks(self):
        ws = self.two_tasks()
        code, out, err = ws.cli("status")
        self.assertEqual(code, 0, err)
        self.assertIn("export-report", out)
        self.assertIn("second-task", out)
        code, out, _ = ws.cli("status", "--json")
        listing = json.loads(out)
        self.assertEqual([item["task_id"] for item in listing["tasks"]], [SLUG, "second-task"])
        self.assertEqual(listing["root"], str(ws.root))
        self.assertEqual(ws.cli("status")[0], 0)
        code, out, _ = self.workspace().cli("status")
        self.assertEqual(code, 0)
        self.assertIn("No task folders", out)

    def test_cli_status_of_a_task(self):
        root = SNAPSHOTS.root("step1-pass")
        code, out, err = wf_cli(root, "status", SLUG)
        self.assertEqual(code, 0, err)
        for expected in ("Task export-report - executing", "Artifacts", "brief   r1", "plan    r1 approved", "step-1 r3", "PASS",
                         "Plan plan.r1.approved.json - revision 1, approved, 1/2 step(s) done", "step-1  PASS", "cycles 1",
                         "step-2  pending", "Active step: none", "Blockers: none", "Change path: no change record", "Metrics:",
                         "steps done: 1/2", "Next: Executor [step-ready]", "wf next export-report"):
            self.assertIn(expected, out)
        code, out, _ = wf_cli(root, "status", SLUG, "--json")
        self.assertEqual(code, 0)
        self.assertEqual(json.loads(out), status.task_status(root, SLUG))

    def test_cli_status_of_an_unknown_task_is_blocked(self):
        ws = self.two_tasks()
        code, out, err = ws.cli("status", "nothing-here")
        self.assertEqual(code, 2)
        self.assertIn("no task 'nothing-here'", err)
        self.assertIn("known tasks: export-report, second-task", err)
        self.assertEqual(ws.cli("status", "../escape")[0], 2)

    def test_cli_next_prints_who_what_and_the_text_to_paste(self):
        root = SNAPSHOTS.root("approved")
        code, out, err = wf_cli(root, "next", SLUG)
        self.assertEqual(code, 0, err)
        self.assertIn("Task export-report - next: Executor [step-ready]", out)
        self.assertIn("Commands:", out)
        self.assertIn("step start %s step-1" % PLAN, out)
        self.assertIn("Copy-paste text for the Executor", out)
        self.assertIn("Artifact: %s | task_id=%s | handoff_id=%s.plan.r1.approved | revision=1 | step=step-1" % (PLAN, SLUG, SLUG), out)
        code, out, _ = wf_cli(root, "next", SLUG, "--json")
        self.assertEqual(code, 0)
        self.assertEqual(json.loads(out), status.next_action(root, SLUG))
        code, out, _ = wf_cli(SNAPSHOTS.root("plan-ready"), "next", SLUG)
        self.assertIn("next: HUMAN [plan-review]", out)
        self.assertNotIn("Copy-paste", out)
        self.assertIn("approve %s/plan.r1.json" % TASK, out)
        code, out, _ = wf_cli(SNAPSHOTS.root("empty"), "next", "brand-new")
        self.assertEqual(code, 0)
        self.assertIn("next: Promptizer [start]", out)
        self.assertEqual(wf_cli(SNAPSHOTS.root("empty"), "next", "bad slug")[0], 2)
        self.assertEqual(wf_cli(SNAPSHOTS.root("empty"), "next", "../escape")[0], 2)


def wf_cli(root, *argv):
    out, err = io.StringIO(), io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
        code = wf.main([str(item) for item in argv] + ["--root", str(root)])
    return code, out.getvalue(), err.getvalue()


if __name__ == "__main__":
    unittest.main()
