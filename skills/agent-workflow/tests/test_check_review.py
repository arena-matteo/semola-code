"""Tests for the independent review checker (``skills/independent-review/check_review.py``)."""
from __future__ import annotations

import contextlib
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
sys.path.insert(0, str(SKILL))
REVIEW = SKILL.parent / "independent-review"
SPEC = importlib.util.spec_from_file_location("check_review", REVIEW / "check_review.py")
cr = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(cr)

from wflib.scf_baseline import capture_baseline, delete_marker, write_marker  # noqa: E402

SLUG = "orders"
TASK = "WORKFLOW_HANDOFFS/" + SLUG


class ReviewCase(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name).resolve()
        self.put("src/a.py", "one\n")
        self.put("src/b.py", "two\n")
        self.plan(1)
        self.report("S1", 1, ["src/a.py", TASK + "/evidence/x.txt"])
        self.report("S2", 1, ["src/b.py"])

    def put(self, rel, content):
        path = self.root / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        if not isinstance(content, bytes):
            content = (content if isinstance(content, str) else json.dumps(content)).encode("utf-8")
        path.write_bytes(content)

    def plan(self, revision):
        self.put("%s/plan.r%d.approved.json" % (TASK, revision), {"revision": revision})

    def report(self, step, revision, changed, status="PASS", number=1):
        self.put("%s/report.%s.r%d.json" % (TASK, step, number), {
            "artifacts": [{"id": "PLAN", "path": "%s/plan.r%d.approved.json" % (TASK, revision)}],
            "payload": {"plan_ref": "PLAN", "status": status, "changed_paths": changed}})

    def run_tool(self, *args):
        out = io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(out):
            code = cr.main([args[0], SLUG, "--root", str(self.root), *args[1:]])
        return code, out.getvalue()

    def activate(self, step, revision=1):
        write_marker(self.root, {
            "schema": 1, "task_id": SLUG, "plan_path": "%s/plan.r%d.approved.json" % (TASK, revision), "plan_sha256": "0" * 64,
            "step_id": step, "allowed_paths": ["src"], "started_at": "2026-01-01T00:00:00Z",
            "baseline": capture_baseline(self.root, ["src"])})

    def finish(self, step, revision=1, changed=()):
        self.report(step, revision, list(changed))
        delete_marker(self.root, SLUG)

    def round(self, number=1, folder="review", start=(), **fields):
        """The next round, as ``start`` writes it, completed by the reviewer."""
        code, out = self.run_tool("start", "--dir", folder, *start)
        self.assertEqual(code, 0, out)
        rel = "%s/%s/review.r%d.json" % (TASK, folder, number)
        record = json.loads((self.root / rel).read_text(encoding="utf-8"))
        record.update(reviewer={"kind": "tool", "name": "reviewer"}, compared="one..two")
        record.update(fields)
        self.put(rel, record)
        return record

    def verdict(self, code, verdict, *texts, folder="review", command="check"):
        found, out = self.run_tool(command, "--dir", folder)
        self.assertEqual((found, out.splitlines()[0]), (code, "REVIEW: " + verdict), out)
        for item in texts:
            self.assertIn(item, out)
        return out


def finding(**fields):
    return dict({"id": "F1", "severity": "important", "summary": "wrong total", "status": "open"}, **fields)


