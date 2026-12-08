"""Self-tests for the change-assurance certifier. Run:
python -m unittest skills/change-assurance/test_certify_change.py
(or: python skills/change-assurance/test_certify_change.py)
"""
from __future__ import annotations

import contextlib
import io
import json
import sys
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
import certify_change as cc  # noqa: E402

TASK = "demo"
BASE = f"WORKFLOW_HANDOFFS/{TASK}"
OLD_PLAN = f"{BASE}/plan.r1.approved.json"
NEW_PLAN = f"{BASE}/plan.r2.approved.json"
RECORD = f"{BASE}/change/change-record.r2.json"


def step(step_id, paths, refs, deps=()):
    return {
        "id": step_id, "action": f"do {step_id}", "paths": list(paths),
        "depends_on": list(deps), "acceptance_refs": list(refs),
        "verification": {"kind": "command", "instruction": "check", "expected_result": "ok"},
    }


def plan(revision, steps, criteria, artifacts=()):
    return {
        "stage": "plan", "task_id": TASK, "revision": revision,
        "approval": {"status": "approved", "evidence": {"approved_revision": revision}},
        "artifacts": list(artifacts),
        "acceptance_criteria": [{"id": c} for c in criteria],
        "payload": {"steps": steps, "decision_record": "Contingencies: K1..K12 apply as written in change-assurance"},
    }


def report(plan_path, step_id, created_at, status="PASS", changed=()):
    return {
        "stage": "report", "created_at": created_at, "revision": 1,
        "artifacts": [{"id": "P", "path": plan_path}],
        "payload": {"plan_ref": "P", "step_id": step_id, "status": status, "changed_paths": list(changed)},
    }


def run(phase, executed_at, tests):
    return {
        "phase": phase, "suite_id": "unit", "command": "<test command>", "executed_at": executed_at,
        "tests": [{"id": i, "status": s} for i, s in tests],
    }


