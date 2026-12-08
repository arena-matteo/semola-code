"""Tests for validate_handoff.py (schema 1.0 legacy behaviour + schema 2.0 rules)."""
from __future__ import annotations

import contextlib
import copy
import io
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SKILL = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SKILL))

try:
    import jsonschema  # noqa: F401
    HAVE_JSONSCHEMA = True
except ImportError:  # pragma: no cover
    HAVE_JSONSCHEMA = False

import validate_handoff as vh  # noqa: E402  (importing must never exit, even without jsonschema)
from wflib.common import sha256_file  # noqa: E402
from wflib.digest import plan_digest  # noqa: E402

CHECK = {"kind": "command", "instruction": "run-tests", "expected_result": "ok"}
PRODUCERS = {"brief": ("Promptizer", "Prompter"), "prompt": ("Prompter", "Planner"),
             "plan": ("Planner", "Executor"), "report": ("Executor", "User")}


def envelope(stage: str, version: str = "1.0", **over) -> dict:
    producer, consumer = PRODUCERS[stage]
    payloads = {
        "brief": {"summary": "s"},
        "prompt": {"implementation_prompt": "p", "done_when": "d"},
        "plan": {"summary": "s", "decision_record": None, "steps": [
            {"id": "step-1", "action": "a", "paths": ["src/a.py"], "depends_on": [], "acceptance_refs": ["AC1"],
             "verification": dict(CHECK)}]},
        "report": {"plan_ref": "P", "step_id": "step-1", "status": "PASS", "changed_paths": ["src/a.py"],
                   "results": [{"criterion_ref": "AC1", "status": "PASS", "evidence": "ok"}], "next_step": None},
    }
    if stage == "report" and version == "2.0":
        payloads["report"]["correction_cycles"] = 0
    doc = {
        "schema_version": version, "task_id": "t1", "handoff_id": f"t1.{stage}.r1", "revision": 1,
        "created_at": "2026-10-15T10:00:00Z", "stage": stage, "producer": producer, "consumer": consumer,
        "predecessor": None,
        "intent": {"objective": "Do X", "task_class": "small_change"},
        "scope": {"allowed_paths": ["src"], "exclusions": [], "constraints": []},
        "context": {"facts": [], "assumptions": [], "blocking_unknowns": []},
        "artifacts": [],
        "acceptance_criteria": [{"id": "AC1", "condition": "c", "verification": dict(CHECK)}],
        "approval": {"status": "pending", "evidence": None},
        "payload": payloads[stage], "next_action": "n",
    }
    if stage == "report":
        doc["artifacts"] = [{"id": "P", "path": "WORKFLOW_HANDOFFS/t1/plan.r1.approved.json", "purpose": "plan", "sha256": "a" * 64}]
    doc.update(over)
    return doc


def approved(draft: dict) -> dict:
    snapshot = copy.deepcopy(draft)
    snapshot["handoff_id"] = draft["task_id"] + ".plan.r1.approved"
    evidence = {"source_ref": "chat#1", "statement": "Approved r1", "approved_revision": draft["revision"]}
    if draft["schema_version"] == "2.0":
        evidence["approved_sha256"] = plan_digest(snapshot)
    snapshot["approval"] = {"status": "approved", "evidence": evidence}
    return snapshot


def run_cli(*argv):
    out, err = io.StringIO(), io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
        code = vh.main([str(a) for a in argv])
    return code, out.getvalue(), err.getvalue()


def write(root: Path, rel: str, doc) -> Path:
    path = root / rel
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(doc if isinstance(doc, str) else json.dumps(doc, indent=2), encoding="utf-8")
    return path


class NoJsonschema(unittest.TestCase):
    def test_import_never_exits_and_cli_reports_blocked(self):
        code = (
            "import sys; sys.modules['jsonschema'] = None; sys.path.insert(0, r'%s'); "
            "import validate_handoff as v; print('imported'); "
            "raise SystemExit(v.main([r'%s']))" % (SKILL, SKILL / "handoff.example.json")
        )
        done = subprocess.run([sys.executable, "-c", code], stdout=subprocess.PIPE, stderr=subprocess.PIPE, universal_newlines=True)
        self.assertEqual(done.returncode, 2, done.stderr)
        self.assertEqual(done.stdout.strip(), "imported")
        self.assertIn("BLOCKED: jsonschema >=4.23.0 is required for handoff validation.", done.stderr)