class VerdictTests(ReviewCase):
    def test_a_complete_review_passes(self):
        record = self.round()
        self.assertEqual([item["path"] for item in record["files"]], ["src/a.py", "src/b.py"])
        self.verdict(0, "PASS")

    def test_no_review_fails(self):
        self.verdict(1, "FAIL", "no review is recorded")

    def test_a_changed_path_missing_from_the_review_fails(self):
        record = self.round()
        self.put(TASK + "/review/review.r1.json", dict(record, files=record["files"][:1]))
        self.verdict(1, "FAIL", "src/b.py was changed by the task and not reviewed")

    def test_the_work_of_steps_that_did_not_pass_is_required_too(self):
        self.round()
        self.put("src/c.py", "left over\n")
        self.report("S3", 1, ["src/c.py"], status="FAIL")
        self.verdict(1, "FAIL", "src/c.py was changed by the task and not reviewed")

    def test_paths_are_compared_in_one_form(self):
        self.report("S3", 1, ["./src/c.py", "src//d.py", "./" + TASK + "/x.txt"])
        self.assertEqual([item["path"] for item in self.round()["files"]], ["src/a.py", "src/b.py", "src/c.py", "src/d.py"])
        self.verdict(0, "PASS")

    def test_a_review_of_nothing_fails(self):
        for path in (self.root / TASK).glob("report.*.json"):
            path.unlink()
        self.round()
        self.verdict(1, "FAIL", "there is no work to review")

    def test_missing_reports_cannot_be_accepted(self):
        for path in (self.root / TASK).glob("report.*.json"):
            path.unlink()
        self.round(acceptance={"accepted_by": "Ann", "statement": "nothing changed"})
        self.verdict(1, "FAIL", "no step report")

    def test_an_acceptance_does_not_cover_work_after_the_closing(self):
        accepted = {"accepted_by": "Ann", "statement": "I read it"}
        for excluded in (False, True):
            with self.subTest(excluded=excluded):
                self.setUp()
                for path in (self.root / TASK).glob("report.*.json"):
                    path.unlink()
                changed = ["src/a.py"] if excluded else []
                rows = [{"path": "src/a.py", "reason": "generated"}] if excluded else []
                self.report("DEPLOY", 1, changed)
                self.round(acceptance=accepted, files=[], excluded=rows)
                self.verdict(0, "PASS_WITH_RESERVATIONS", "Created", command="close")
                self.report("DEPLOY2", 1, changed)
                self.verdict(1, "FAIL", "no round was recorded for them")
                self.round(2)
                self.verdict(1, "FAIL", "no named person accepted it")
                (self.root / TASK / "review/review.r2.json").unlink()
                self.round(2, acceptance=accepted)
                self.verdict(0, "PASS_WITH_RESERVATIONS", "accepted by Ann")

    def test_work_without_project_files_is_accepted_by_a_person(self):
        for path in (self.root / TASK).glob("report.*.json"):
            path.unlink()
        self.report("DEPLOY", 1, [TASK + "/evidence/deploy.txt"])
        record = self.round()
        self.verdict(1, "FAIL", "there is no work to review")
        self.put(TASK + "/review/review.r1.json", dict(record, acceptance={"accepted_by": "Ann", "statement": "I read the runbook"}))
        self.verdict(0, "PASS_WITH_RESERVATIONS", "no step changed a path, accepted by Ann")
        self.verdict(0, "PASS_WITH_RESERVATIONS", "Created", command="close")
        self.put("src/a.py", "new work\n")
        self.report("S9", 1, ["src/a.py"])
        self.verdict(1, "FAIL", "src/a.py was changed by the task and not reviewed")

    def test_when_everything_is_excluded_a_person_accepts(self):
        excluded = [{"path": "src/a.py", "reason": "generated"}, {"path": "src/b.py", "reason": "generated"}]
        record = self.round(files=[], excluded=excluded)
        self.verdict(1, "FAIL", "every changed path is excluded")
        self.put(TASK + "/review/review.r1.json", dict(record, acceptance={"accepted_by": "Ann", "statement": "only images"}))
        self.verdict(0, "PASS_WITH_RESERVATIONS", "accepted by Ann")

    def test_files_of_the_method_itself_are_not_work(self):
        self.report("S3", 1, [".agent-workflow/hook-state.json", ".agent-workflow/hook.log", "src/__pycache__/a.cpython-314.pyc",
                              ".agent-workflow/detectors.json"])
        self.assertEqual([item["path"] for item in self.round()["files"]], [".agent-workflow/detectors.json", "src/a.py", "src/b.py"])
        self.verdict(0, "PASS")

    @unittest.skipIf(os.name == "nt", "not possible in Windows file names")
    def test_unusual_names(self):
        names = ["a:b.txt", "back\\slash.txt", "new\nline.txt", " space.txt"]
        for name in names:
            self.put(name, "x\n")
        self.report("S3", 1, names)
        self.assertEqual([item["path"] for item in self.round()["files"]], sorted(names + ["src/a.py", "src/b.py"]))
        self.verdict(0, "PASS")
        self.assertEqual(self.run_tool("start")[0], 0)

    def test_a_symbolic_link_is_compared_by_its_destination(self):
        link = self.root / "src/link.py"
        try:
            os.symlink("a.py", str(link))
        except OSError:
            self.skipTest("symbolic links are not allowed here")
        self.report("S3", 1, ["src/link.py"])
        self.round()
        self.verdict(0, "PASS")
        link.unlink()
        os.symlink("../../outside", str(link))
        self.verdict(1, "FAIL", "src/link.py changed after its last review")

    def test_a_path_reviewed_after_its_exclusion_comes_back(self):
        record = self.round()
        self.put(TASK + "/review/review.r1.json", dict(
            record, files=record["files"][:1], excluded=[{"path": "src/b.py", "reason": "generated"}]))
        self.round(2, files=record["files"][1:])
        self.verdict(0, "PASS")
        self.put("src/b.py", "changed\n")
        self.verdict(1, "FAIL", "src/b.py changed after its last review")
        self.assertEqual([item["path"] for item in self.round(3)["files"]], ["src/b.py"])
        self.verdict(0, "PASS")

    def test_a_change_after_the_review_fails_until_a_new_round(self):
        self.round()
        self.put("src/a.py", "changed\n")
        self.verdict(1, "FAIL", "src/a.py changed after its last review")
        record = self.round(2)
        self.assertEqual([item["path"] for item in record["files"]], ["src/a.py"])
        self.verdict(0, "PASS")

    def test_a_file_deleted_after_the_review_fails_until_a_new_round(self):
        self.round()
        (self.root / "src/a.py").unlink()
        self.verdict(1, "FAIL", "src/a.py changed")
        self.assertEqual(self.round(2)["files"], [{"path": "src/a.py", "sha256": None}])
        self.verdict(0, "PASS")
        self.put("src/a.py", "back\n")
        self.verdict(1, "FAIL", "src/a.py changed")

    def test_line_endings_do_not_matter_in_text_and_do_in_binary_files(self):
        self.put("src/b.py", b"\0one\n")
        self.round()
        self.put("src/a.py", b"one\r\n")
        self.verdict(0, "PASS")
        self.put("src/b.py", b"\0one\r\n")
        self.verdict(1, "FAIL", "src/b.py changed")

    def test_the_paths_changed_by_the_active_step_are_required(self):
        self.round()
        self.activate("REVIEW")
        self.verdict(0, "PASS")
        self.put("src/new.py", "new\n")
        self.verdict(1, "FAIL", "src/new.py was changed by the task and not reviewed")

    def test_excluded_paths_are_named(self):
        record = self.round()
        self.put(TASK + "/review/review.r1.json", dict(
            record, files=record["files"][:1], excluded=[{"path": "src/b.py", "reason": "generated"}]))
        self.verdict(0, "PASS", "NOTE: not reviewed: src/b.py (generated)")

    def test_limits_are_named(self):
        self.round(limits=["no network"])
        self.verdict(0, "PASS", "NOTE: limit of round 1: no network")


