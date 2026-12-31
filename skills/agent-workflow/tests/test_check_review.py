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
        verification = {"kind": "command", "instruction": self.COMMAND % plan["task_id"], "expected_result": "exit code 0",
                        "match": {"exit_code": 0}}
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


FIXED_F1 = finding(origin="pre-existing", status="fixed", check="test_total")


class ReviewRulesBase(ReviewCase):
    def rounds(self, last, **fields):
        for number in range(1, last + 1):
            record = self.round(number, **(fields if number == last else {}))
        return record

    def relabel(self, number):
        """Round ``number`` as if it was written before method 2.2.0."""
        rel = "%s/review/review.r%d.json" % (TASK, number)
        self.put(rel, dict(json.loads((self.root / rel).read_text(encoding="utf-8")), record_version="1.0"))

    def deferred(self, **fields):
        return finding(**dict({"origin": "pre-existing", "status": "deferred", "issue": "owner/repo#12",
                               "reason": "rare edge case, the feature works", "decided_by": "Ann"}, **fields))

    def pending(self, *args):
        out = io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(out):
            code = cr.main(["pending", *args, "--root", str(self.root)])
        return code, out.getvalue()


class ReviewRulesTests(ReviewRulesBase):
    """Method 2.2.0: the origin of a finding, the approach change from round 3, deferral from round 6, the promotion gate."""

    def test_start_writes_version_1_1_and_rounds_of_1_0_stay_valid(self):
        self.assertEqual(self.round()["record_version"], "1.1")
        old = dict(json.loads((self.root / TASK / "review/review.r1.json").read_text(encoding="utf-8")), record_version="1.0")
        self.put(TASK + "/review/review.r1.json", old)
        self.round(2)
        self.verdict(0, "PASS")

    def test_from_round_3_a_finding_needs_its_origin(self):
        self.rounds(3, findings=[finding(status="fixed", check="t")])
        self.verdict(2, "BLOCKED", "F1: origin must be correction or pre-existing")

    def test_rounds_of_1_0_need_no_origin(self):
        self.rounds(3, findings=[finding(status="fixed", check="t")])
        for number in (1, 2, 3):
            self.relabel(number)
        self.verdict(0, "PASS")

    def test_a_round_of_1_0_does_not_follow_one_of_1_1(self):
        self.rounds(4, findings=[finding(status="fixed", check="t")])
        self.relabel(4)
        self.verdict(2, "BLOCKED", "review.r4.json: record version 1.0 after a round of 1.1")

    def test_a_finding_caused_by_a_correction_names_it(self):
        for fields, message in (({}, "names no finding"), ({"from": "F9"}, "names no finding")):
            with self.subTest(**fields):
                self.setUp()
                self.round(findings=[finding(id="F2", origin="correction", status="fixed", check="t", **fields)])
                self.verdict(2, "BLOCKED", message)

    def test_the_origin_of_a_finding_does_not_change(self):
        self.round(findings=[finding(origin="correction", **{"from": "F0"}), finding(id="F0", origin="pre-existing")])
        self.round(2, findings=[finding(origin="pre-existing", status="fixed", check="t"), finding(id="F0", origin="pre-existing", status="fixed", check="t")])
        self.verdict(2, "BLOCKED", "F1: the origin cannot change")

    def test_rule_1_a_correction_that_brings_a_defect_from_round_3_changes_the_approach(self):
        fixed = finding(id="F2", origin="correction", status="fixed", check="t", **{"from": "F1"})
        self.rounds(3, findings=[FIXED_F1, fixed])
        self.verdict(1, "FAIL", "round 3 found F2 (wrong total), caused by a correction: a later round must record approach_change")
        record = self.round(4)
        self.verdict(1, "FAIL", "a later round must record approach_change")
        self.put(TASK + "/review/review.r4.json", dict(record, approach_change={"summary": "compute the total in one place", "approved_by": None, "findings": ["F2"]}))
        self.verdict(0, "PASS", "NOTE: approach changed in round 4: compute the total in one place")

    def test_rule_1_does_not_apply_before_round_3_nor_to_minor_or_pre_existing_findings(self):
        cases = ((2, {"origin": "correction", "from": "F1"}),
                 (3, {"origin": "correction", "from": "F1", "severity": "minor"}),
                 (3, {"origin": "pre-existing"}))
        for last, fields in cases:
            with self.subTest(last=last, **fields):
                self.setUp()
                self.rounds(last, findings=[FIXED_F1, finding(id="F2", status="fixed", check="t", **fields)])
                self.verdict(0, "PASS")

    def answered(self, number, verdict="PASS"):
        """Round ``number`` records the approach change that answers F2: only then the check passes."""
        self.verdict(1, "FAIL", "round 3 found F2 (wrong total), caused by a correction: a later round must record approach_change")
        self.round(number, approach_change={"summary": "one place for totals", "approved_by": None, "findings": ["F2"]})
        self.verdict(0, verdict, "approach changed in round %d" % number)

    def test_rule_1_applies_to_a_finding_rejected_without_a_correction(self):
        rejected = finding(id="F2", origin="correction", status="rejected", reason="false positive", **{"from": "F1"})
        self.rounds(3, findings=[FIXED_F1, rejected])
        self.answered(4)

    def test_rule_1_accepts_the_approach_change_in_a_later_round(self):
        fixed = finding(id="F2", origin="correction", status="fixed", check="t", **{"from": "F1"})
        self.rounds(3, findings=[FIXED_F1, fixed])
        self.round(4)
        self.verdict(1, "FAIL", "approach_change")
        self.round(5, approach_change={"summary": "one place for totals", "approved_by": None, "findings": ["F2"]})
        self.verdict(0, "PASS", "approach changed in round 5")

    def test_rule_1_needs_an_approach_change_that_names_the_finding(self):
        fixed = finding(id="F2", origin="correction", status="fixed", check="t", **{"from": "F1"})
        self.rounds(3, findings=[FIXED_F1, fixed])
        self.round(4, approach_change={"summary": "another change", "approved_by": None, "findings": ["F1"]})
        self.verdict(1, "FAIL", "a later round must record approach_change")

    def test_rule_1_applies_to_a_finding_accepted_by_a_person(self):
        accepted = finding(id="F2", origin="correction", status="accepted", reason="cosmetic", accepted_by="Ann", **{"from": "F1"})
        self.rounds(3, findings=[FIXED_F1, accepted])
        self.answered(4, "PASS_WITH_RESERVATIONS")

    def test_an_approach_change_is_described(self):
        for value in ({"summary": " ", "approved_by": None, "findings": ["F1"]}, {"summary": "x", "findings": ["F1"]},
                      {"summary": "x", "approved_by": "", "findings": ["F1"]}, {"summary": "x", "approved_by": None},
                      {"summary": "x", "approved_by": None, "findings": []}, "x"):
            with self.subTest(value=value):
                self.setUp()
                self.round(approach_change=value)
                self.verdict(2, "BLOCKED", "approach_change")

    def test_rule_2_from_round_6_a_pre_existing_finding_is_deferred_to_an_issue(self):
        self.rounds(6, findings=[self.deferred()])
        self.verdict(0, "PASS", "DEFERRED: F1 (wrong total): owner/repo#12, decided by Ann")
        self.verdict(0, "PASS", "Created", command="close")
        closing = json.loads((self.root / TASK / "review/close.r1.json").read_text(encoding="utf-8"))
        self.assertEqual(closing["deferred"], [{"id": "F1", "summary": "wrong total", "issue": "owner/repo#12"}])

    def test_rule_2_limits(self):
        for last, fields, message in (
                (5, {}, "deferred before round 6"),
                (6, {"origin": "correction", "from": "F1", "id": "F2"}, "caused by a correction cannot be deferred"),
                (6, {"severity": "minor"}, "only an important finding is deferred"),
                (6, {"issue": " "}, "deferred without an issue"),
                (6, {"reason": None}, "deferred without a reason"),
                (6, {"decided_by": None}, "deferred without naming who decided"),
        ):
            with self.subTest(message):
                self.setUp()
                self.rounds(last, findings=[FIXED_F1, self.deferred(**fields)] if fields.get("id") else [self.deferred(**fields)])
                self.verdict(1, "FAIL", message)

    def test_a_round_of_1_0_cannot_defer(self):
        record = self.rounds(6, findings=[self.deferred()])
        self.put(TASK + "/review/review.r6.json", dict(record, record_version="1.0"))
        self.verdict(2, "BLOCKED", "deferred needs record version 1.1")

    def test_pending_lists_deferred_findings_until_a_later_round_fixes_them(self):
        self.assertEqual(self.pending(), (0, "PENDING: none\n"))
        self.rounds(6, findings=[self.deferred()])
        for args in ((), (SLUG,)):
            code, out = self.pending(*args)
            self.assertEqual(code, 1, out)
            self.assertIn("PENDING: 1 deferred finding(s)", out)
            self.assertIn("orders: F1 (wrong total): owner/repo#12", out)
        self.put("src/a.py", "fixed\n")
        self.round(7, findings=[finding(origin="pre-existing", status="fixed", check="test_total")])
        self.assertEqual(self.pending(), (0, "PENDING: none\n"))
        self.verdict(0, "PASS")

    def test_a_deferred_finding_leaves_the_gate_only_when_fixed(self):
        self.rounds(6, findings=[self.deferred()])
        record = self.round(7, findings=[finding(origin="pre-existing", status="accepted", reason="later", accepted_by="Ann")])
        self.verdict(1, "FAIL", "F1 (wrong total) was deferred: only a fix settles it")
        code, out = self.pending()
        self.assertEqual(code, 1, out)
        self.put(TASK + "/review/review.r7.json", dict(record, findings=[finding(origin="pre-existing", status="rejected", reason="not a defect")]))
        self.verdict(1, "FAIL", "was deferred: only a fix settles it")
        self.assertEqual(self.pending()[0], 1)

    def test_a_wrong_deferral_can_be_corrected_by_a_later_round(self):
        self.rounds(6, findings=[self.deferred(severity="minor")])
        self.verdict(1, "FAIL", "only an important finding is deferred")
        self.round(7, findings=[finding(severity="minor", origin="pre-existing")])
        self.verdict(0, "PASS")
        self.assertEqual(self.pending(), (0, "PENDING: none\n"))

    def test_a_deferral_before_round_6_is_judged_on_the_last_status(self):
        self.rounds(5, findings=[self.deferred()])
        self.verdict(1, "FAIL", "deferred before round 6")
        self.assertEqual(self.pending()[0], 1)
        self.put("src/a.py", "fixed\n")
        self.round(6, findings=[finding(origin="pre-existing", status="fixed", check="test_total")])
        self.verdict(0, "PASS")

    def test_a_reopened_deferral_keeps_its_issue_and_the_closing_agrees_with_pending(self):
        self.rounds(6, findings=[self.deferred()])
        self.round(7, findings=[finding(origin="pre-existing", severity="minor", reason="only cosmetic after all")])
        code, out = self.pending()
        self.assertEqual(code, 1, out)
        self.assertIn("F1 (wrong total): owner/repo#12", out)
        self.verdict(0, "PASS", "DEFERRED: F1 (wrong total): owner/repo#12, decided by Ann (now open, minor)")
        self.verdict(0, "PASS", "Created", command="close")
        closing = json.loads((self.root / TASK / "review/close.r1.json").read_text(encoding="utf-8"))
        self.assertEqual(closing["deferred"], [{"id": "F1", "summary": "wrong total", "issue": "owner/repo#12"}])

    def test_start_writes_only_the_fields_of_a_finding(self):
        self.rounds(6, findings=[self.deferred()])
        self.round(7, findings=[finding(origin="pre-existing", severity="minor", reason="only cosmetic after all")])
        record = self.round(8)
        self.assertEqual([sorted(item) for item in record["findings"]],
                         [["id", "origin", "reason", "severity", "status", "summary"]])

    def test_a_fix_without_its_check_does_not_settle_a_deferral(self):
        self.rounds(6, findings=[self.deferred()])
        self.round(7, findings=[finding(origin="pre-existing", status="fixed")])
        self.verdict(1, "FAIL", "fixed without naming the check")
        code, out = self.pending()
        self.assertEqual(code, 1, out)
        self.assertIn("F1 (wrong total): owner/repo#12", out)

    def test_a_deferral_that_breaks_rule_2_stops_the_gate(self):
        self.rounds(6, findings=[self.deferred(decided_by=None)])
        self.verdict(1, "FAIL", "deferred without naming who decided")
        code, out = self.pending()
        self.assertEqual(code, 1, out)
        self.assertIn("F1 (wrong total) is deferred without naming who decided", out)

    def test_a_fix_with_its_check_closes_the_deferral_for_good(self):
        self.rounds(6, findings=[self.deferred()])
        self.round(7, findings=[finding(origin="pre-existing", status="fixed", check="test_total")])
        record = self.round(8, findings=[finding(origin="pre-existing", status="rejected", reason="not a defect after all")])
        self.verdict(0, "PASS")
        self.assertEqual(self.pending(), (0, "PENDING: none\n"))
        self.put(TASK + "/review/review.r8.json", dict(record, findings=[finding(origin="pre-existing")]))
        self.verdict(1, "FAIL", "important and open")
        code, out = self.pending()
        self.assertEqual(code, 1, out)
        self.assertNotIn("owner/repo#12", out)

    def test_rule_1_is_not_avoided_by_lowering_the_finding(self):
        self.rounds(3, findings=[FIXED_F1, finding(id="F2", origin="correction", **{"from": "F1"})])
        self.round(4, findings=[finding(id="F2", origin="correction", severity="minor", reason="small", status="fixed", check="t",
                                        **{"from": "F1"})])
        self.verdict(1, "FAIL", "a later round must record approach_change")

    def test_rule_1_is_not_avoided_by_rejecting_a_patched_finding(self):
        patched = finding(id="F2", origin="correction", status="fixed", check="t", **{"from": "F1"})
        self.rounds(3, findings=[FIXED_F1, patched])
        self.round(4, findings=[dict(patched, status="rejected", reason="fine after all")])
        self.verdict(1, "FAIL", "a later round must record approach_change")

    def test_rule_1_is_not_avoided_by_lowering_and_accepting_without_a_name(self):
        caused = finding(id="F2", origin="correction", **{"from": "F1"})
        self.rounds(3, findings=[FIXED_F1, caused])
        self.round(4, findings=[dict(caused, severity="minor", status="accepted", reason="small")])
        self.answered(5)

    def test_rule_1_is_not_avoided_by_rejecting_a_finding_fixed_without_a_check(self):
        caused = finding(id="F2", origin="correction", **{"from": "F1"})
        self.rounds(3, findings=[FIXED_F1, dict(caused, status="fixed")])
        self.round(4, findings=[dict(caused, status="rejected", reason="fine after all")])
        self.answered(5)

    def test_pending_is_blocked_when_there_is_no_folder_of_tasks(self):
        out = io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(out):
            code = cr.main(["pending", "--root", str(self.root / "elsewhere")])
        self.assertEqual(code, 2, out.getvalue())
        self.assertIn("no WORKFLOW_HANDOFFS folder in", out.getvalue())
        self.assertNotIn("PENDING", out.getvalue())

    def test_pending_names_an_unreadable_review_and_still_lists_the_others(self):
        self.rounds(6, findings=[self.deferred()])
        self.put("WORKFLOW_HANDOFFS/aaa/review/review.r1.json", "{}")
        self.put("WORKFLOW_HANDOFFS/zzz/review-2/review.r1.json", "not json")
        code, out = self.pending()
        self.assertEqual(code, 2, out)
        for item in ("PENDING: 1 deferred finding(s)", "orders: F1", "REVIEW: BLOCKED", "aaa: review.r1.json: ", "zzz/review-2: "):
            self.assertIn(item, out)

    def test_pending_never_says_none_when_a_review_is_unreadable(self):
        self.put("WORKFLOW_HANDOFFS/aaa/review/review.r1.json", "{}")
        code, out = self.pending()
        self.assertEqual(code, 2, out)
        self.assertNotIn("PENDING", out)

    def test_the_exit_code_accepts_only_what_a_named_person_accepted(self):
        """The criterion of a review step is the exit code alone: a reservation passes when somebody signed it."""
        signed = finding(origin="pre-existing", status="accepted", reason="rare", accepted_by="Ann")
        record = self.round(findings=[{key: value for key, value in signed.items() if key != "accepted_by"}])
        self.verdict(1, "FAIL", "accepted without naming who accepted it")
        self.put(TASK + "/review/review.r1.json", dict(record, findings=[signed]))
        self.verdict(0, "PASS_WITH_RESERVATIONS", "accepted by Ann", command="close")
        self.put("src/new.py", "three\n")
        self.report("S3", 1, ["src/new.py"])
        self.verdict(1, "FAIL", "src/new.py was changed by the task and not reviewed")
        self.round(2)
        self.verdict(0, "PASS_WITH_RESERVATIONS", "accepted by Ann")

    def test_pending_reads_every_review_folder_of_every_task(self):
        for number in range(1, 7):
            self.round(number, folder="review-2", **({"findings": [self.deferred()]} if number == 6 else {}))
        self.put("WORKFLOW_HANDOFFS/other/notes.md", "no review here\n")
        code, out = self.pending()
        self.assertEqual(code, 1, out)
        self.assertIn("orders/review-2: F1", out)


