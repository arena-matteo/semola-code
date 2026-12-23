"""Tests for check_reviewed_files.py, in a throwaway git repository with a branch `work` cut from `dev`."""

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
import check_reviewed_files as crf  # noqa: E402

TASK = "WORKFLOW_HANDOFFS/t"
CHANGED = "not the form read by the last round of " + TASK + "/review"
LINES = "".join(f"line {n}\n" for n in range(1, 21))


class CheckReviewedFilesTest(unittest.TestCase):
    def setUp(self) -> None:
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        self.addCleanup(os.chdir, os.getcwd())
        os.chdir(self.root)
        self.git("init", "-q", "-b", "dev")
        self.git("config", "user.email", "ci@users.noreply.github.com")
        self.git("config", "user.name", "ci")
        self.git("config", "commit.gpgsign", "false")
        self.write("shared.txt", LINES)
        self.write("old.txt", "old\n")
        self.commit("first")
        self.git("checkout", "-q", "-b", "work")

    # ------------------------------------------------------------------ helpers

    def git(self, *args: str) -> str:
        return subprocess.run(["git", *args], check=True, capture_output=True, text=True).stdout.strip()

    def write(self, rel: str, text: str) -> None:
        path = self.root / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8", newline="")

    def commit(self, message: str) -> None:
        self.git("-c", "core.excludesFile=", "add", "-A")
        self.git("commit", "-q", "-m", message)

    def entry(self, rel: str, **extra: object) -> dict:
        return {"path": rel, "sha256": crf.cr.digest(self.root, rel), **extra}

    def round(self, number: int, files: list[dict], excluded: list[dict] | None = None, folder: str = "review",
              task: str = TASK) -> None:
        slug = task.split("/")[1]
        record = {
            "record_version": "1.1", "task_id": slug, "round": number, "created_at": "2026-12-23T10:00:00Z",
            "plan": {"path": f"{task}/plan.r1.approved.json", "from_revision": 1},
            "reviewer": {"kind": "tool", "name": "a reviewer"}, "compared": "the listed files", "limits": [],
            "files": files, "excluded": excluded or [], "findings": [], "acceptance": None,
        }
        self.write(f"{task}/{folder}/review.r{number}.json", json.dumps(record))

    def run_main(self, base: str = "dev") -> tuple[int, str]:
        out = io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(out):
            code = crf.main(["prog", base])
        return code, out.getvalue()

    def expect(self, code: int, *texts: str, base: str = "dev") -> str:
        got, out = self.run_main(base)
        self.assertEqual(got, code, out)
        for text in texts:
            self.assertIn(text, out)
        return out

    def reviewed_change(self) -> None:
        self.write("new.txt", "one\n")
        self.round(1, [self.entry("new.txt")])
        self.commit("work with its review")

    # ------------------------------------------------------------------ passes

    def test_reviewed_files_pass(self) -> None:
        self.reviewed_change()
        self.expect(0, "1 changed file(s)", f"reviews: {TASK}/review", "Every file is as reviewed.")

    def test_the_last_round_that_names_a_file_counts(self) -> None:
        self.reviewed_change()
        self.write("new.txt", "two\n")
        self.round(2, [self.entry("new.txt")])
        self.commit("correction")
        self.expect(0)
        self.write("new.txt", "one\n")  # the form of round 1 again
        self.commit("back")
        self.expect(1, f"FAIL new.txt: {CHANGED}")

    def test_only_task_records(self) -> None:
        self.write(f"{TASK}/THINK.md", "text\n")
        self.commit("records")
        self.expect(0, "0 changed file(s)", "reviews: none")

    def test_deleted_and_renamed_files(self) -> None:
        self.git("mv", "old.txt", "renamed.txt")
        self.round(1, [self.entry("renamed.txt")])
        self.commit("rename, half reviewed")
        self.expect(1, f"FAIL old.txt: {crf.NO_ROUND}", "null, deleted")
        self.round(2, [self.entry("old.txt")])
        self.commit("the deletion too")
        self.expect(0)

    def test_a_file_replaced_by_a_folder(self) -> None:
        (self.root / "old.txt").unlink()
        deleted = self.entry("old.txt")
        self.write("old.txt/inner.txt", "inner\n")
        self.round(1, [deleted, self.entry("old.txt/inner.txt")])
        self.commit("a folder in its place")
        self.expect(0)

    def test_excluded_files_are_named(self) -> None:
        self.write("logo.bin", "x\n")
        self.round(1, [], [{"path": "logo.bin", "reason": "generated"}])
        self.commit("excluded")
        self.expect(0, "NOTE logo.bin: excluded by the review (generated)")

    def test_names_with_spaces_and_accents(self) -> None:
        self.write("caff\u00e8 nero.txt", "x\n")
        self.round(1, [self.entry("caff\u00e8 nero.txt")])
        self.commit("names")
        self.expect(0, "1 changed file(s)")

    def test_the_marker_of_the_active_step_is_not_dirt(self) -> None:
        self.reviewed_change()
        self.write(f"{TASK}/.active-step.json", "{}")
        self.expect(0)

    # ------------------------------------------------------------------ fails

    def test_no_review_at_all(self) -> None:
        self.write("new.txt", "one\n")
        self.commit("work")
        self.expect(1, f"FAIL new.txt: {crf.NO_ROUND}", crf.cr.digest(self.root, "new.txt"))

    def test_a_file_changed_after_the_closing(self) -> None:
        self.reviewed_change()
        self.write(f"{TASK}/review/close.r1.json", json.dumps(
            {"record_version": "1.1", "task_id": "t", "last_round": 1, "reports": ["report.S1.r1.json"]}))
        self.commit("close")
        self.expect(0)
        self.write("new.txt", "changed\n")
        self.commit("after the closing")
        self.expect(1, f"FAIL new.txt: {CHANGED}")

    def test_a_file_not_reviewed_in_its_last_form(self) -> None:
        self.write("new.txt", "one\n")
        self.round(1, [self.entry("new.txt", reviewed=False)])
        self.commit("accepted unread")
        self.expect(1, f"FAIL new.txt: {crf.NOT_READ}")

    def test_a_round_of_an_earlier_change_does_not_count(self) -> None:
        self.reviewed_change()
        self.git("checkout", "-q", "dev")
        self.git("merge", "-q", "--ff-only", "work")
        self.write("new.txt", "two\n")
        self.commit("later")
        self.git("checkout", "-q", "-b", "revert")
        self.write("new.txt", "one\n")  # the reviewed form, but this change has no review
        self.commit("revert")
        self.expect(1, f"FAIL new.txt: {crf.NO_ROUND}")

    def test_another_folder_of_the_task_merged_earlier_does_not_count(self) -> None:
        self.reviewed_change()
        self.git("checkout", "-q", "dev")
        self.git("merge", "-q", "--ff-only", "work")
        self.write("new.txt", "two\n")
        self.commit("later")
        self.git("checkout", "-q", "-b", "second")
        self.write("new.txt", "one\n")  # read by review/, which this change does not touch
        self.write("other.txt", "x\n")
        self.round(1, [self.entry("other.txt")], folder="review-2")
        self.commit("second change")
        self.expect(1, f"FAIL new.txt: {crf.NO_ROUND}", f"reviews: {TASK}/review-2")

    def second_change(self, **first_round: list[dict]) -> None:
        """A change of the same task, after the first one was merged: it adds round 2 to the same folder."""
        self.write("new.txt", "one\n")
        self.round(1, first_round.get("files", [self.entry("new.txt")]), first_round.get("excluded"))
        self.commit("first change")
        self.git("checkout", "-q", "dev")
        self.git("merge", "-q", "--ff-only", "work")
        self.write("new.txt", "two\n")
        self.commit("later")
        self.git("checkout", "-q", "-b", "second")
        self.write("new.txt", "one\n")
        self.write("other.txt", "x\n")
        self.round(2, [self.entry("other.txt")])

    def test_an_earlier_round_of_the_same_folder_does_not_count(self) -> None:
        self.second_change()
        self.commit("second change")
        self.expect(1, f"FAIL new.txt: {crf.NO_ROUND}")
        self.round(1, [self.entry("new.txt"), self.entry("other.txt")])  # nor does it when it is edited now
        self.commit("edit a merged round")
        self.expect(1, f"FAIL new.txt: {crf.NO_ROUND}")

    def test_an_earlier_exclusion_does_not_count(self) -> None:
        self.second_change(files=[], excluded=[{"path": "new.txt", "reason": "generated"}])
        self.commit("second change")
        self.expect(1, f"FAIL new.txt: {crf.NO_ROUND}")

    def test_an_earlier_round_that_was_moved_does_not_count(self) -> None:
        self.second_change()
        (self.root / TASK / "review/review.r2.json").unlink()
        (self.root / "other.txt").unlink()
        (self.root / TASK / "review").rename(self.root / TASK / "review-old")
        self.commit("second change, with the old review under another name")
        self.expect(1, f"FAIL new.txt: {crf.NO_ROUND}", "reviews: none")

    def test_line_endings_that_the_digest_does_not_see(self) -> None:
        self.write(".gitattributes", "* text=auto eol=lf\n*.bat text eol=crlf\n")
        self.write("hook.sh", "# guard\nexit 1\n")
        self.write("run.bat", "echo\r\n")  # git stores it with LF
        self.round(1, [self.entry(name) for name in (".gitattributes", "hook.sh", "run.bat")])
        self.commit("reviewed")
        self.expect(0, "3 changed file(s)")
        self.write("hook.sh", "# guard\rexit 1\n")  # exit 1 is now part of the comment
        self.commit("after the review")
        out = self.expect(1, "FAIL hook.sh: " + crf.CARRIAGE)
        self.assertNotIn("run.bat", out)

    def test_only_the_task_records_are_left_out(self) -> None:
        self.write("src/__pycache__/a.py", "x\n")
        self.write(".agent-workflow/hook.log", "x\n")
        self.commit("files that are easy to miss")
        self.expect(1, "FAIL src/__pycache__/a.py", "FAIL .agent-workflow/hook.log")

    def test_two_reviews_that_disagree(self) -> None:
        self.reviewed_change()
        self.write("new.txt", "two\n")
        self.round(1, [self.entry("new.txt")], folder="review-2")
        self.commit("a second review, the first not declared replaced")
        self.expect(1, f"FAIL new.txt: not the form read by the last round of {TASK}/review (")
        self.write("new.txt", "one\n")
        self.commit("back")
        self.expect(1, f"FAIL new.txt: not the form read by the last round of {TASK}/review-2 (")

    def test_two_tasks_that_agree(self) -> None:
        self.write("new.txt", "one\n")
        self.round(1, [self.entry("new.txt", reviewed=False)])
        self.round(1, [self.entry("new.txt")], task="WORKFLOW_HANDOFFS/u")
        self.commit("two tasks, one of them read the file")
        self.expect(0, f"reviews: {TASK}/review, WORKFLOW_HANDOFFS/u/review")

    def test_a_submodule_can_only_be_excluded(self) -> None:
        self.write(".gitmodules", '[submodule "sub"]\n\tpath = sub\n\turl = ./sub\n\tignore = all\n')
        self.round(1, [self.entry(".gitmodules")])
        self.git("add", "-A")
        self.git("update-index", "--add", "--cacheinfo", "160000," + self.git("rev-parse", "HEAD") + ",sub")
        (self.root / "sub").mkdir()
        self.git("commit", "-q", "-m", "submodule")
        self.expect(1, f"FAIL sub: {crf.NO_ROUND}", "a folder has no digest: list it in excluded with a reason")

    def test_a_replaced_folder_does_not_count(self) -> None:
        self.reviewed_change()
        self.write("new.txt", "two\n")
        self.round(1, [self.entry("new.txt")], folder="review-2")
        self.write(f"{TASK}/review-folders.json", json.dumps(
            {"replaced": [{"folder": "review", "by": "review-2", "reason": "started over", "decided_by": "owner"}]}))
        self.commit("started over")
        out = self.expect(0, f"reviews: {TASK}/review-2")
        self.assertNotIn("review,", out)
        self.write("new.txt", "one\n")  # only the replaced review read this form
        self.commit("back")
        self.expect(1, f"FAIL new.txt: {CHANGED}-2")

    # ------------------------------------------------------------------ the result of the merge

    def move_dev(self, old: str, new: str) -> None:
        self.git("checkout", "-q", "dev")
        self.write("shared.txt", LINES.replace(old, new))
        self.commit("dev moves")
        self.git("checkout", "-q", "work")

    def test_a_file_joined_by_the_merge(self) -> None:
        self.write("shared.txt", LINES.replace("line 1\n", "line one\n"))
        self.round(1, [self.entry("shared.txt")])
        self.commit("work")
        self.expect(0)
        self.move_dev("line 20\n", "line twenty\n")
        self.expect(2, "dev is not part of the checked-out commit")  # the branch alone is not judged
        self.git("checkout", "-q", "dev")
        self.git("merge", "-q", "--no-ff", "-m", "what GitHub prepares", "work")
        self.expect(1, f"FAIL shared.txt: {CHANGED}", base="HEAD^1")

    def test_files_changed_only_by_the_other_branch_are_not_ours(self) -> None:
        self.reviewed_change()
        self.move_dev("line 20\n", "line twenty\n")
        self.git("merge", "-q", "-m", "update the branch", "dev")
        self.expect(0, "1 changed file(s)")

    # ------------------------------------------------------------------ blocked

    def test_uncommitted_files_block(self) -> None:
        self.reviewed_change()
        self.write("new.txt", "two\n")
        self.expect(2, "uncommitted files: new.txt")
        self.git("checkout", "-q", "new.txt")
        self.write(f"{TASK}/review/review.r2.json", "{}")  # a round that is not in the commit
        self.expect(2, "uncommitted files:")

    def test_unreadable_rounds_block(self) -> None:
        self.reviewed_change()
        self.write(f"{TASK}/review/review.r2.json", "{ bad")
        self.commit("broken round")
        self.expect(2, "BLOCKED")

    def test_a_missing_round_blocks(self) -> None:
        self.write("new.txt", "one\n")
        self.round(2, [self.entry("new.txt")])
        self.commit("round 1 is lost")
        self.expect(2, "without gaps")

    def test_unknown_base_and_usage(self) -> None:
        self.expect(2, "BLOCKED", base="nowhere")
        with contextlib.redirect_stderr(io.StringIO()):
            self.assertEqual(crf.main(["prog"]), 2)
            self.assertEqual(crf.main(["prog", ""]), 2)


if __name__ == "__main__":
    unittest.main()