class FindingTests(ReviewCase):
    def test_open_important_finding_fails_and_minor_is_a_note(self):
        self.round(findings=[finding()])
        self.verdict(1, "FAIL", "F1 (wrong total) is important and open")

    def test_open_minor_finding_is_a_note(self):
        self.round(findings=[finding(severity="minor")])
        self.verdict(0, "PASS", "NOTE: minor, open: F1")

    def test_open_findings_go_to_the_next_round(self):
        self.round(findings=[finding()])
        self.put("src/a.py", "fixed\n")
        record = self.round(2)
        self.assertEqual([item["id"] for item in record["findings"]], ["F1"])
        self.verdict(1, "FAIL", "important and open")
        self.put(TASK + "/review/review.r2.json", dict(record, findings=[finding(status="fixed", check="test_total")]))
        self.verdict(0, "PASS")

    def test_a_finding_left_out_of_the_next_round_stays_open(self):
        self.round(findings=[finding()])
        self.round(2, findings=[])
        self.verdict(1, "FAIL", "important and open")

    def test_settled_findings_need_their_proof(self):
        for fields, message in (
            ({"status": "fixed"}, "without naming the check"),
            ({"status": "rejected"}, "rejected without a reason"),
            ({"status": "accepted", "accepted_by": "Ann"}, "accepted without a reason"),
            ({"status": "accepted", "reason": "later"}, "without naming who accepted it"),
        ):
            with self.subTest(**fields):
                self.setUp()
                self.round(findings=[finding(**fields)])
                self.verdict(1, "FAIL", message)

    def test_rejected_with_a_reason_passes(self):
        self.round(findings=[finding(status="rejected", reason="cannot happen")])
        self.verdict(0, "PASS")

    def test_an_important_finding_accepted_by_a_person_is_a_reservation(self):
        self.round(findings=[finding(status="accepted", reason="later", accepted_by="Ann")])
        self.verdict(0, "PASS_WITH_RESERVATIONS", "accepted by Ann")

    def test_a_finding_is_not_lowered_without_a_reason(self):
        self.round(findings=[finding()])
        record = self.round(2, findings=[finding(severity="minor")])
        self.verdict(2, "BLOCKED", "lowered to minor without a reason")
        self.put(TASK + "/review/review.r2.json", dict(record, findings=[finding(severity="minor", reason="only a label")]))
        self.verdict(0, "PASS")

    def test_files_not_reviewed_in_their_last_form_need_a_person(self):
        record = self.round()
        record["files"][0]["reviewed"] = False
        self.put(TASK + "/review/review.r1.json", record)
        self.verdict(1, "FAIL", "no named person accepted it")
        record["acceptance"] = {"accepted_by": "Ann", "statement": "one word changed"}
        self.put(TASK + "/review/review.r1.json", record)
        self.verdict(0, "PASS_WITH_RESERVATIONS", "src/a.py was not reviewed in its last form, accepted by Ann")
        self.put("src/b.py", "again\n")
        self.round(2)
        self.verdict(0, "PASS_WITH_RESERVATIONS", "accepted by Ann")