class ApproachRequestTests(ReviewRulesBase):
    """Rule 1 looks at the rounds that ask for an answer, not at the round where the finding was born."""

    ASKS = "round %d found F2 (wrong total), caused by a correction: a later round must record approach_change"

    def caused(self, **fields):
        return finding(**dict({"id": "F2", "origin": "correction", "from": "F1"}, **fields))

    def history(self, *rounds):
        """One round for each item: the state of F2 in that round, None when the round does not name it."""
        for number, item in enumerate(rounds, 1):
            fields = dict(item or {})
            change = fields.pop("change", None)
            version = fields.pop("version", None)
            extra = {} if change is None else {"approach_change": {"summary": "one place for totals", "approved_by": None, "findings": ["F2"]}}
            found = [FIXED_F1] if number == 1 else []
            self.round(number, findings=found + ([self.caused(**fields)] if fields else []), **extra)
            if version:
                self.relabel(number)

    FIXED = {"status": "fixed", "check": "t"}
    OPEN = {"status": "open"}

    def test_a_finding_raised_to_important_from_round_3_asks_for_a_new_approach(self):
        self.history(None, dict(self.OPEN, severity="minor"), None, self.OPEN, self.FIXED)
        self.verdict(1, "FAIL", self.ASKS % 4)
        self.round(6, approach_change={"summary": "one place", "approved_by": None, "findings": ["F2"]})
        self.verdict(0, "PASS")

    def test_a_finding_reopened_after_its_approach_change_asks_for_another(self):
        self.history(None, None, self.OPEN, dict(self.FIXED, change=1), self.OPEN, self.FIXED)
        self.verdict(1, "FAIL", self.ASKS % 5)
        self.assertNotIn(self.ASKS % 3, self.run_tool("check")[1])
        self.round(7, approach_change={"summary": "another place", "approved_by": None, "findings": ["F2"]})
        self.verdict(0, "PASS")

    def test_a_finding_of_round_2_still_open_in_round_3_asks_for_a_new_approach(self):
        self.history(None, self.OPEN, self.OPEN, self.FIXED)
        self.verdict(1, "FAIL", self.ASKS % 3)

    def test_a_finding_of_round_2_fixed_in_round_3_asks_nothing(self):
        self.history(None, self.OPEN, self.FIXED)
        self.verdict(0, "PASS")

    def test_a_finding_left_out_of_a_round_stays_open_there(self):
        self.history(None, self.OPEN, None, self.FIXED)
        self.verdict(1, "FAIL", self.ASKS % 3)

    def test_a_settled_finding_left_out_of_a_round_asks_nothing(self):
        self.history(None, self.FIXED, None, None)
        self.verdict(0, "PASS")

    def test_a_request_runs_while_the_finding_stays_open(self):
        self.history(None, None, self.OPEN, dict(self.OPEN, change=1), self.OPEN, self.FIXED)
        self.verdict(0, "PASS")

    def test_a_finding_reopened_as_minor_asks_nothing_more(self):
        self.history(None, None, self.OPEN, dict(self.FIXED, change=1), dict(self.OPEN, severity="minor", reason="small"))
        self.verdict(0, "PASS")

    def test_rounds_of_1_0_never_ask(self):
        old = {"version": "1.0"}
        self.history(old, old, dict(self.OPEN, **old), self.FIXED)
        self.verdict(0, "PASS")

    def test_a_finding_of_1_0_still_open_in_a_round_of_1_1_asks_there(self):
        old = {"version": "1.0"}
        self.history(old, old, dict(self.OPEN, **old), self.OPEN, self.FIXED)
        self.verdict(1, "FAIL", self.ASKS % 4)

    def test_an_entry_of_1_0_copied_with_its_origin_asks_nothing(self):
        old = {"version": "1.0"}
        self.history(old, old, old, {"status": "accepted", "reason": "rare", "accepted_by": "Ann", "version": "1.0"}, self.FIXED)
        self.verdict(0, "PASS")

    def test_fields_of_1_1_are_ignored_in_rounds_of_1_0(self):
        for fields, extra in (({"origin": "correction"}, {}), ({"origin": 7, "from": []}, {}), ({}, {"approach_change": "we changed it"})):
            with self.subTest(fields=fields, extra=extra):
                self.setUp()
                self.round(findings=[finding(status="fixed", check="t", **fields)], **extra)
                self.relabel(1)
                self.verdict(0, "PASS")
                self.assertEqual(self.pending(), (0, "PENDING: none\n"))
                self.round(2)
                self.verdict(0, "PASS")

    def test_the_origin_given_after_1_0_may_differ_from_the_one_ignored(self):
        self.round(findings=[finding(origin="correction")])
        self.relabel(1)
        self.round(2, findings=[finding(origin="pre-existing", status="fixed", check="t")])
        self.verdict(0, "PASS")


