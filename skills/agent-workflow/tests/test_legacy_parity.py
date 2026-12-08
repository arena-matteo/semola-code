"""Legacy parity: the v1.5.2 scripts (history/legacy-1.5.2.zip) and the current ones must agree.

Compared behaviour: validator errors (in-process, ~1000 mutated schema-1.0 documents + file checks + CLI output),
certifier verdict and gate details on the change-assurance scenarios, and the state/audit CLIs.
The only intended differences are the documented v2.0.0 fixes; they are asserted separately in the other test files.
"""
from __future__ import annotations

import copy
import importlib.util
import json
import os
import re
import subprocess
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
SKILL = HERE.parent
SKILLS = SKILL.parent
ROOT = SKILLS.parent
ZIP = ROOT / "history" / "legacy-1.5.2.zip"
sys.path.insert(0, str(SKILL))
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(SKILLS / "change-assurance"))

try:
    import jsonschema  # noqa: F401
    HAVE_JSONSCHEMA = True
except ImportError:  # pragma: no cover
    HAVE_JSONSCHEMA = False

import certify_change as new_certifier  # noqa: E402
import validate_handoff as new_validator  # noqa: E402
from test_validate_handoff import PRODUCERS, approved, envelope, run_cli, write  # noqa: E402

TS = re.compile(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z")


def load_module(name: str, path: Path):
    spec = importlib.util.spec_from_file_location(name, str(path))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def walk(node, path=()):
    if isinstance(node, dict):
        for key, value in node.items():
            yield path + (key,)
            yield from walk(value, path + (key,))
    elif isinstance(node, list):
        for index, value in enumerate(node):
            yield path + (index,)
            yield from walk(value, path + (index,))


def mutate(doc, path, mode):
    clone = copy.deepcopy(doc)
    parent = clone
    for key in path[:-1]:
        parent = parent[key]
    last = path[-1]
    if mode == "drop":
        if isinstance(parent, list):
            parent.pop(last)
        else:
            del parent[last]
    else:
        parent[last] = None if mode == "null" else 12345
    return clone


@unittest.skipUnless(ZIP.is_file(), "history/legacy-1.5.2.zip is not part of this layout")
class LegacyParity(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls._tmp = tempfile.TemporaryDirectory()
        with zipfile.ZipFile(ZIP) as archive:
            archive.extractall(cls._tmp.name)
        cls.old = Path(cls._tmp.name)

    @classmethod
    def tearDownClass(cls):
        cls._tmp.cleanup()


@unittest.skipUnless(HAVE_JSONSCHEMA and ZIP.is_file(), "needs jsonschema and the legacy archive")
class ValidatorParity(LegacyParity):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.old_validator = load_module("legacy_validate_handoff", cls.old / "skills/agent-workflow/validate_handoff.py")
        cls.old_schema = json.loads((cls.old / "skills/agent-workflow/handoff.schema.json").read_text(encoding="utf-8-sig"))

    def outcome(self, fn, doc):
        try:
            return ("ok", fn(doc))
        except Exception as error:  # noqa: BLE001 - parity must include crashes
            return ("raised", type(error).__name__)

    def test_frozen_schema_is_byte_identical(self):
        self.assertEqual((SKILL / "handoff.schema.json").read_bytes(), (self.old / "skills/agent-workflow/handoff.schema.json").read_bytes())
        self.assertEqual((SKILL / "handoff.example.json").read_bytes(), (self.old / "skills/agent-workflow/handoff.example.json").read_bytes())

    def test_schema_1_0_documents_get_identical_errors(self):
        checked = 0
        for stage in PRODUCERS:
            base = envelope(stage)
            self.assertEqual(self.old_validator.validate_handoff(base, self.old_schema), [])
            docs = [("base", base)]
            if stage == "plan":
                docs.append(("approved", approved(base)))
            for label, doc in docs:
                for path in walk(doc):
                    for mode in ("drop", "null", "number"):
                        candidate = mutate(doc, path, mode)
                        legacy = self.outcome(lambda d: self.old_validator.validate_handoff(d, self.old_schema), candidate)
                        current = self.outcome(lambda d: new_validator.validate_handoff(d, new_validator.schema_for(d)), candidate)
                        self.assertEqual(legacy, current, f"{stage}/{label}: {mode} {path}")
                        checked += 1
        self.assertGreater(checked, 600)

    def test_file_checks_are_identical(self):
        from test_validate_handoff import CheckFiles

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            files = CheckFiles().build(root, plan_version="1.0")
            # an all-1.0 chain: rewrite the 2.0 prompt/report as 1.0
            for key in ("prompt", "report"):
                doc = json.loads(files[key].read_text(encoding="utf-8"))
                doc["schema_version"] = "1.0"
                doc["payload"].pop("correction_cycles", None)
                files[key].write_text(json.dumps(doc, indent=2), encoding="utf-8")
            scenarios = [("clean", None), ("stale-source", lambda: (root / "src" / "a.py").write_text("changed\n", encoding="utf-8"))]
            for label, action in scenarios:
                if action:
                    action()
                for key in ("brief", "prompt", "draft", "plan", "report"):
                    document = json.loads(files[key].read_text(encoding="utf-8"))
                    legacy = self.outcome(lambda d: self.old_validator.check_files(d, root, self.old_schema), document)
                    current = self.outcome(lambda d: new_validator.check_file_refs(d, root, new_validator.schema_for(d), files[key]), document)
                    self.assertEqual(legacy, current, f"{label}/{key}")

    def test_cli_output_and_exit_codes_are_identical(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            cases = {
                "example": SKILL / "handoff.example.json",
                "valid-plan": write(root, "plan.json", envelope("plan")),
                "approved-plan": write(root, "approved.json", approved(envelope("plan"))),
                "invalid": write(root, "invalid.json", dict(envelope("brief"), stage="nope")),
                "not-json": write(root, "bad.json", "{oops"),
                "list": write(root, "list.json", "[1]"),
                "missing": root / "missing.json",
            }
            for label, path in cases.items():
                for flags in ((), ("--require-approved-plan",), ("--check-files",)):
                    old = subprocess.run([sys.executable, str(self.old / "skills/agent-workflow/validate_handoff.py"), str(path), "--root", str(root), *flags],
                                         stdout=subprocess.PIPE, stderr=subprocess.PIPE, universal_newlines=True)
                    new = subprocess.run([sys.executable, str(SKILL / "validate_handoff.py"), str(path), "--root", str(root), *flags],
                                         stdout=subprocess.PIPE, stderr=subprocess.PIPE, universal_newlines=True)
                    self.assertEqual((old.returncode, old.stdout), (new.returncode, new.stdout), f"{label} {flags}")
                    extra = [line for line in new.stderr.splitlines() if not line.startswith("WARNING:")]
                    self.assertEqual(old.stderr.splitlines(), extra, f"{label} {flags}")


@unittest.skipUnless(ZIP.is_file(), "history/legacy-1.5.2.zip is not part of this layout")
class CertifierParity(LegacyParity):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.old_certifier = load_module("legacy_certify_change", cls.old / "skills/change-assurance/certify_change.py")
        import test_certify_change as scenarios  # the existing scenario fixtures
        cls.scenarios = scenarios

    def run_both(self, docs):
        results = []
        for module in (self.old_certifier, new_certifier):
            with tempfile.TemporaryDirectory() as tmp:
                root = Path(tmp)
                for relative, document in docs.items():
                    target = root / relative
                    target.parent.mkdir(parents=True, exist_ok=True)
                    target.write_text(document if isinstance(document, str) else json.dumps(document), encoding="utf-8")
                s = self.scenarios
                try:
                    certificate = module.certify(root / s.RECORD, root, root / s.BASE)
                    gates = json.loads(re.sub(r"tmp[0-9a-z_]{8}", "<tmp>", json.dumps(certificate["gates"])))
                    results.append(("ok", certificate["verdict"], gates, certificate["metrics"]))
                except module.Blocked as error:
                    results.append(("blocked", re.sub(r"tmp[0-9a-z_]{8}", "<tmp>", str(error))))
        return results

    def test_verdicts_and_gate_details_are_identical(self):
        s = self.scenarios
        base, new_plan, record = s.BASE, s.NEW_PLAN, s.RECORD

        def change(fn):
            docs = s.make_documents()
            fn(docs)
            return docs

        post = f"{base}/change/runs/post.r1.json"
        baseline = f"{base}/change/runs/baseline.r1.json"
        scenarios = {
            "clean": lambda d: None,
            "regression": lambda d: d[post]["tests"][1].update(status="FAIL"),
            "removed check": lambda d: d[post]["tests"].pop(2),
            "removed check declared": lambda d: (d[post]["tests"].pop(2), d[record]["regression"].update(allowed_removals=[{"check_id": "t3", "reason": "obsolete"}])),
            "undeclared plan change": lambda d: d[new_plan]["payload"]["steps"][-2].update(action="rewritten"),
            "dropped criterion": lambda d: d[new_plan].update(acceptance_criteria=[c for c in d[new_plan]["acceptance_criteria"] if c["id"] != "AC2"]),
            "missing reverification": lambda d: d[record].update(reverification=[]),
            "undeclared reopen": lambda d: d[record].update(replan=[r for r in d[record]["replan"] if r["step_id"] != "S1"]),
            "baseline after change": lambda d: d[f"{base}/report.C1-BASE.r1.json"].update(created_at="2026-01-02T10:15:00Z"),
            "blast radius": lambda d: d[f"{base}/report.C2-CHANGE.r1.json"]["payload"]["changed_paths"].append("src/billing/rates.py"),
            "uncovered scope": lambda d: d[record]["regression"].update(coverage_map=[]),
            "uncovered scope waived": lambda d: d[record]["regression"].update(coverage_map=[], coverage_waivers=[{"path": "src/orders", "reason": "legacy"}]),
            "no contingencies statement": lambda d: d[new_plan]["payload"].update(decision_record="No statement."),
            "contingencies deviations": lambda d: d[new_plan]["payload"].update(decision_record="Contingencies: K1..K12 with deviations: K6 waived."),
            "unapproved plan": lambda d: d[new_plan].update(approval={"status": "pending", "evidence": None}),
            "dirty baseline": lambda d: d[baseline]["tests"][0].update(status="FAIL"),
            "missing post run": lambda d: d.pop(post),
            "missing old plan": lambda d: d.pop(f"{base}/plan.r1.approved.json"),
            "bad record version": lambda d: d[record].update(record_version="0.9"),
            "bad kind": lambda d: d[record].update(kind="nonsense"),
        }
        for label, fn in scenarios.items():
            legacy, current = self.run_both(change(fn))
            if label == "bad record version":
                # message text of G1 changed on purpose (expected 1.0 or 1.1); the verdict must not
                self.assertEqual(legacy[:2], current[:2], label)
                continue
            self.assertEqual(legacy, current, label)

    def test_third_revision_scenarios_are_identical(self):
        s = self.scenarios
        for status in ("PASS", "FAIL"):
            docs = s.make_documents()
            record3 = s.CertifyChange("test_clean_change_is_certified").third_revision(docs, status)
            outcomes = []
            for module in (self.old_certifier, new_certifier):
                with tempfile.TemporaryDirectory() as tmp:
                    root = Path(tmp)
                    for relative, document in docs.items():
                        target = root / relative
                        target.parent.mkdir(parents=True, exist_ok=True)
                        target.write_text(document if isinstance(document, str) else json.dumps(document), encoding="utf-8")
                    certificate = module.certify(root / record3, root, root / s.BASE)
                    outcomes.append((certificate["verdict"], certificate["gates"]))
            self.assertEqual(outcomes[0], outcomes[1], status)


@unittest.skipUnless(ZIP.is_file(), "history/legacy-1.5.2.zip is not part of this layout")
class StateAndAuditParity(LegacyParity):
    def run_script(self, script: Path, cwd: Path, *args):
        env = dict(os.environ, PYTHONUTF8="1", PYTHONIOENCODING="utf-8")  # the legacy scripts need UTF-8 mode on Windows
        done = subprocess.run([sys.executable, "-W", "ignore", str(script), *args], cwd=str(cwd), env=env,
                              stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        return done.returncode, TS.sub("TS", done.stdout.decode("utf-8")), TS.sub("TS", done.stderr.decode("utf-8"))

    def normalised(self, path: Path) -> str:
        return TS.sub("TS", path.read_text(encoding="utf-8"))

    def test_state_cli_flow(self):
        flow = [
            ("t1", "phase_start", "intake", "Promptizer", "Classify the request"),
            ("t1", "phase_complete", "intake", "complete", "e" * 150),
            ("t1", "phase_start", "planning", "Planner"),
            ("t1", "approval", "prompt", "alice", "Looks good, proceed", "1"),
            ("t1", "blocker", "Missing dependency", "Install it"),
            ("t1", "checkpoint", "c1", "first checkpoint", "a.py", "b.py"),
        ]
        results = []
        for script in (self.old / "skills/agent-workflow/workflow_state.py", SKILL / "workflow_state.py"):
            with tempfile.TemporaryDirectory() as tmp:
                cwd = Path(tmp)
                outputs = [self.run_script(script, cwd, *args) for args in flow]
                state = self.normalised(cwd / "WORKFLOW_HANDOFFS" / "t1" / ".workflow-state.json")
                results.append((outputs, state))
        self.assertEqual(results[0], results[1])

    def test_dashboard_of_a_timeline_only_task(self):
        flow = [("t1", "phase_start", "intake", "Promptizer", "Classify"), ("t1", "phase_complete", "intake", "complete", "e" * 150),
                ("t1", "approval", "prompt", "alice", "ok", "1"), ("t1", "dashboard")]
        results = []
        for script in (self.old / "skills/agent-workflow/workflow_state.py", SKILL / "workflow_state.py"):
            with tempfile.TemporaryDirectory() as tmp:
                cwd = Path(tmp)
                outputs = [self.run_script(script, cwd, *args) for args in flow]
                results.append((outputs, self.normalised(cwd / "WORKFLOW_HANDOFFS" / "t1" / "WORKFLOW_STATUS.md")))
        self.assertEqual(results[0], results[1])

    def test_audit_cli_flow(self):
        flow = [
            ("t1", "task_created", "alice", "Add a field"),
            ("t1", "stage_complete", "brief", "Promptizer", "pending"),
            ("t1", "approval", "prompt", "alice", "1"),
            ("t1", "execution_start", "step-1", "Executor"),
            ("t1", "execution_complete", "step-1", "PASS", "1"),
            ("t1", "blocker", "dep missing", "install it"),
            ("t1", "blocker_resolved", "0"),
            ("t1", "timeline"),
            ("t1", "export", "out.json"),
        ]
        results = []
        for script in (self.old / "skills/audit-logging/audit_log.py", SKILLS / "audit-logging" / "audit_log.py"):
            with tempfile.TemporaryDirectory() as tmp:
                cwd = Path(tmp)
                outputs = [self.run_script(script, cwd, *args) for args in flow]
                results.append((outputs, self.normalised(cwd / "WORKFLOW_HANDOFFS" / "t1" / ".workflow-audit.jsonl"), self.normalised(cwd / "out.json")))
        self.assertEqual(results[0], results[1])


if __name__ == "__main__":
    unittest.main()