class ClosingTests(ReviewCase):
    """Closing is explicit: until then every change counts, afterwards only what new steps of the task change."""

    def close(self):
        self.round()
        self.verdict(0, "PASS", "Created", "close.r1.json", command="close")

    def test_after_the_closing_other_tasks_may_change_the_files(self):
        self.close()
        self.put("src/a.py", "another task\n")
        self.verdict(0, "PASS", "2 path(s) belong to closed work")

    def test_a_report_alone_does_not_close(self):
        self.activate("REVIEW")
        self.round()
        self.finish("REVIEW")
        self.put("src/a.py", "changed\n")
        self.verdict(1, "FAIL", "src/a.py changed")

    def test_only_a_passing_review_is_closed(self):
        self.verdict(1, "FAIL", "no review", command="close")
        self.round()
        self.put("src/a.py", "changed\n")
        out = self.verdict(1, "FAIL", "src/a.py changed", command="close")
        self.assertNotIn("Created", out)
        self.assertEqual(list((self.root / TASK / "review").glob("close*")), [])

    def test_an_active_step_prevents_the_closing(self):
        self.activate("REVIEW")
        self.round()
        self.verdict_blocked("a step is active")
        self.finish("REVIEW")
        self.verdict(0, "PASS", "Created", command="close")

    def verdict_blocked(self, message):
        code, out = self.run_tool("close")
        self.assertEqual(code, 2)
        self.assertIn(message, out)

    def test_closing_twice_changes_nothing(self):
        self.close()
        self.verdict(0, "PASS", "Nothing new to close", command="close")
        self.assertFalse((self.root / TASK / "review/close.r2.json").exists())

    def test_new_work_after_the_closing_is_required_and_nothing_else(self):
        self.close()
        self.put("src/b.py", "another task\n")
        self.plan(2)
        self.put("src/a.py", "second part\n")
        self.report("S7", 2, ["src/a.py"])
        self.verdict(1, "FAIL", "src/a.py changed after its last review")
        self.activate("REVIEW2", revision=2)
        self.assertEqual([item["path"] for item in self.round(2)["files"]], ["src/a.py"])
        self.verdict(0, "PASS")
        self.finish("REVIEW2", revision=2)
        self.verdict(0, "PASS", "close.r2.json", command="close")
        self.put("src/a.py", "another task\n")
        self.verdict(0, "PASS")

    def test_new_steps_without_files_need_a_round_too(self):
        self.close()
        self.report("DEPLOY", 1, [TASK + "/evidence/deploy.txt"])
        self.verdict(1, "FAIL", "no round was recorded for them")
        self.round(2)
        self.verdict(0, "PASS")

    def test_a_step_with_the_id_of_the_review_step_does_not_close(self):
        self.activate("S5")
        self.round()
        delete_marker(self.root, SLUG)
        self.plan(2)
        self.put("src/a.py", "not reviewed\n")
        self.report("S5", 2, ["src/a.py"])
        self.verdict(1, "FAIL", "src/a.py changed")

    def test_a_conflict_solved_in_a_later_step_needs_a_round(self):
        self.round()
        self.activate("MERGE")
        self.put("src/a.py", "conflict solved\n")
        self.verdict(1, "FAIL", "src/a.py changed")
        self.assertEqual([item["path"] for item in self.round(2)["files"]], ["src/a.py"])
        self.verdict(0, "PASS")

    def test_findings_and_reservations_stay_when_closed(self):
        record = self.round(acceptance={"accepted_by": "Ann", "statement": "one word"})
        record["files"][0]["reviewed"] = False
        self.put(TASK + "/review/review.r1.json", record)
        self.verdict(0, "PASS_WITH_RESERVATIONS", "Created", command="close")
        self.verdict(0, "PASS_WITH_RESERVATIONS", "accepted by Ann")
        self.round(2, findings=[finding()])
        self.verdict(1, "FAIL", "important and open")

    def test_malformed_closings_are_blocked(self):
        self.close()
        for content in ("{", [], {"record_version": "1.0", "task_id": "other", "last_round": 1, "reports": []},
                        {"record_version": "1.0", "task_id": SLUG, "last_round": 1}, {"record_version": "1.0", "task_id": SLUG, "reports": []}):
            self.put(TASK + "/review/close.r1.json", content)
            self.verdict(2, "BLOCKED")