class PromotionGateTests(ReviewRulesBase):
    """What ``pending`` reads: every review folder of every task, whole, and nothing that is not a review."""

    FOLDERS = TASK + "/review-folders.json"

    def unfinished(self, folder="review"):
        code, out = self.run_tool("start", "--dir", folder)
        self.assertEqual(code, 0, out)

    def declare(self, *items, **fields):
        entry = {"folder": "review", "by": "review-2", "reason": "started over", "decided_by": "Ann"}
        self.put(self.FOLDERS, {"replaced": [dict(entry, **item) for item in (items or ({},))], **fields})

    def link(self, rel, target):
        try:
            os.symlink(str(target), str(self.root / rel), target_is_directory=not Path(target).is_file())
        except (OSError, NotImplementedError) as error:
            self.skipTest("symbolic links not available: %s" % error)

    def gate(self, code, *texts, absent=()):
        found, out = self.pending()
        self.assertEqual(found, code, out)
        for item in texts:
            self.assertIn(item, out)
        for item in absent:
            self.assertNotIn(item, out)
        return out

    # a closing proves its rounds

    def test_a_round_lost_after_its_closing_blocks_every_command(self):
        self.rounds(6, findings=[self.deferred()])
        self.verdict(0, "PASS", "Created", command="close")
        (self.root / TASK / "review/review.r6.json").unlink()
        message = "close.r1.json closed round 6, but only 5 round(s) are present"
        self.gate(2, message, absent=("PENDING",))
        for command in ("check", "close"):
            self.verdict(2, "BLOCKED", message, command=command)
        code, out = self.run_tool("start")
        self.assertEqual(code, 2, out)
        self.assertIn(message, out)

    def test_a_closing_without_any_round_blocks_the_gate(self):
        self.round()
        self.verdict(0, "PASS", "Created", command="close")
        (self.root / TASK / "review/review.r1.json").unlink()
        self.gate(2, "orders: close.r1.json closed round 1, but only 0 round(s) are present")

    # important findings still open

    def test_the_gate_lists_important_findings_still_open(self):
        self.round(findings=[finding(origin="pre-existing"), finding(id="F2", severity="minor", summary="typo")])
        self.gate(1, "PENDING: 1 problem(s)\n", "orders: F1 (wrong total) is important and open", absent=("F2", "deferred"))

    def test_a_deferred_finding_reopened_after_its_fix_is_listed_as_open(self):
        self.rounds(6, findings=[self.deferred()])
        self.round(7, findings=[finding(origin="pre-existing", status="fixed", check="test_total")])
        self.gate(0, "PENDING: none")
        self.round(8, findings=[finding(origin="pre-existing")])
        self.gate(1, "orders: F1 (wrong total) is important and open", absent=("owner/repo#12", "deferred"))

    def test_a_deferred_finding_reopened_before_its_fix_keeps_its_issue(self):
        self.rounds(6, findings=[self.deferred()])
        self.round(7, findings=[finding(origin="pre-existing")])
        self.gate(1, "PENDING: 1 deferred finding(s), 1 problem(s)\n", "F1 (wrong total): owner/repo#12", "F1 (wrong total) is important and open")

    def test_the_gate_judges_the_findings_as_check_does(self):
        cases = (
            ((dict(status="fixed"),), "fixed without naming the check"),
            ((dict(status="rejected"),), "is rejected without a reason"),
            ((dict(status="accepted", accepted_by="Ann"),), "is accepted without a reason"),
            ((dict(status="accepted", reason="rare"),), "accepted without naming who accepted it"),
            ((None, None, dict(status="fixed", check="t", origin="correction", **{"from": "F0"})), "a later round must record approach_change"),
        )
        for states, message in cases:
            with self.subTest(message):
                self.setUp()
                for number, state in enumerate(states, 1):
                    known = [finding(id="F0", summary="first", origin="pre-existing", status="fixed", check="t")]
                    self.round(number, findings=known + ([finding(**dict({"origin": "pre-existing"}, **state))] if state else []))
                self.verdict(1, "FAIL", message)
                self.gate(1, "PENDING: 1 problem(s)\n", message)

    def test_the_gate_knows_the_reservations_that_the_project_forbids(self):
        self.round(findings=[finding(origin="pre-existing", status="accepted", reason="rare", accepted_by="Ann")])
        self.gate(0, "PENDING: none")
        self.verdict(0, "PASS_WITH_RESERVATIONS")
        self.put(".agent-workflow/review.json", {"forbid_reservations": True})
        self.verdict(1, "FAIL", "this project forbids reservations")
        self.gate(1, "this project forbids reservations")
        self.put(".agent-workflow/review.json", "not json")
        self.gate(2, ".agent-workflow/review.json")

    def test_a_setting_that_cannot_be_read_hides_no_finding(self):
        self.rounds(6, findings=[self.deferred()])
        self.put(".agent-workflow/review.json", "not json")
        self.gate(2, ".agent-workflow/review.json", "owner/repo#12")

    def test_deferred_and_open_findings_are_counted_apart(self):
        self.rounds(6, findings=[self.deferred(), finding(id="F2", summary="lost row", origin="pre-existing")])
        self.gate(1, "PENDING: 1 deferred finding(s), 1 problem(s)\n")

    # folders replaced

    def test_a_replaced_folder_is_not_judged_and_is_named(self):
        self.round(findings=[finding(origin="pre-existing")])
        self.round(folder="review-2")
        self.gate(1, "orders: F1 (wrong total) is important and open")
        self.declare()
        self.gate(0, "PENDING: none", "NOTE: orders/review is replaced by orders/review-2, decided by Ann: started over", absent=("BLOCKED",))

    def test_the_note_names_what_a_replaced_folder_left_unsettled(self):
        self.rounds(6, findings=[self.deferred(), finding(id="F2", summary="lost row", origin="pre-existing")])
        self.round(folder="review-2")
        self.declare()
        self.gate(0, "PENDING: none", "left there: F1, F2")

    def test_the_note_names_the_reservations_that_the_project_forbids(self):
        self.round(findings=[finding(origin="pre-existing", status="accepted", reason="rare", accepted_by="Ann")])
        self.round(folder="review-2")
        self.declare()
        out = self.gate(0, "is replaced")
        self.assertNotIn("left there", out)
        self.put(".agent-workflow/review.json", {"forbid_reservations": True})
        self.gate(0, "left there: F1")

    def test_a_replaced_folder_that_cannot_be_read_whole_blocks(self):
        self.round(findings=[finding(origin="pre-existing")])
        self.round(2, findings=[finding(id="F9", summary="lost row", origin="pre-existing")])
        self.round(folder="review-2")
        self.declare()
        self.gate(0, "left there: F1, F9")
        first, second = (self.root / TASK / ("review/review.r%d.json" % number) for number in (1, 2))
        for path in (first, second):
            with self.subTest(path=path.name):
                content = path.read_text(encoding="utf-8")
                path.write_text(content.replace('"one..two"', '""'), encoding="utf-8")
                self.gate(2, "orders/review: %s: compared" % path.name, "delete the last round if it was never completed", absent=("PENDING", "NOTE"))
                path.write_text(content, encoding="utf-8")
        first.unlink()
        self.gate(2, "orders/review: ", absent=("PENDING", "NOTE"))

    def test_an_unfinished_round_of_a_replaced_folder_is_deleted(self):
        self.round()
        self.unfinished()
        self.round(folder="review-2")
        self.declare()
        self.gate(2, "orders/review: review.r2.json")
        (self.root / TASK / "review/review.r2.json").unlink()
        self.gate(0, "PENDING: none")

    def test_a_replaced_folder_left_without_rounds_leaves_the_declaration(self):
        self.unfinished()
        self.round(folder="review-2")
        self.declare()
        self.gate(2, "if it was the only one, remove its item from review-folders.json too")
        (self.root / TASK / "review/review.r1.json").unlink()
        self.gate(2, "review holds no review: correct or remove the item")
        (self.root / self.FOLDERS).unlink()
        self.gate(0, "PENDING: none")

    def test_the_folder_that_replaces_is_judged(self):
        self.round()
        self.round(folder="review-2", findings=[finding(origin="pre-existing")])
        self.declare()
        self.gate(1, "orders/review-2: F1 (wrong total) is important and open")

    def test_replaced_folders_may_form_a_chain(self):
        self.round(findings=[finding()])
        self.round(folder="review-2", findings=[finding()])
        self.round(folder="review-3")
        self.declare({}, {"folder": "review-2", "by": "review-3"})
        self.gate(0, "PENDING: none", "orders/review is replaced", "orders/review-2 is replaced")

    def test_a_wrong_declaration_blocks_and_replaces_nothing(self):
        for items, message in (
                (({"by": "review-9"},), "review-9 holds no review"),
                (({"folder": "review-9"},), "review-9 holds no review"),
                (({"by": "review"},), "replaced in a circle"),
                (({}, {"folder": "review-2", "by": "review"}), "replaced in a circle"),
                (({}, {}), "review is replaced twice"),
                (({"reason": " "},), "needs folder, by, reason and decided_by"),
                (({"decided_by": None},), "needs folder, by, reason and decided_by"),
                (({"note": "x"},), "needs folder, by, reason and decided_by"),
                (({"folder": "../orders/review"},), "path outside the project"),
        ):
            with self.subTest(message=message, items=items):
                self.setUp()
                self.round(findings=[finding()])
                self.round(folder="review-2")
                self.declare(*items)
                self.gate(2, "orders: review-folders.json: ", message, "orders: F1 (wrong total) is important and open", absent=("NOTE",))

    def test_a_folder_is_not_replaced_by_an_unfinished_review(self):
        self.round(findings=[finding()])
        self.unfinished("review-2")
        self.declare()
        self.gate(2, "review-2 holds no completed review", "orders: F1", absent=("NOTE",))

    def test_a_malformed_declaration_blocks(self):
        for content in ("not json", [], {}, {"replaced": {}}, {"replaced": ["review"]}, {"replaced": [], "other": 1}):
            with self.subTest(content=content):
                self.put(self.FOLDERS, content)
                self.gate(2, "orders: review-folders.json", absent=("PENDING",))

    def test_check_does_not_read_the_declaration(self):
        self.round()
        self.put(self.FOLDERS, "not json")
        self.verdict(0, "PASS")

    # which folders are reviews

    def test_a_copy_of_a_round_is_renamed(self):
        for folder in ("/evidence", ""):
            with self.subTest(folder=folder):
                self.setUp()
                self.round()
                self.put(TASK + folder + "/review.r2.json", "a copy")
                self.gate(2, "orders%s: " % (folder or "/."), "if it is a copy, rename the file")
                (self.root / TASK / folder.strip("/") / "review.r2.json").rename(self.root / TASK / folder.strip("/") / "copy-of-review.r2.json")
                self.gate(0, "PENDING: none")

    def test_evidence_of_a_step_called_review_is_not_a_round(self):
        self.round()
        for name in ("review.result.r1.json", "close.report.r2.json"):
            self.put(TASK + "/evidence/" + name, "{}")
        self.gate(0, "PENDING: none")

    def test_a_round_with_a_wrong_name_blocks_as_check_does(self):
        self.round(findings=[finding(origin="pre-existing")])
        folder = self.root / TASK / "review"
        before = "review.r1.json"
        for name in ("review.r01.json", "review.r1.bak.json", "review.rone.json", "review.r1.r2.json", "close.r01.json"):
            with self.subTest(name=name):
                (folder / before).rename(folder / name)
                before = name
                self.gate(2, "orders: %s: the name must be" % name, absent=("PENDING",))
                self.verdict(2, "BLOCKED", "the name must be")
        (folder / before).rename(self.root / TASK / "review.r01.json")
        self.gate(2, "orders/.: review.r01.json: the name must be", absent=("PENDING",))

    def test_a_review_kept_in_evidence_is_judged(self):
        self.round(folder="evidence/review", findings=[finding(origin="pre-existing")])
        self.gate(1, "orders/evidence/review: F1 (wrong total) is important and open")

    def test_a_review_in_any_other_folder_is_read(self):
        self.put(TASK + "/parts/evidence/review.r1.json", "{}")
        self.gate(2, "orders/parts/evidence: ")
        shutil.rmtree(str(self.root / TASK / "parts"))
        self.round(folder="change/review-r2", findings=[finding(origin="pre-existing")])
        self.gate(1, "orders/change/review-r2: F1 (wrong total) is important and open")

    def test_a_review_folder_cannot_be_a_link(self):
        self.rounds(6, findings=[self.deferred()])
        self.link("probe", self.root)  # without links the whole test is skipped, before anything is moved
        (self.root / "probe").unlink()
        for place in (self.root / "kept", self.root / "WORKFLOW_HANDOFFS/zeta/kept"):
            with self.subTest(place=place.name):
                place.parent.mkdir(exist_ok=True)
                folder = self.root / TASK / "review"
                shutil.move(str(folder), str(place))
                self.link(TASK + "/review", place)
                message = "orders/review: a link to a folder"
                self.gate(2, message, absent=("PENDING",))
                code, out = self.pending(SLUG)
                self.assertEqual(code, 2, out)
                self.assertIn(message, out)
                for command in ("start", "check", "close"):
                    code, out = self.run_tool(command)
                    self.assertEqual(code, 2, out)
                    self.assertIn("a link to a folder", out)
                folder.unlink()
                shutil.move(str(place), str(folder))
                self.gate(1, "orders: F1 (wrong total): owner/repo#12")

    def test_a_link_to_a_folder_inside_a_task_blocks(self):
        self.round(findings=[finding(origin="pre-existing")])
        (self.root / "store").mkdir()
        self.round(folder="deep/review", findings=[finding(origin="pre-existing")])
        shutil.move(str(self.root / TASK / "deep"), str(self.root / "store/deep"))
        (self.root / "WORKFLOW_HANDOFFS/zeta").mkdir()
        for target in (self.root / TASK, self.root, self.root / "store"):
            with self.subTest(target=target.name):
                self.link("WORKFLOW_HANDOFFS/zeta/other", target)
                out = self.gate(2, "zeta/other: a link to a folder", "orders: F1 (wrong total) is important and open")
                self.assertEqual(out.count("F1"), 1)
                (self.root / "WORKFLOW_HANDOFFS/zeta/other").unlink()

    def test_a_link_to_a_file_is_ignored(self):
        self.round()
        (self.root / "notes.md").write_text("x", encoding="utf-8")
        self.link(TASK + "/notes.md", self.root / "notes.md")
        self.gate(0, "PENDING: none")

    def test_the_handoffs_folder_may_be_a_link_out_of_the_project(self):
        self.round()
        store = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, str(store), True)
        shutil.move(str(self.root / "WORKFLOW_HANDOFFS"), str(store / "handoffs"))
        self.link("WORKFLOW_HANDOFFS", store / "handoffs")
        self.verdict(0, "PASS")
        self.gate(0, "PENDING: none")

    def test_a_task_folder_may_be_a_link(self):
        self.round(findings=[finding(origin="pre-existing")])
        shutil.move(str(self.root / TASK), str(self.root / "kept"))
        self.link(TASK, self.root / "kept")
        self.gate(1, "orders: F1 (wrong total) is important and open")

    def test_a_link_that_cannot_be_followed_hides_nothing(self):
        self.rounds(6, findings=[self.deferred()])
        self.link(TASK + "/again", "again")
        self.gate(2, "orders/again: ", "orders: F1 (wrong total): owner/repo#12")

    def test_a_link_to_its_own_task_ends(self):
        self.round()
        self.link(TASK + "/loop", self.root / TASK)
        self.gate(2, "orders/loop: a link to a folder", absent=("PENDING",))

    def test_a_broken_link_is_named(self):
        self.link(TASK + "/review", self.root / "gone")
        self.gate(2, "orders/review: broken link", absent=("PENDING",))

    def test_a_task_that_is_a_broken_link_is_named(self):
        self.link("WORKFLOW_HANDOFFS/moved", self.root / "gone")
        self.gate(2, "moved: broken link", absent=("PENDING",))

    @unittest.skipIf(os.name == "nt" or not hasattr(os, "geteuid") or os.geteuid() == 0, "needs folder permissions")
    def test_a_folder_that_cannot_be_read_is_named_and_hides_nothing(self):
        self.rounds(6, findings=[self.deferred()])
        self.put("WORKFLOW_HANDOFFS/zzz/review/review.r1.json", "{}")
        closed = self.root / "WORKFLOW_HANDOFFS/zzz/review"
        self.addCleanup(closed.chmod, 0o700)
        for mode in (0o000, 0o400):
            closed.chmod(mode)
            self.gate(2, "zzz", "orders: F1", "REVIEW: BLOCKED")

    @unittest.skipIf(os.name == "nt" or not hasattr(os, "geteuid") or os.geteuid() == 0, "needs folder permissions")
    def test_a_task_that_cannot_be_entered_is_named_on_every_python(self):
        self.round(findings=[finding(origin="pre-existing")])
        task = self.root / TASK
        self.addCleanup(task.chmod, 0o700)
        task.chmod(0o400)
        self.gate(2, "orders/review: ", absent=("PENDING",))
        with mock.patch.object(Path, "is_dir", lambda path: os.path.isdir(str(path))):  # Python 3.14: False on every error
            self.gate(2, "orders/review: ", absent=("PENDING",))