def make_documents() -> dict:
    s1 = step("S1", ["src/orders"], ["AC1"])
    s2 = step("S2", ["src/billing"], ["AC2"], ["S1"])
    s3 = step("S3", ["docs"], ["AC3"], ["S2"])
    new_steps = [
        s1, s2,
        step("C1-BASE", [f"{BASE}/change"], ["REG1"], ["S2"]),
        step("C2-CHANGE", ["src/orders", "tests/orders"], ["CR1"], ["C1-BASE"]),
        step("C3-VERIFY", ["src/orders"], ["AC1"], ["C2-CHANGE"]),
        step("C4-POST", [f"{BASE}/change"], ["REG1"], ["C3-VERIFY"]),
        s3,
        step("C5-CERT", [f"{BASE}/change"], ["REG1"], ["C4-POST"]),
    ]
    docs = {
        OLD_PLAN: plan(1, [s1, s2, s3], ["AC1", "AC2", "AC3"]),
        NEW_PLAN: plan(2, new_steps, ["AC1", "AC2", "AC3", "CR1", "REG1"], [{"id": "A1", "path": RECORD}]),
        f"{BASE}/report.S1.r1.json": report(OLD_PLAN, "S1", "2026-01-01T09:00:00Z"),
        f"{BASE}/report.S2.r1.json": report(OLD_PLAN, "S2", "2026-01-01T09:10:00Z"),
        f"{BASE}/report.C1-BASE.r1.json": report(NEW_PLAN, "C1-BASE", "2026-01-02T10:00:00Z", changed=[f"{BASE}/change/runs"]),
        f"{BASE}/report.C2-CHANGE.r1.json": report(NEW_PLAN, "C2-CHANGE", "2026-01-02T10:10:00Z", changed=["src/orders/service.py", "tests/orders/test_new.py"]),
        f"{BASE}/report.C3-VERIFY.r1.json": report(NEW_PLAN, "C3-VERIFY", "2026-01-02T10:20:00Z"),
        f"{BASE}/report.C4-POST.r1.json": report(NEW_PLAN, "C4-POST", "2026-01-02T10:30:00Z", changed=[f"{BASE}/change/runs"]),
        f"{BASE}/report.S3.r1.json": report(NEW_PLAN, "S3", "2026-01-02T10:40:00Z", changed=["docs/guide.md"]),
        f"{BASE}/change/runs/baseline.r1.json": run("baseline", "2026-01-02T10:00:00Z", [("t1", "PASS"), ("t2", "PASS"), ("t3", "PASS")]),
        f"{BASE}/change/runs/post.r1.json": run("post", "2026-01-02T10:30:00Z", [("t1", "PASS"), ("t2", "PASS"), ("t3", "PASS"), ("t4", "PASS")]),
        RECORD: {
            "record_version": "1.0", "change_id": "CR-001", "task_id": TASK, "kind": "change_request",
            "trigger": {"source": "manual testing", "description": "Order totals ignore discounts."},
            "baseline_plan": {"path": OLD_PLAN, "revision": 1},
            "new_plan": {"path": NEW_PLAN, "revision": 2},
            "impact": {
                "affected_paths": ["src/orders"],
                "expected_collateral": ["tests/orders", "docs"],
                "invariants": ["Public order API unchanged"],
            },
            "insertion": {"policy": "immediate", "anchor_step": None, "rationale": "Pending S3 documents the behavior being changed."},
            "replan": [
                {"step_id": "C1-BASE", "disposition": "added", "role": "baseline", "reason": "Freeze baseline."},
                {"step_id": "C2-CHANGE", "disposition": "added", "role": "change", "reason": "Apply the CR."},
                {"step_id": "C3-VERIFY", "disposition": "added", "role": "verify", "reason": "Re-verify S1."},
                {"step_id": "C4-POST", "disposition": "added", "role": "post", "reason": "Regression run."},
                {"step_id": "C5-CERT", "disposition": "added", "role": "certify", "reason": "Certify."},
                {"step_id": "S1", "disposition": "reopened", "reason": "S1 touches src/orders."},
            ],
            "reverification": [{"step_id": "S1", "by_step": "C3-VERIFY"}],
            "regression": {
                "suite_id": "unit", "command": "<test command>",
                "baseline_run": f"{BASE}/change/runs/baseline.r1.json",
                "post_run": f"{BASE}/change/runs/post.r1.json",
                "coverage_map": [{"path": "src/orders", "checks": ["t1"]}],
            },
            "change_criteria": ["CR1"],
            "rollback": "Revert the commit that carries C2-CHANGE.",
        },
    }
    return docs