class IdentifierTests(ReviewCase):
    def test_an_id_stands_for_one_finding(self):
        self.round(findings=[finding(status="accepted", reason="rare", accepted_by="Ann")])
        self.round(2, findings=[finding(summary="another defect", status="fixed", check="c")])
        self.verdict(2, "BLOCKED", "F1", "another finding")

    def test_start_names_the_ids_in_use(self):
        self.round(findings=[finding(status="accepted", reason="rare", accepted_by="Ann"), finding(id="F2")])
        self.assertIn("F1, F2", self.run_tool("start")[1])


class RevisionTests(ReviewCase):
    def test_only_the_work_since_a_revision(self):
        self.plan(2)
        self.report("C1", 2, ["src/c.py"])
        self.put("src/c.py", "three\n")
        folder = "change/review-r2"
        record = self.round(folder=folder, start=("--from-revision", "2"))
        self.assertEqual([item["path"] for item in record["files"]], ["src/c.py"])
        self.assertEqual(record["plan"], {"path": TASK + "/plan.r2.approved.json", "from_revision": 2})
        self.verdict(0, "PASS", "NOTE: only the work since plan revision 2 was required", folder=folder)

    def test_a_revision_that_does_not_exist_is_blocked(self):
        self.assertEqual(self.run_tool("start", "--from-revision", "2")[0], 2)
        self.round(plan={"path": TASK + "/plan.r1.approved.json", "from_revision": 2})
        self.verdict(2, "BLOCKED", "from_revision")

    def test_the_newest_plan_is_named_by_number(self):
        self.plan(2)
        self.plan(10)
        self.assertEqual(self.round()["plan"]["path"], TASK + "/plan.r10.approved.json")