class ForbiddenReservationsTests(ReviewCase):
    """``.agent-workflow/review.json``: a project may forbid the reservations that a person can avoid."""

    SETTING = ".agent-workflow/review.json"
    SIGNED = dict(origin="pre-existing", status="accepted", reason="rare", accepted_by="Ann")

    def forbid(self, value=True):
        self.put(self.SETTING, {"forbid_reservations": value})

    def test_an_accepted_finding_fails_the_check_and_the_closing(self):
        self.round(findings=[finding(**self.SIGNED)])
        self.forbid(False)
        self.verdict(0, "PASS_WITH_RESERVATIONS", "accepted by Ann")
        self.forbid()
        for command in ("check", "close"):
            out = self.verdict(1, "FAIL", "F1 (wrong total) is important and accepted by Ann", "forbids reservations", command=command)
            self.assertNotIn("RESERVATION:", out)
        self.assertFalse((self.root / TASK / "review/close.r1.json").exists())
        self.round(2, findings=[finding(origin="pre-existing", status="fixed", check="t")])
        self.verdict(0, "PASS")

    def test_a_file_accepted_without_a_review_fails(self):
        record = self.round(acceptance={"accepted_by": "Ann", "statement": "one word"})
        record["files"][0]["reviewed"] = False
        self.put(TASK + "/review/review.r1.json", record)
        self.verdict(0, "PASS_WITH_RESERVATIONS")
        self.forbid()
        self.verdict(1, "FAIL", "src/a.py was not reviewed in its last form, accepted by Ann", "forbids reservations")
        record["files"][0]["reviewed"] = True
        self.put(TASK + "/review/review.r1.json", record)
        self.verdict(0, "PASS")

    def test_minor_findings_and_deferrals_are_not_reservations(self):
        self.forbid()
        for number in range(1, 7):
            self.round(number)
        self.round(7, findings=[
            finding(severity="minor", **self.SIGNED),
            finding(id="F2", origin="pre-existing", status="deferred", issue="o/r#1", reason="rare", decided_by="Ann")])
        self.verdict(0, "PASS", "DEFERRED: F2")

    def test_work_that_cannot_do_better_still_passes_with_a_signature(self):
        self.forbid()
        signed = {"accepted_by": "Ann", "statement": "I read it"}
        record = self.round()
        self.put(TASK + "/review/review.r1.json", dict(
            record, files=[], excluded=[{"path": item["path"], "reason": "generated"} for item in record["files"]], acceptance=signed))
        self.verdict(0, "PASS_WITH_RESERVATIONS", "every changed path is excluded")
        for step in ("S1", "S2"):
            self.report(step, 1, [])
        self.put(TASK + "/review/review.r1.json", dict(record, files=[], acceptance=signed))
        self.verdict(0, "PASS_WITH_RESERVATIONS", "there is no work to review")

    def test_closed_work_is_not_judged_again(self):
        record = self.round(findings=[finding(**self.SIGNED)], acceptance={"accepted_by": "Ann", "statement": "one word"})
        record["files"][0]["reviewed"] = False
        self.put(TASK + "/review/review.r1.json", record)
        self.verdict(0, "PASS_WITH_RESERVATIONS", command="close")
        self.forbid()
        self.verdict(0, "PASS_WITH_RESERVATIONS")
        self.put("src/new.py", "three\n")
        self.report("S3", 1, ["src/new.py"])
        self.round(2)
        self.verdict(0, "PASS_WITH_RESERVATIONS")
        self.round(3, findings=[finding(id="F2", summary="new defect", **self.SIGNED)])
        out = self.verdict(1, "FAIL", "F2 (new defect) is important and accepted by Ann")
        self.assertIn("RESERVATION: F1", out)

    def test_a_malformed_setting_is_blocked_and_never_ignored(self):
        self.round()
        for content in ("", "not json", "[]", "{}", "null", '{"forbid_reservations": "yes"}', '{"forbid_reservations": 1}',
                        '{"forbid_reservation": true}', '{"forbid_reservations": true, "other": 1}'):
            with self.subTest(content=content):
                self.put(self.SETTING, content)
                for command in ("check", "close"):
                    self.verdict(2, "BLOCKED", self.SETTING, command=command)
        (self.root / self.SETTING).unlink()
        self.verdict(0, "PASS")

    def test_a_setting_that_leads_nowhere_is_blocked(self):
        self.round()
        path = self.root / self.SETTING
        path.mkdir(parents=True)
        self.verdict(2, "BLOCKED", self.SETTING)
        path.rmdir()
        try:
            path.symlink_to(self.root / "missing.json")
        except (OSError, NotImplementedError):
            self.skipTest("symbolic links are not available")
        self.verdict(2, "BLOCKED", self.SETTING)


class ExampleTests(ReviewCase):
    def test_the_example_is_a_valid_round(self):
        example = json.loads((REVIEW / "review-record.example.json").read_text(encoding="utf-8"))
        self.put("r.json", example)
        record = cr.load_round(self.root / "r.json", example["round"], example["task_id"])
        self.assertEqual(len(record["findings"]), 2)


if __name__ == "__main__":
    unittest.main()