class CertifyChange(unittest.TestCase):
    def certify(self, mutate=None) -> dict:
        docs = make_documents()
        if mutate:
            mutate(docs)
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for relative, document in docs.items():
                target = root / relative
                target.parent.mkdir(parents=True, exist_ok=True)
                text = document if isinstance(document, str) else json.dumps(document)
                target.write_text(text, encoding="utf-8")
            return cc.certify(root / RECORD, root, root / BASE)

    def gate_status(self, certificate: dict, gate_id: str) -> str:
        return next(g["status"] for g in certificate["gates"] if g["id"] == gate_id)

    def test_clean_change_is_certified(self):
        certificate = self.certify()
        self.assertEqual(certificate["verdict"], "CERTIFIED", certificate["gates"])

    def test_regression_is_detected(self):
        def mutate(docs):
            docs[f"{BASE}/change/runs/post.r1.json"]["tests"][1]["status"] = "FAIL"
        certificate = self.certify(mutate)
        self.assertEqual(certificate["verdict"], "NOT_CERTIFIED")
        self.assertEqual(self.gate_status(certificate, "G6"), "FAIL")

    def test_removed_check_needs_declaration(self):
        def drop(docs):
            docs[f"{BASE}/change/runs/post.r1.json"]["tests"].pop(2)
        self.assertEqual(self.gate_status(self.certify(drop), "G6"), "FAIL")

        def declare(docs):
            drop(docs)
            docs[RECORD]["regression"]["allowed_removals"] = [{"check_id": "t3", "reason": "Obsolete by the CR."}]
        self.assertEqual(self.certify(declare)["verdict"], "CERTIFIED_WITH_RESERVATIONS")

    def test_undeclared_plan_change_is_detected(self):
        def mutate(docs):
            steps = docs[NEW_PLAN]["payload"]["steps"]
            steps[-2] = {**steps[-2], "action": "silently rewritten"}
        self.assertEqual(self.gate_status(self.certify(mutate), "G3"), "FAIL")

    def test_silently_dropped_criterion_is_detected(self):
        def mutate(docs):
            docs[NEW_PLAN]["acceptance_criteria"] = [c for c in docs[NEW_PLAN]["acceptance_criteria"] if c["id"] != "AC2"]
        self.assertEqual(self.gate_status(self.certify(mutate), "G3"), "FAIL")

    def test_insertion_policy_is_enforced(self):
        def mutate(docs):
            steps = docs[NEW_PLAN]["payload"]["steps"]
            steps.insert(2, steps.pop(6))
        self.assertEqual(self.gate_status(self.certify(mutate), "G3"), "FAIL")

    def test_missing_reverification_is_detected(self):
        def mutate(docs):
            docs[RECORD]["reverification"] = []
        self.assertEqual(self.gate_status(self.certify(mutate), "G5"), "FAIL")

    def test_undeclared_reopen_is_detected(self):
        def mutate(docs):
            docs[RECORD]["replan"] = [r for r in docs[RECORD]["replan"] if r["step_id"] != "S1"]
        self.assertEqual(self.gate_status(self.certify(mutate), "G5"), "FAIL")

    def test_baseline_must_precede_change(self):
        def mutate(docs):
            docs[f"{BASE}/report.C1-BASE.r1.json"]["created_at"] = "2026-01-02T10:15:00Z"
        self.assertEqual(self.gate_status(self.certify(mutate), "G4"), "FAIL")

    def test_unplanned_blast_radius_is_detected(self):
        def mutate(docs):
            docs[f"{BASE}/report.C2-CHANGE.r1.json"]["payload"]["changed_paths"].append("src/billing/rates.py")
        self.assertEqual(self.gate_status(self.certify(mutate), "G8"), "FAIL")

    def test_uncovered_scope_needs_characterization_or_waiver(self):
        def uncovered(docs):
            docs[RECORD]["regression"]["coverage_map"] = []
        self.assertEqual(self.gate_status(self.certify(uncovered), "G7"), "FAIL")

        def waived(docs):
            uncovered(docs)
            docs[RECORD]["regression"]["coverage_waivers"] = [{"path": "src/orders", "reason": "Legacy module, owner accepted."}]
        self.assertEqual(self.certify(waived)["verdict"], "CERTIFIED_WITH_RESERVATIONS")

    def test_contingencies_statement_is_required(self):
        def missing(docs):
            docs[NEW_PLAN]["payload"]["decision_record"] = "No statement."
        self.assertEqual(self.gate_status(self.certify(missing), "G2"), "FAIL")

        def deviations(docs):
            docs[NEW_PLAN]["payload"]["decision_record"] = "Contingencies: K1..K12 with deviations: K6 waived by owner."
        self.assertEqual(self.certify(deviations)["verdict"], "CERTIFIED_WITH_RESERVATIONS")

    def test_contingencies_statement_read_from_decision_record_artifact(self):
        think = f"{BASE}/change/THINK.r2.md"

        def indexed(statement):
            def mutate(docs):
                docs[NEW_PLAN]["artifacts"].append({"id": "A2", "path": think})
                docs[NEW_PLAN]["payload"]["decision_record"] = "A2"
                if statement is not None:
                    docs[think] = f"# THINK r2\n\nRollback: revert.\n\n{statement}\n"
            return mutate

        as_written = "Contingencies: K1..K12 apply as written in change-assurance"
        self.assertEqual(self.certify(indexed(as_written))["verdict"], "CERTIFIED")
        deviation = "Contingencies: K1..K12 with deviations: K6 waived by owner."
        self.assertEqual(self.certify(indexed(deviation))["verdict"], "CERTIFIED_WITH_RESERVATIONS")
        self.assertEqual(self.gate_status(self.certify(indexed("No statement.")), "G2"), "FAIL")
        self.assertEqual(self.gate_status(self.certify(indexed(None)), "G2"), "FAIL")

    def third_revision(self, docs, s1_old_status="PASS"):
        """Turn the certified r1 -> r2 change into a baseline for a docs-only r3 change.

        S1 and S2 were completed against r1 only, so r3 must find them through
        the earlier approved revision, not through the r2 baseline.
        """
        plan3 = f"{BASE}/plan.r3.approved.json"
        record3 = f"{BASE}/change/change-record.r3.json"
        steps2 = docs[NEW_PLAN]["payload"]["steps"]
        added = [
            step("D1-BASE", [f"{BASE}/change"], ["REG1"], ["C5-CERT"]),
            step("D2-CHANGE", ["docs"], ["CR2"], ["D1-BASE"]),
            step("D3-VERIFY", ["docs"], ["AC3"], ["D2-CHANGE"]),
            step("D4-POST", [f"{BASE}/change"], ["REG1"], ["D3-VERIFY"]),
            step("D5-CERT", [f"{BASE}/change"], ["REG1"], ["D4-POST"]),
        ]
        docs[plan3] = plan(3, steps2 + added, ["AC1", "AC2", "AC3", "CR1", "CR2", "REG1"], [{"id": "A1", "path": record3}])
        docs[f"{BASE}/report.S1.r1.json"]["payload"]["status"] = s1_old_status
        docs[f"{BASE}/report.C5-CERT.r1.json"] = report(NEW_PLAN, "C5-CERT", "2026-01-02T10:50:00Z", changed=[f"{BASE}/change"])
        for i, (sid, changed) in enumerate([("D1-BASE", [f"{BASE}/change/runs"]), ("D2-CHANGE", ["docs/guide.md"]), ("D3-VERIFY", []), ("D4-POST", [f"{BASE}/change/runs"])]):
            docs[f"{BASE}/report.{sid}.r1.json"] = report(plan3, sid, f"2026-01-03T10:{i}0:00Z", changed=changed)
        docs[f"{BASE}/change/runs/baseline.r3.json"] = run("baseline", "2026-01-03T10:00:00Z", [("t1", "PASS"), ("t2", "PASS")])
        docs[f"{BASE}/change/runs/post.r3.json"] = run("post", "2026-01-03T10:30:00Z", [("t1", "PASS"), ("t2", "PASS")])
        docs[record3] = {
            "record_version": "1.0", "change_id": "EV-002", "task_id": TASK, "kind": "evolution",
            "trigger": {"source": "owner", "description": "Document a new option."},
            "baseline_plan": {"path": NEW_PLAN, "revision": 2},
            "new_plan": {"path": plan3, "revision": 3},
            "impact": {"affected_paths": ["docs"], "expected_collateral": [], "invariants": ["Code unchanged"]},
            "insertion": {"policy": "new_milestone", "anchor_step": None, "rationale": "Every r2 step is complete."},
            "replan": [
                {"step_id": "D1-BASE", "disposition": "added", "role": "baseline", "reason": "Freeze baseline."},
                {"step_id": "D2-CHANGE", "disposition": "added", "role": "change", "reason": "Edit docs."},
                {"step_id": "D3-VERIFY", "disposition": "added", "role": "verify", "reason": "Re-verify S3."},
                {"step_id": "D4-POST", "disposition": "added", "role": "post", "reason": "Regression run."},
                {"step_id": "D5-CERT", "disposition": "added", "role": "certify", "reason": "Certify."},
                {"step_id": "S3", "disposition": "reopened", "reason": "S3 touches docs."},
            ],
            "reverification": [{"step_id": "S3", "by_step": "D3-VERIFY"}],
            "regression": {
                "suite_id": "unit", "command": "<test command>",
                "baseline_run": f"{BASE}/change/runs/baseline.r3.json",
                "post_run": f"{BASE}/change/runs/post.r3.json",
                "coverage_map": [{"path": "docs", "checks": ["t2"]}],
            },
            "change_criteria": ["CR2"],
            "rollback": "Revert the docs commit.",
        }
        return record3

    def certify_third(self, s1_old_status="PASS", mutate=None) -> dict:
        docs = make_documents()
        record3 = self.third_revision(docs, s1_old_status)
        if mutate:
            mutate(docs)
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for relative, document in docs.items():
                target = root / relative
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_text(document if isinstance(document, str) else json.dumps(document), encoding="utf-8")
            return cc.certify(root / record3, root, root / BASE)

    def test_steps_completed_under_an_earlier_revision_count_as_done(self):
        certificate = self.certify_third()
        self.assertEqual(certificate["verdict"], "CERTIFIED", certificate["gates"])
        self.assertIn(f"{BASE}/plan.r1.approved.json", [i["path"] for i in certificate["inputs"] if i["role"] == "earlier_plan"])

    def test_earlier_revision_failure_is_not_done(self):
        certificate = self.certify_third(s1_old_status="FAIL")
        self.assertEqual(self.gate_status(certificate, "G4"), "FAIL")

    def test_earlier_report_ignored_when_step_changed_since(self):
        def change_s1_in_r2(docs):
            old = json.loads(json.dumps(docs[OLD_PLAN]))  # fixtures share step objects across plans
            old["payload"]["steps"][0]["action"] = "older S1 wording"
            docs[OLD_PLAN] = old
        certificate = self.certify_third(mutate=change_s1_in_r2)
        self.assertEqual(self.gate_status(certificate, "G4"), "FAIL")

    def test_newer_report_against_baseline_wins(self):
        def fail_s1_against_r2(docs):
            docs[f"{BASE}/report.S1.r2.json"] = report(NEW_PLAN, "S1", "2026-01-02T11:00:00Z", status="FAIL")
        certificate = self.certify_third(mutate=fail_s1_against_r2)
        self.assertEqual(self.gate_status(certificate, "G4"), "FAIL")

    def test_unapproved_plan_is_rejected(self):
        def mutate(docs):
            docs[NEW_PLAN]["approval"] = {"status": "pending", "evidence": None}
        self.assertEqual(self.gate_status(self.certify(mutate), "G2"), "FAIL")

    def test_dirty_baseline_is_rejected(self):
        def mutate(docs):
            docs[f"{BASE}/change/runs/baseline.r1.json"]["tests"][0]["status"] = "FAIL"
        self.assertEqual(self.gate_status(self.certify(mutate), "G6"), "FAIL")

    def test_missing_plan_blocks(self):
        def mutate(docs):
            del docs[OLD_PLAN]
        with self.assertRaises(cc.Blocked):
            self.certify(mutate)

    def test_missing_run_fails_without_crashing(self):
        def mutate(docs):
            del docs[f"{BASE}/change/runs/post.r1.json"]
        self.assertEqual(self.certify(mutate)["verdict"], "NOT_CERTIFIED")

    # ---- v1.3 hardening: the behaviours below were bugs in v1.5.2 (see CHANGELOG 2.0.0) ----

    def run_main(self, mutate, *extra):
        docs = make_documents()
        mutate(docs)
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for relative, document in docs.items():
                target = root / relative
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_text(document if isinstance(document, str) else json.dumps(document), encoding="utf-8")
            argv = ["certify_change.py", str(root / RECORD), "--root", str(root), *extra]
            out, err = io.StringIO(), io.StringIO()
            with mock.patch.object(sys, "argv", argv), contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
                code = cc.main()
            return code, out.getvalue(), err.getvalue()

    def test_exit_codes_for_clean_and_failing_change(self):
        self.assertEqual(self.run_main(lambda docs: None)[0], 0)

        def regress(docs):
            docs[f"{BASE}/change/runs/post.r1.json"]["tests"][1]["status"] = "FAIL"
        self.assertEqual(self.run_main(regress)[0], 1)

    def test_malformed_input_exits_2_with_a_message_not_a_traceback(self):
        def garbage_ts(docs):
            docs[f"{BASE}/report.C2-CHANGE.r1.json"]["created_at"] = "garbage"
        code, out, err = self.run_main(garbage_ts)
        self.assertEqual(code, 2, (out, err))
        self.assertIn("BLOCKED", err)

        def no_payload(docs):
            docs[NEW_PLAN].pop("payload")
        code, _, err = self.run_main(no_payload)
        self.assertEqual(code, 2)
        self.assertIn("BLOCKED", err)

        def steps_not_a_list(docs):
            docs[NEW_PLAN]["payload"]["steps"] = "oops"
        self.assertEqual(self.run_main(steps_not_a_list)[0], 2)

    def test_latest_report_is_chosen_by_instant_not_by_text(self):
        plan = "p.json"

        def mk(ts, status):
            return {"created_at": ts, "revision": 1, "artifacts": [{"id": "P", "path": plan}],
                    "payload": {"plan_ref": "P", "step_id": "S", "status": status, "changed_paths": []}}

        # a later fraction of a second wins even though its text sorts first
        newest = cc.latest_reports([mk("2026-01-02T10:00:00Z", "PASS"), mk("2026-01-02T10:00:00.500Z", "FAIL")], plan)
        self.assertEqual(newest["S"]["payload"]["status"], "FAIL")
        # 10:30+01:00 is 09:30Z: OLDER than 10:00Z although it sorts after it as text
        newest = cc.latest_reports([mk("2026-01-02T10:00:00Z", "PASS"), mk("2026-01-02T10:30:00+01:00", "FAIL")], plan)
        self.assertEqual(newest["S"]["payload"]["status"], "PASS")
        # unparseable timestamps never win against a real one and never crash
        newest = cc.latest_reports([mk("2026-01-02T10:00:00Z", "PASS"), mk("garbage", "FAIL")], plan)
        self.assertEqual(newest["S"]["payload"]["status"], "PASS")

    def test_parse_ts_is_a_superset_of_the_legacy_parser(self):
        for value in ("2026-01-02T10:00:00Z", "2026-01-02T10:00:00+00:00", "2026-01-02T10:00:00", "2026-01-02T10:00:00+01:00"):
            legacy = datetime.fromisoformat(value.replace("Z", "+00:00"))
            legacy = legacy if legacy.tzinfo else legacy.replace(tzinfo=timezone.utc)
            self.assertEqual(cc.parse_ts(value), legacy, value)
        self.assertEqual(cc.parse_ts("2026-01-02T10:00:00.5Z").microsecond, 500000)
        self.assertEqual(cc.parse_ts("2026-01-02T10:00:00.1234567+01:00").astimezone(timezone.utc).hour, 9)
        with self.assertRaises(ValueError):
            cc.parse_ts("garbage")

    def test_structured_contingencies_take_precedence(self):
        def structured(value):
            def mutate(docs):
                docs[NEW_PLAN]["payload"]["decision_record"] = "No statement here."
                docs[RECORD]["record_version"] = "1.1"
                docs[RECORD]["contingencies"] = value
            return mutate

        self.assertEqual(self.certify(structured({"mode": "as_written"}))["verdict"], "CERTIFIED")
        deviations = {"mode": "deviations", "deviations": ["K6 waived by the owner."]}
        self.assertEqual(self.certify(structured(deviations))["verdict"], "CERTIFIED_WITH_RESERVATIONS")
        for bad in ({"mode": "as_written", "deviations": ["x"]}, {"mode": "deviations", "deviations": []}, "as written"):
            self.assertEqual(self.gate_status(self.certify(structured(bad)), "G2"), "FAIL", bad)

    def test_record_version_1_1_is_supported_and_unknown_versions_are_not(self):
        def version(value):
            def mutate(docs):
                docs[RECORD]["record_version"] = value
            return mutate

        self.assertEqual(self.certify(version("1.1"))["verdict"], "CERTIFIED")
        self.assertEqual(self.gate_status(self.certify(version("2.0")), "G1"), "FAIL")


if __name__ == "__main__":
    unittest.main()