class InputTests(ReviewCase):
    def test_an_unfinished_round_is_blocked(self):
        self.assertEqual(self.run_tool("start")[0], 0)
        self.verdict(2, "BLOCKED", "reviewer")
        self.assertEqual(self.run_tool("start")[0], 2)

    def test_malformed_rounds_are_blocked(self):
        good = self.round()
        for name, fields in (
            ("version", {"record_version": "9"}), ("task", {"task_id": "other"}), ("round", {"round": 2}),
            ("date", {"created_at": "yesterday"}), ("compared", {"compared": " "}), ("files", {"files": "all"}),
            ("outside", {"files": [{"path": "../x", "sha256": None}]}),
            ("absolute", {"files": [{"path": "/etc/x", "sha256": None}]}),
            ("no digest", {"files": [{"path": "src/a.py"}]}),
            ("twice", {"files": good["files"] + good["files"]}),
            ("no reason", {"excluded": [{"path": "src/z.py"}]}),
            ("severity", {"findings": [finding(severity="big")]}), ("status", {"findings": [finding(status="done")]}),
            ("same id", {"findings": [finding(), finding()]}), ("limits", {"limits": "none"}),
            ("revision", {"plan": {"path": "x", "from_revision": 0}}),
        ):
            with self.subTest(name):
                self.put(TASK + "/review/review.r1.json", dict(good, **fields))
                self.verdict(2, "BLOCKED")
        self.put(TASK + "/review/review.r1.json", "{")
        self.verdict(2, "BLOCKED")

    def test_a_missing_round_is_blocked(self):
        self.round()
        (self.root / TASK / "review/review.r1.json").rename(self.root / TASK / "review/review.r2.json")
        self.verdict(2, "BLOCKED", "without gaps")

    def test_unknown_task_and_folders_outside_the_task_are_blocked(self):
        with contextlib.redirect_stderr(io.StringIO()) as err:
            self.assertEqual(cr.main(["check", "nothing", "--root", str(self.root)]), 2)
        self.assertIn("task folder not found", err.getvalue())
        for folder in ("../other", "/tmp", "C:\\x"):
            self.assertEqual(self.run_tool("check", "--dir", folder)[0], 2)

    def test_a_changed_folder_must_be_explained(self):
        (self.root / "vendor").mkdir()
        self.report("S3", 1, ["vendor"])
        record = self.round()
        self.assertEqual([item["path"] for item in record["excluded"]], ["vendor"])
        self.verdict(2, "BLOCKED", "excluded without a reason")