@unittest.skipUnless(HAVE_JSONSCHEMA, "jsonschema is not installed")
class Legacy10(unittest.TestCase):
    def errors(self, doc):
        return vh.validate_handoff(doc, vh.schema_for(doc))

    def test_valid_envelopes(self):
        for stage in PRODUCERS:
            self.assertEqual(self.errors(envelope(stage)), [], stage)

    def test_mutation_matrix(self):
        def drop(key):
            return lambda d: d.pop(key)

        def setpath(*path, value):
            def mutate(d):
                node = d
                for key in path[:-1]:
                    node = node[key]
                node[path[-1]] = value
            return mutate

        plan_two_steps = lambda d: d["payload"]["steps"].append(  # noqa: E731
            {"id": "step-2", "action": "b", "paths": ["src/b.py"], "depends_on": ["step-9"], "acceptance_refs": ["AC1"], "verification": dict(CHECK)})
        cases = [
            ("missing intent", "brief", drop("intent"), "'intent' is a required property"),
            ("extra property", "brief", setpath("foo", value=1), "Additional properties"),
            ("bad stage", "brief", setpath("stage", value="nope"), "is not one of"),
            ("wrong version", "brief", setpath("schema_version", value="3.0"), "'1.0' was expected"),
            ("duplicate artifacts", "brief", setpath("artifacts", value=[
                {"id": "A", "path": "a", "purpose": "p"}, {"id": "A", "path": "b", "purpose": "p"}]), "artifacts: duplicate IDs"),
            ("fact unknown artifact", "brief", setpath("context", "facts", value=[
                {"id": "F1", "statement": "s", "source_ref": "Z", "locator": "l"}]), "unknown artifact Z"),
            ("approved brief", "brief", setpath("approval", value={"status": "approved", "evidence": {
                "source_ref": "x", "statement": "y", "approved_revision": 1}}), "Only a plan can carry execution approval"),
            ("approval revision mismatch", "plan", setpath("approval", value={"status": "approved", "evidence": {
                "source_ref": "x", "statement": "y", "approved_revision": 7}}), "does not refer to the current plan revision"),
            ("dependency on unknown step", "plan", plan_two_steps, "dependencies must reference earlier steps"),
            ("unknown criterion", "plan", setpath("payload", "steps", 0, "acceptance_refs", value=["AC9"]), "unknown acceptance criterion"),
            ("path outside scope", "plan", setpath("payload", "steps", 0, "paths", value=["other/a.py"]), "path outside allowed scope"),
            ("uncovered criterion", "plan", lambda d: d["acceptance_criteria"].append(
                {"id": "AC2", "condition": "c", "verification": dict(CHECK)}), "must cover every acceptance criterion"),
            ("unknown decision record", "plan", setpath("payload", "decision_record", value="NOPE"), "unknown decision-record artifact"),
            ("report unknown plan ref", "report", setpath("payload", "plan_ref", value="Z"), "unknown plan artifact"),
            ("report without plan digest", "report", lambda d: d["artifacts"][0].pop("sha256"), "requires the approved plan artifact digest"),
            ("report path outside scope", "report", setpath("payload", "changed_paths", value=["other/x"]), "Report path outside allowed scope"),
            ("report duplicate results", "report", lambda d: d["payload"]["results"].append(dict(d["payload"]["results"][0])), "duplicate criterion results"),
            ("report unknown criterion", "report", setpath("payload", "results", 0, "criterion_ref", value="AC9"), "unknown acceptance criterion"),
            ("PASS with non-PASS result", "report", setpath("payload", "results", 0, "status", value="FAIL"), "PASS report contains a non-PASS result"),
            ("BLOCKED with next step", "report", lambda d: d["payload"].update(status="BLOCKED", next_step="step-2"), "cannot advance"),
        ]
        for name, stage, mutate, expected in cases:
            doc = envelope(stage)
            mutate(doc)
            found = self.errors(doc)
            self.assertTrue(any(expected in error for error in found), f"{name}: {found}")

    def test_sloppy_timestamps_are_warnings_not_errors(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for value in ("2026-10-15T10:00:00", "2026-10-15", "not-a-date", "TBD"):
                path = write(root, "d.json", envelope("brief", created_at=value))
                code, out, err = run_cli(path)
                self.assertEqual(code, 0, (value, out, err))
                self.assertIn("WARNING: created_at", err)
                self.assertTrue(out.startswith("PASS:"))
                code, out, _ = run_cli(path, "--strict")
                self.assertEqual(code, 1, value)
                self.assertIn("strict: created_at", out)

    def test_cli_output_for_a_valid_document(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = write(Path(tmp), "d.json", envelope("brief"))
            code, out, err = run_cli(path)
        lines = out.splitlines()
        self.assertEqual(code, 0)
        self.assertEqual(err, "")
        self.assertEqual(lines[0], "PASS: structure and references valid; human approval authenticity must be checked separately.")
        self.assertEqual(lines[1], "task_id=t1 handoff_id=t1.brief.r1 revision=1")
        self.assertRegex(lines[2], r"^sha256=[0-9a-f]{64}$")

    def test_exit_codes(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            self.assertEqual(run_cli(root / "missing.json")[0], 2)
            self.assertEqual(run_cli(write(root, "bad.json", "{not json"))[0], 2)
            self.assertEqual(run_cli(write(root, "list.json", "[1,2]"))[0], 1)
            code, out, _ = run_cli(write(root, "v3.json", envelope("brief", schema_version="3.0")))
            self.assertEqual(code, 1)
            self.assertIn("supported versions are 1.0, 2.0", out)

    def test_legacy_approval_gets_a_note_only_when_execution_is_gated(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = write(Path(tmp), "plan.r1.approved.json", approved(envelope("plan")))
            code, _, err = run_cli(path)
            self.assertEqual((code, err), (0, ""))
            code, _, err = run_cli(path, "--require-approved-plan")
            self.assertEqual(code, 0)
            self.assertIn("legacy approval", err)
            self.assertEqual(run_cli(path, "--require-approved-plan", "--strict")[0], 1)

    def test_require_approved_plan_rejects_pending_and_blocked_plans(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            code, out, _ = run_cli(write(root, "p.json", envelope("plan")), "--require-approved-plan")
            self.assertEqual(code, 1)
            self.assertIn("explicitly approved plan", out)
            blocked = approved(envelope("plan"))
            blocked["context"]["blocking_unknowns"] = ["unknown"]
            code, out, _ = run_cli(write(root, "b.json", blocked), "--require-approved-plan")
            self.assertEqual(code, 1)
            self.assertIn("unresolved questions", out)


@unittest.skipUnless(HAVE_JSONSCHEMA, "jsonschema is not installed")
class Schema20(unittest.TestCase):
    def errors(self, doc):
        return vh.validate_handoff(doc, vh.schema_for(doc))

    def test_valid_envelopes(self):
        for stage in PRODUCERS:
            self.assertEqual(self.errors(envelope(stage, "2.0")), [], stage)
        self.assertEqual(self.errors(approved(envelope("plan", "2.0"))), [])

    def test_shipped_examples_validate(self):
        for name in ("handoff.example.json", "handoff.example.v2.json"):
            code, out, err = run_cli(SKILL / name)
            self.assertEqual(code, 0, (name, out, err))

    def test_timestamps_are_strict_rfc3339(self):
        for bad in ("2026-10-15T10:00:00", "2026-10-15", "not-a-date", "2026-13-45T99:99:99Z"):
            found = self.errors(envelope("brief", "2.0", created_at=bad))
            self.assertTrue(any(error.startswith("created_at") for error in found), (bad, found))
        self.assertEqual(self.errors(envelope("brief", "2.0", created_at="2026-10-15T10:00:00.5+02:00")), [])

    def test_unresolved_placeholders_are_rejected_only_in_2_0(self):
        doc = envelope("brief", "2.0")
        doc["payload"]["summary"] = "<FILL: describe the request>"
        found = self.errors(doc)
        self.assertEqual(len(found), 1)
        self.assertIn("payload.summary: unresolved placeholder", found[0])
        legacy = envelope("brief")
        legacy["payload"]["summary"] = "<FILL: describe the request>"
        self.assertEqual(self.errors(legacy), [])

    def test_approval_is_bound_to_the_plan_content(self):
        snapshot = approved(envelope("plan", "2.0"))
        self.assertEqual(self.errors(snapshot), [])
        tampered = copy.deepcopy(snapshot)
        tampered["payload"]["steps"][0]["action"] = "something the human never reviewed"
        self.assertIn("Approval is not bound to this plan content (approved_sha256 mismatch)", self.errors(tampered))
        retimed = copy.deepcopy(snapshot)
        retimed["created_at"] = "2030-01-01T00:00:00Z"
        retimed["handoff_id"] = "t1.plan.r1.other"
        self.assertEqual(self.errors(retimed), [], "volatile fields do not matter")
        missing = copy.deepcopy(snapshot)
        del missing["approval"]["evidence"]["approved_sha256"]
        self.assertTrue(self.errors(missing))

    def test_batch_rules(self):
        def three_step_plan(**execution):
            doc = envelope("plan", "2.0")
            doc["acceptance_criteria"] = [{"id": f"AC{i}", "condition": "c", "verification": dict(CHECK)} for i in (1, 2, 3)]
            doc["payload"]["steps"] = [
                {"id": f"step-{i}", "action": "a", "paths": [f"src/{i}.py"], "depends_on": [], "acceptance_refs": [f"AC{i}"],
                 "verification": dict(CHECK)} for i in (1, 2, 3)]
            doc["payload"]["risk"] = {"level": "LOW", "triggers": []}
            doc["payload"]["execution"] = {"mode": "batch", "steps": ["step-1", "step-2"]}
            doc["payload"]["execution"].update(execution)
            return doc

        self.assertEqual(self.errors(three_step_plan()), [])
        self.assertEqual(self.errors(three_step_plan(steps=["step-2", "step-3"])), [])
        self.assertTrue(any("contiguous" in e for e in self.errors(three_step_plan(steps=["step-1", "step-3"]))))
        self.assertTrue(any("contiguous" in e for e in self.errors(three_step_plan(steps=["step-2", "step-1"]))))
        self.assertTrue(any("unknown steps" in e for e in self.errors(three_step_plan(steps=["step-1", "step-9"]))))
        self.assertTrue(self.errors(three_step_plan(steps=["step-1"])), "a batch needs at least two steps")
        self.assertTrue(self.errors(three_step_plan(steps=["step-%d" % i for i in range(1, 7)])), "at most five steps")
        medium = three_step_plan()
        medium["payload"]["risk"]["level"] = "MEDIUM"
        self.assertTrue(any("risk.level LOW" in e for e in self.errors(medium)))
        no_risk = three_step_plan()
        del no_risk["payload"]["risk"]
        self.assertTrue(any("risk.level LOW" in e for e in self.errors(no_risk)))
        change_path = three_step_plan()
        change_path["artifacts"].append({"id": "CR", "path": "WORKFLOW_HANDOFFS/t1/change/change-record.r2.json", "purpose": "record"})
        self.assertTrue(any("change path" in e for e in self.errors(change_path)))
        single = three_step_plan()
        single["payload"]["execution"] = {"mode": "single_step"}
        self.assertEqual(self.errors(single), [])

    def test_check_match_and_change_payload(self):
        doc = envelope("plan", "2.0")
        doc["payload"]["steps"][0]["verification"]["match"] = {"exit_code": 0, "regex": "passed"}
        self.assertEqual(self.errors(doc), [])
        doc["payload"]["steps"][0]["verification"]["match"] = {}
        self.assertTrue(self.errors(doc))
        brief = envelope("brief", "2.0")
        brief["payload"]["change"] = {"kind": "fix", "baseline_plan": {"path": "WORKFLOW_HANDOFFS/t1/plan.r1.approved.json", "revision": 1},
                                      "trigger": "found while testing"}
        self.assertEqual(self.errors(brief), [])
        brief["payload"]["change"]["kind"] = "other"
        self.assertTrue(self.errors(brief))

    def test_report_requires_correction_cycles_in_2_0(self):
        doc = envelope("report", "2.0")
        del doc["payload"]["correction_cycles"]
        self.assertTrue(any("correction_cycles" in e for e in self.errors(doc)))
        doc["payload"]["correction_cycles"] = 6
        self.assertTrue(self.errors(doc))


@unittest.skipUnless(HAVE_JSONSCHEMA, "jsonschema is not installed")
class CheckFiles(unittest.TestCase):
    """--check-files on a real chain (brief 1.0 -> prompt 2.0 -> plan 2.0 -> report 2.0), mixing schema versions."""

    def build(self, root: Path, plan_version: str = "2.0"):
        (root / "src").mkdir(exist_ok=True)
        (root / "src" / "a.py").write_text("print('a')\n", encoding="utf-8")
        base = "WORKFLOW_HANDOFFS/t1"
        brief = envelope("brief")
        brief["artifacts"] = [{"id": "A1", "path": "src/a.py", "purpose": "source", "sha256": sha256_file(root / "src" / "a.py")}]
        brief_path = write(root, f"{base}/brief.r1.json", brief)

        def link(path: Path, doc: dict) -> dict:
            return {"path": path.relative_to(root).as_posix(), "handoff_id": doc["handoff_id"], "revision": doc["revision"], "sha256": sha256_file(path)}

        prompt = envelope("prompt", "2.0", predecessor=link(brief_path, brief))
        prompt_path = write(root, f"{base}/prompt.r1.json", prompt)
        plan = envelope("plan", plan_version, predecessor=link(prompt_path, prompt))
        draft_path = write(root, f"{base}/plan.r1.json", plan)
        snapshot = approved(plan)
        snapshot_path = write(root, f"{base}/plan.r1.approved.json", snapshot)
        report = envelope("report", "2.0", predecessor=link(snapshot_path, snapshot))
        report["artifacts"] = [{"id": "P", "path": f"{base}/plan.r1.approved.json", "purpose": "plan", "sha256": sha256_file(snapshot_path)}]
        report_path = write(root, f"{base}/report.step-1.r1.json", report)
        return {"brief": brief_path, "prompt": prompt_path, "draft": draft_path, "plan": snapshot_path, "report": report_path,
                "snapshot": snapshot, "reportdoc": report}

    def check(self, root, path, *flags):
        return run_cli(path, "--root", root, "--check-files", *flags)

    def test_whole_mixed_version_chain_passes(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            files = self.build(root)
            for key in ("brief", "prompt", "draft", "report"):
                code, out, err = self.check(root, files[key])
                self.assertEqual(code, 0, (key, out, err))
            code, out, err = self.check(root, files["plan"], "--require-approved-plan")
            self.assertEqual(code, 0, (out, err))
            self.assertIn("schema=2.0", out.splitlines()[1])

    def test_legacy_plan_chain_still_works(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            files = self.build(root, plan_version="1.0")
            code, out, err = self.check(root, files["plan"], "--require-approved-plan")
            self.assertEqual(code, 0, (out, err))
            code, out, err = self.check(root, files["report"])
            self.assertEqual(code, 0, (out, err))

    def test_stale_artifact_and_predecessor_digest_are_detected(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            files = self.build(root)
            (root / "src" / "a.py").write_text("print('changed')\n", encoding="utf-8")
            code, out, _ = self.check(root, files["brief"])
            self.assertEqual(code, 1)
            self.assertIn("Stale artifact: src/a.py", out)
            files["prompt"].write_text(files["prompt"].read_text(encoding="utf-8") + "\n", encoding="utf-8")
            code, out, _ = self.check(root, files["draft"])
            self.assertEqual(code, 1)
            self.assertIn("Predecessor digest mismatch", out)

    def test_snapshot_must_match_the_reviewed_draft(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            files = self.build(root)
            draft = json.loads(files["draft"].read_text(encoding="utf-8"))
            draft["payload"]["steps"][0]["action"] = "the draft the human actually read"
            files["draft"].write_text(json.dumps(draft, indent=2), encoding="utf-8")
            code, out, _ = self.check(root, files["plan"], "--require-approved-plan")
            self.assertEqual(code, 1)
            self.assertIn("differs from the reviewed draft plan.r1.json", out)

    def test_report_is_checked_against_its_plan(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            files = self.build(root)
            report = copy.deepcopy(files["reportdoc"])
            report["payload"]["changed_paths"] = ["src/other.py"]
            path = write(root, "WORKFLOW_HANDOFFS/t1/report.step-1.r2.json", report)
            code, out, _ = self.check(root, path)
            self.assertEqual(code, 1)
            self.assertIn("outside the executed step", out)

    def test_evidence_ref_files_are_verified_in_2_0_reports(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            files = self.build(root)
            evidence = write(root, "WORKFLOW_HANDOFFS/t1/evidence/step-1.AC1.r1.json", {"exit_code": 0})
            report = copy.deepcopy(files["reportdoc"])
            report["payload"]["results"][0]["evidence_ref"] = {"path": "WORKFLOW_HANDOFFS/t1/evidence/step-1.AC1.r1.json", "sha256": sha256_file(evidence)}
            path = write(root, "WORKFLOW_HANDOFFS/t1/report.step-1.r2.json", report)
            self.assertEqual(self.check(root, path)[0], 0)
            evidence.write_text('{"exit_code": 1}', encoding="utf-8")
            code, out, _ = self.check(root, path)
            self.assertEqual(code, 1)
            self.assertIn("Stale evidence file", out)
            evidence.unlink()
            self.assertIn("Missing evidence file", self.check(root, path)[1])

    def test_paths_escaping_the_workspace_are_blocked(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            doc = envelope("brief")
            doc["artifacts"] = [{"id": "A1", "path": "sub/../../outside.txt", "purpose": "x"}]
            # the schema forbids '..' segments, so this is a structural failure before any file access
            self.assertEqual(run_cli(write(root, "d.json", doc), "--root", root, "--check-files")[0], 1)
            self.assertIn("Path escapes workspace", _escape_message(root))


def _escape_message(root: Path) -> str:
    try:
        vh.workspace_path(root, "sub/../../outside.txt")
    except ValueError as error:
        return str(error)
    return ""


if __name__ == "__main__":
    unittest.main()