class MethodTests(unittest.TestCase):
    """The review is an ordinary step: the validator and the certifier do not know about it."""

    COMMAND = "python skills/independent-review/check_review.py check %s"

    @staticmethod
    def change_assurance():
        spec = importlib.util.spec_from_file_location(
            "certify_scenarios", SKILL.parent / "change-assurance" / "test_certify_change.py")
        module = importlib.util.module_from_spec(spec)
        sys.path.insert(0, str(SKILL.parent / "change-assurance"))
        try:
            spec.loader.exec_module(module)
        finally:
            sys.path.pop(0)
        return module

    def test_a_plan_with_a_review_step_validates(self):
        try:
            import jsonschema  # noqa: F401
        except ImportError:
            self.skipTest("jsonschema is not installed")
        import validate_handoff as vh

        plan = json.loads((SKILL / "templates" / "plan.template.json").read_text(encoding="utf-8"))
        plan = json.loads(json.dumps(plan).replace("<FILL", "filled").replace(">", ""))
        verification = {"kind": "command", "instruction": self.COMMAND % plan["task_id"], "expected_result": "REVIEW: PASS",
                        "match": {"exit_code": 0, "regex": "REVIEW: PASS"}}
        folder = "WORKFLOW_HANDOFFS/%s/review" % plan["task_id"]
        plan["scope"]["allowed_paths"].append(folder)
        plan["acceptance_criteria"].append({"id": "AC2", "condition": "The work is reviewed.", "verification": verification})
        work = plan["payload"]["steps"][0]
        work["paths"] = plan["scope"]["allowed_paths"][:1]
        plan["payload"]["steps"].append({
            "id": "review", "action": "Independent review and its corrections.", "paths": work["paths"] + [folder],
            "depends_on": [work["id"]], "acceptance_refs": ["AC2"], "verification": verification})
        self.assertEqual(vh.validate_handoff(plan, vh.schema_for(plan)), [])

    def test_a_change_with_a_review_step_is_certified(self):
        ca = self.change_assurance()
        docs = ca.make_documents()
        review = ca.step("C2-REVIEW", ["src/orders", "tests/orders", ca.BASE + "/review"], ["CR1"], ["C2-CHANGE"])
        steps = docs[ca.NEW_PLAN]["payload"]["steps"]
        steps.insert([item["id"] for item in steps].index("C3-VERIFY"), review)
        docs[ca.BASE + "/report.C2-REVIEW.r1.json"] = ca.report(
            ca.NEW_PLAN, "C2-REVIEW", "2026-01-02T10:15:00Z",
            changed=["src/orders/service.py", ca.BASE + "/review/review.r1.json"])
        docs[ca.RECORD]["impact"]["expected_collateral"].append(ca.BASE + "/review")
        docs[ca.RECORD]["replan"].append(
            {"step_id": "C2-REVIEW", "disposition": "added", "role": "change", "reason": "Independent review."})
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for rel, document in docs.items():
                path = root / rel
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text(document if isinstance(document, str) else json.dumps(document), encoding="utf-8")
            certificate = ca.cc.certify(root / ca.RECORD, root, root / ca.BASE)
        self.assertEqual(certificate["verdict"], "CERTIFIED", certificate["gates"])

    def test_a_later_change_to_reviewed_work_is_certified(self):
        """The review step of the delivered plan is reopened; its own criterion covers the change too, in the same folder."""
        ca = self.change_assurance()
        docs = ca.make_documents()
        folder = ca.BASE + "/review"
        old, new = docs[ca.OLD_PLAN]["payload"]["steps"], docs[ca.NEW_PLAN]["payload"]["steps"]
        reviewed = ca.step("R", ["src/orders", folder], ["REV"], ["S1"])
        old.insert(1, reviewed)
        new.insert(1, reviewed)
        again = ca.step("C2-REVIEW", ["src/orders", "tests/orders", folder], ["CR1"], ["C2-CHANGE"])
        new.insert([item["id"] for item in new].index("C3-VERIFY"), again)
        next(item for item in new if item["id"] == "C3-VERIFY")["acceptance_refs"].append("REV")
        for path in (ca.OLD_PLAN, ca.NEW_PLAN):
            docs[path]["acceptance_criteria"].append({"id": "REV"})
        docs[ca.BASE + "/report.R.r1.json"] = ca.report(ca.OLD_PLAN, "R", "2026-01-01T09:05:00Z")
        docs[ca.BASE + "/report.C2-REVIEW.r1.json"] = ca.report(
            ca.NEW_PLAN, "C2-REVIEW", "2026-01-02T10:15:00Z", changed=["src/orders/service.py", folder + "/review.r2.json"])
        record = docs[ca.RECORD]
        record["impact"]["expected_collateral"].append(folder)
        record["replan"] += [
            {"step_id": "C2-REVIEW", "disposition": "added", "role": "change", "reason": "Independent review."},
            {"step_id": "R", "disposition": "reopened", "reason": "R reviewed src/orders."}]
        record["reverification"].append({"step_id": "R", "by_step": "C3-VERIFY"})
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            for rel, document in docs.items():
                path = root / rel
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text(document if isinstance(document, str) else json.dumps(document), encoding="utf-8")
            reports = {path.name: json.loads(path.read_text(encoding="utf-8")) for path in (root / ca.BASE).glob("report.*.json")}
            old_reports = [name for name, item in reports.items() if item["artifacts"][0]["path"] == ca.OLD_PLAN]
            self.assertLess(len(old_reports), len(reports))
            everything = sorted({path for item in reports.values() for path in item["payload"]["changed_paths"]})
            files = [{"path": path, "sha256": "0" * 64} for path in everything if not path.startswith("WORKFLOW_HANDOFFS/")]
            first = {"record_version": "1.0", "task_id": ca.TASK, "round": 1, "created_at": "2026-01-01T09:04:00Z",
                     "plan": {"path": ca.OLD_PLAN, "from_revision": 1}, "reviewer": {"kind": "human", "name": "Ann"},
                     "compared": "all", "files": files, "findings": []}
            (root / folder).mkdir(parents=True, exist_ok=True)
            (root / folder / "review.r1.json").write_text(json.dumps(first), encoding="utf-8")
            (root / folder / "close.r1.json").write_text(json.dumps(
                {"record_version": "1.0", "task_id": ca.TASK, "last_round": 1, "reports": old_reports}), encoding="utf-8")
            with contextlib.redirect_stdout(io.StringIO()) as out:
                self.assertEqual(cr.main(["check", ca.TASK, "--root", str(root)]), 1, out.getvalue())
                self.assertEqual(cr.main(["start", ca.TASK, "--root", str(root)]), 0, out.getvalue())
                second = json.loads((root / folder / "review.r2.json").read_text(encoding="utf-8"))
                self.assertIn("src/orders/service.py", [item["path"] for item in second["files"]])
                second.update(reviewer=first["reviewer"], compared="the change")
                (root / folder / "review.r2.json").write_text(json.dumps(second), encoding="utf-8")
                self.assertEqual(cr.main(["check", ca.TASK, "--root", str(root)]), 0, out.getvalue())
            certificate = ca.cc.certify(root / ca.RECORD, root, root / ca.BASE)
        self.assertEqual(certificate["verdict"], "CERTIFIED", certificate["gates"])

    def test_the_rule_is_where_each_role_reads_it(self):
        base = SKILL.parent.parent
        if not (base / "VERSION").is_file() or not (base / "MANIFEST.json").is_file():
            self.skipTest("an installed project may customize these files")
        for rel in ("agents/planner.agent.md", "agents/executor.agent.md", *(
                "skills/%s/SKILL.md" % name for name in ("agent-workflow", "approval-gate", "change-assurance", "create-plan"))):
            self.assertIn("independent-review/SKILL.md", (base / rel).read_text(encoding="utf-8"), rel)


class ExampleTests(ReviewCase):
    def test_the_example_is_a_valid_round(self):
        example = json.loads((REVIEW / "review-record.example.json").read_text(encoding="utf-8"))
        self.put("r.json", example)
        record = cr.load_round(self.root / "r.json", example["round"], example["task_id"])
        self.assertEqual(len(record["findings"]), 2)


if __name__ == "__main__":
    unittest.main()
