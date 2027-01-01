"""Tests for check_sonarqube.py, with answers in the form SonarQube Cloud gives and no network."""

from __future__ import annotations

import contextlib
import http.client
import io
import json
import subprocess
import sys
import tempfile
import unittest
import urllib.error
import urllib.parse
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
import check_sonarqube as cs  # noqa: E402

PROJECT = "owner_app"
NOW = "a" * 40
BEFORE = "b" * 40


def issue(key: str, file: str = "src/a.ts", rule: str = "typescript:S1", **more: object) -> dict:
    return {
        "key": key,
        "rule": rule,
        "type": "BUG",
        "component": f"{PROJECT}:{file}",
        "line": 7,
        "message": f"message of {key}",
        **more,
    }


def hotspot(key: str, file: str = "src/h.ts") -> dict:
    return {
        "key": key,
        "ruleKey": "typescript:S9",
        "component": f"{PROJECT}:{file}",
        "line": 3,
        "message": "look at this",
    }


class Answer(io.BytesIO):
    def __enter__(self) -> "Answer":
        return self

    def __exit__(self, *_: object) -> None:
        self.close()


class CheckSonarqubeTest(unittest.TestCase):
    def setUp(self) -> None:
        self.reasons = b""
        self.revisions = [NOW]  # of the last analysis, one for each time it is asked; the last one stays
        self.gate = "OK"
        self.issues: list[dict] = []
        self.hotspots: list[dict] = []
        self.instead: dict[str, object] = {}  # an answer, an error or a function of the query
        self.calls: list[tuple[str, dict[str, str]]] = []
        self.clock = 0.0
        self.write([])
        for target, new in [
            ("urllib.request.urlopen", self.urlopen),
            ("check_sonarqube.reasons_of", lambda commit: self.reasons),
            ("time.monotonic", lambda: self.clock),
            ("time.sleep", self.sleep),
        ]:
            patch = mock.patch(target, new)
            patch.start()
            self.addCleanup(patch.stop)

    # ------------------------------------------------------------------ helpers

    def sleep(self, seconds: float) -> None:
        self.clock += seconds

    def urlopen(self, request: object, timeout: float) -> Answer:
        self.assertGreater(timeout, 0)
        url = urllib.parse.urlsplit(request.full_url)  # type: ignore[attr-defined]
        self.assertEqual(url.netloc, "sonarcloud.io")
        name = url.path.removeprefix("/api/")
        query = dict(urllib.parse.parse_qsl(url.query))
        self.calls.append((name, query))
        answer = self.instead[name] if name in self.instead else self.usual(name, query)
        if callable(answer):
            answer = answer(query)
        if isinstance(answer, Exception):
            raise answer
        return Answer(answer if isinstance(answer, bytes) else json.dumps(answer).encode())

    def usual(self, name: str, query: dict[str, str]) -> object:
        if name == "project_analyses/search":
            revision = self.revisions.pop(0) if len(self.revisions) > 1 else self.revisions[0]
            return {"analyses": [{"key": f"analysis of {revision}", "revision": revision}]}
        if name == "qualitygates/project_status":
            self.assertEqual(query["analysisId"], f"analysis of {NOW}")
            return {"projectStatus": {"status": self.gate}}
        if name == "measures/component":
            self.assertEqual((query["component"], query["branch"]), (PROJECT, "env/dev"))
            bugs = sum(i["type"] == "BUG" for i in self.issues)
            counts = {
                "bugs": bugs,
                "vulnerabilities": len(self.issues) - bugs,
                "security_hotspots": len(self.hotspots),
            }
            measures = [{"metric": metric, "value": str(count)} for metric, count in counts.items()]
            return {"component": {"measures": measures}}
        kind, found = ("issues", self.issues) if name == "issues/search" else ("hotspots", self.hotspots)
        size, page = int(query["ps"]), int(query["p"])
        return {"paging": {"total": len(found)}, kind: found[(page - 1) * size : page * size]}

    def write(self, reasons: object, **more: object) -> None:
        data = {"project": PROJECT, "branch": "env/dev", "reasons": reasons, **more}
        self.reasons = json.dumps(data).encode()

    def reason(self, *keys: str, file: str = "src/a.ts", rule: str = "typescript:S1", **more: object) -> dict:
        findings = [{"key": key, "rule": rule, "file": file} for key in keys]
        return {"reason": "why", "decided_by": "owner", "date": "2026-12-31", "findings": findings, **more}

    def run_check(self, *args: str) -> tuple[int, str]:
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = cs.main(list(args) or [NOW])
        return code, out.getvalue()

    def assert_blocked(self, text: str, *args: str) -> None:
        code, out = self.run_check(*args)
        self.assertEqual(code, 2, out)
        self.assertIn("BLOCKED: ", out)
        self.assertIn(text, out)

    # ------------------------------------------------------------------ passes

    def test_passes_with_nothing_open(self) -> None:
        code, out = self.run_check()
        self.assertEqual(code, 0, out)
        self.assertIn("quality gate OK, 0 open", out)

    def test_passes_when_everything_open_has_a_reason(self) -> None:
        self.issues = [issue("k1"), issue("k2")]
        self.hotspots = [hotspot("h1")]
        self.write([self.reason("k1", "k2"), self.reason("h1", file="src/h.ts", rule="typescript:S9")])
        code, out = self.run_check()
        self.assertEqual(code, 0, out)
        self.assertIn("3 open, 0 without a reason", out)

    def test_asks_for_open_bugs_vulnerabilities_and_hotspots_of_the_branch(self) -> None:
        self.run_check()
        asked = dict(self.calls)
        self.assertEqual(asked["issues/search"]["types"], "BUG,VULNERABILITY")
        self.assertEqual(asked["issues/search"]["resolved"], "false")
        self.assertEqual(asked["hotspots/search"]["status"], "TO_REVIEW")
        for name in ("project_analyses/search", "issues/search", "hotspots/search"):
            self.assertEqual(asked[name]["branch"], "env/dev")
            self.assertIn(PROJECT, asked[name].values())

    def test_a_reason_no_longer_needed_is_a_note(self) -> None:
        self.write([self.reason("gone")])
        code, out = self.run_check()
        self.assertEqual(code, 0, out)
        self.assertIn("no longer open, remove its reason: src/a.ts typescript:S1 gone", out)

    # ------------------------------------------------------------------ refuses

    def test_refuses_a_finding_without_a_reason_and_says_where(self) -> None:
        self.issues = [issue("k1"), issue("k2", file="src/b.ts", type="VULNERABILITY")]
        self.write([self.reason("k1")])
        code, out = self.run_check()
        self.assertEqual(code, 1, out)
        self.assertIn("src/b.ts:7 vulnerability typescript:S1 k2: message of k2", out)
        self.assertNotIn("k1:", out)

    def test_refuses_a_hotspot_without_a_reason(self) -> None:
        self.hotspots = [hotspot("h1")]
        code, out = self.run_check()
        self.assertEqual(code, 1, out)
        self.assertIn("src/h.ts:3 hotspot typescript:S9 h1", out)

    def test_a_reason_does_not_follow_its_key_to_another_file_or_rule(self) -> None:
        for change in ({"file": "src/other.ts"}, {"rule": "typescript:S2"}):
            with self.subTest(change):
                self.issues = [issue("k1")]
                self.write([self.reason("k1", **change)])
                code, out = self.run_check()
                self.assertEqual(code, 1, out)
                self.assertIn("names another rule or file", out)

    def test_refuses_a_gate_that_is_not_ok(self) -> None:
        for gate in ("NONE", "ERROR"):
            with self.subTest(gate):
                self.gate = gate
                code, out = self.run_check()
                self.assertEqual(code, 1, out)
                self.assertIn(f"The quality gate is {gate}, not OK.", out)

    def test_a_finding_without_a_line_is_listed(self) -> None:
        found = issue("k1")
        del found["line"]
        self.issues = [found]
        code, out = self.run_check()
        self.assertEqual(code, 1, out)
        self.assertIn("  src/a.ts bug typescript:S1 k1", out)

    def test_reads_every_page(self) -> None:
        with mock.patch.object(cs, "PAGE", 2):
            self.issues = [issue(f"k{n}") for n in range(5)]
            code, out = self.run_check()
        self.assertEqual(code, 1, out)
        self.assertIn("5 open, 5 without a reason", out)
        asked = [q["p"] for name, q in self.calls if name == "issues/search"]
        self.assertEqual(asked, ["1", "2", "3"])

    # ------------------------------------------------------------ cannot be judged

    def test_blocked_when_another_commit_was_analysed(self) -> None:
        self.revisions = [BEFORE]
        self.assert_blocked(f"the last analysis of env/dev is of {BEFORE}, not of {NOW}")

    def test_waits_for_the_analysis(self) -> None:
        self.revisions = [BEFORE, BEFORE, NOW]
        code, out = self.run_check(NOW, "--wait", "600")
        self.assertEqual(code, 0, out)
        self.assertEqual(self.clock, 2 * cs.PAUSE + cs.SETTLE)

    def test_stops_waiting(self) -> None:
        self.revisions = [BEFORE]
        self.assert_blocked("the last analysis of env/dev is of", NOW, "--wait", "40")
        self.assertEqual(self.clock, 40)

    def test_waits_also_when_sonarqube_does_not_answer(self) -> None:
        self.instead["project_analyses/search"] = OSError("no connection")
        self.assert_blocked("no connection", NOW, "--wait", "40")
        self.assertEqual(self.clock, 40)

    def late(self, old: list[dict], new: list[dict], after: float) -> None:
        """The list of the issues is still the old one until `after` seconds; the analysis counts the new."""
        self.issues = new

        def answer(_query: dict[str, str]) -> object:
            found = new if self.clock >= after else old
            return {"paging": {"total": len(found)}, "issues": found}

        self.instead["issues/search"] = answer

    def test_sees_findings_listed_after_their_analysis(self) -> None:
        for old in ([], [issue("closed", type="VULNERABILITY")]):
            with self.subTest(len(old)):
                self.clock = 0.0
                self.write([self.reason("closed")])
                self.late(old, [issue("new")], after=150)
                code, out = self.run_check()
                self.assertEqual(code, 1, out)
                self.assertIn("1 open, 1 without a reason", out)

    def test_always_leaves_the_analysis_the_time_to_list_its_findings(self) -> None:
        # One finding in the place of another of the same kind: the counts cannot tell.
        self.write([self.reason("closed")])
        for args, revisions in (((NOW,), [NOW]), ((NOW, "--wait", "600"), [BEFORE, NOW])):
            with self.subTest(args):
                self.clock = 0.0
                self.revisions = revisions
                self.late([issue("closed")], [issue("new")], after=100)
                code, out = self.run_check(*args)
                self.assertEqual(code, 1, out)
                self.assertIn("typescript:S1 new", out)

    def test_reads_again_after_one_answer_that_cannot_be_used(self) -> None:
        cut = {"paging": {"total": 2}, "issues": []}  # the list changed from one page to the next
        for name in ("issues/search", "hotspots/search", "measures/component"):
            for bad in (TimeoutError("timed out"), cut, {}):
                with self.subTest(name, bad=bad):
                    self.issues = [issue("k1")]
                    left = [bad]
                    self.instead = {name: lambda query, name=name: left.pop() if left else self.usual(name, query)}
                    code, out = self.run_check()
                    self.assertEqual(code, 1, out)
                    self.assertIn("1 open, 1 without a reason", out)

    def test_blocked_when_the_list_never_matches_the_analysis(self) -> None:
        for old in ([], [issue("k1", type="VULNERABILITY")]):
            with self.subTest(len(old)):
                self.late(old, [issue("k1")], after=100_000)
                self.assert_blocked(f"the analysis of env/dev counted 1 findings, the list has {len(old)}")

    def test_blocked_when_a_new_analysis_comes_meanwhile(self) -> None:
        self.revisions = [NOW, BEFORE]
        self.assert_blocked("a new analysis of env/dev came")

    def test_goes_on_waiting_after_an_answer_cut_short(self) -> None:
        answers = [http.client.IncompleteRead(b"{"), self.usual("project_analyses/search", {})]
        self.instead["project_analyses/search"] = lambda _query: answers.pop(0) if answers[1:] else answers[0]
        code, out = self.run_check(NOW, "--wait", "600")
        self.assertEqual(code, 0, out)

    def test_blocked_for_a_wrong_project_or_branch(self) -> None:
        self.instead["project_analyses/search"] = urllib.error.HTTPError("u", 404, "no", {}, None)  # type: ignore[arg-type]
        self.assert_blocked("SonarQube answered 404 to project_analyses/search")

    def test_blocked_when_never_analysed(self) -> None:
        self.instead["project_analyses/search"] = {"analyses": []}
        self.assert_blocked("env/dev was never analysed")

    def test_blocked_when_a_later_call_gets_no_answer(self) -> None:
        for name in ("qualitygates/project_status", "issues/search", "hotspots/search", "measures/component"):
            cut, line = http.client.IncompleteRead(b"{"), http.client.BadStatusLine("x")
            for error in (TimeoutError("timed out"), cut, line, b"<html>", b"\xff"):
                with self.subTest(name, error=error):
                    self.instead = {name: error}
                    self.assert_blocked(f"no usable answer from SonarQube to {name}")

    def test_blocked_by_an_answer_in_another_form(self) -> None:
        cases = {
            "project_analyses/search": [[], {"analyses": [{"key": "k"}]}, {"analyses": "x"}],
            "qualitygates/project_status": [{}, {"projectStatus": {"status": None}}],
            "issues/search": [
                {"issues": []},
                {"paging": {"total": True}, "issues": []},
                {"paging": {"total": 1}, "issues": ["x"]},
                {"paging": {"total": 1}, "issues": [{"key": "k"}]},
            ],
            "hotspots/search": [{"paging": {"total": 0}}],
            "measures/component": [
                {"component": {"measures": []}},
                {"component": {"measures": [{"metric": "bugs", "value": "1"}]}},
                {"component": {"measures": [{"metric": "bugs", "value": 1}]}},
            ],
        }
        for name, answers in cases.items():
            for answer in answers:
                with self.subTest(name, answer=answer):
                    self.instead = {name: answer}
                    self.assert_blocked("in a form not expected")

    def test_blocked_when_fewer_findings_are_given_than_announced(self) -> None:
        for given in ([issue("k1")], [issue("k1"), issue("k1")], []):
            with self.subTest(len(given)):
                self.instead["issues/search"] = lambda query, given=given: {
                    "paging": {"total": 2},
                    "issues": given if query["p"] == "1" else [],
                }
                self.assert_blocked("SonarQube announced 2 issues")

    def test_blocked_by_a_commit_that_is_not_a_full_id(self) -> None:
        for commit in ("", "HEAD", NOW[:12], NOW.upper(), NOW + "\n"):
            with self.subTest(commit):
                self.assert_blocked("is not the full id of a commit", commit)
        self.assertEqual(self.calls, [])

    def test_blocked_by_a_bad_reasons_file(self) -> None:
        cases: list[tuple[object, str]] = [
            ("x", "'reasons' is not a list"),
            (["x"], "'reason' is missing"),
            ([self.reason("k", reason=" ")], "'reason' is missing or empty"),
            ([self.reason("k", decided_by=None)], "'decided_by' is missing"),
            ([self.reason("k", date="yesterday")], "'date' is not a date"),
            ([self.reason()], "'findings' is missing or empty"),
            ([self.reason("k", findings=[{"key": "k", "rule": "r"}])], "'file' is missing"),
            ([self.reason("k"), self.reason("k")], "k already has a reason"),
        ]
        for reasons, text in cases:
            with self.subTest(text):
                self.write(reasons)
                self.assert_blocked(text)
        self.write([], project="")
        self.assert_blocked("'project' is missing or empty")
        for content in (b"{", b"\xff", b"[]"):
            with self.subTest(content):
                self.reasons = content
                self.assert_blocked("reasons.json")
        self.assertEqual(self.calls, [])

    # ------------------------------------------------------------------ the file

    def test_the_reasons_of_the_project_can_be_read(self) -> None:
        project, branch, _ = cs.read_reasons((cs.ROOT / cs.REASONS).read_bytes())
        self.assertEqual((project, branch), ("arena-matteo_semola-code", "env/dev"))


class ReasonsOfTest(unittest.TestCase):
    def test_reads_the_commit_and_not_the_working_folder(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            file = root / cs.REASONS
            file.parent.mkdir(parents=True)

            def git(*args: str) -> str:
                who = ["-c", "user.name=ci", "-c", "user.email=ci@users.noreply.github.com"]
                done = subprocess.run(
                    ["git", *who, "-c", "commit.gpgsign=false", *args],
                    cwd=root,
                    check=True,
                    capture_output=True,
                    text=True,
                )
                return done.stdout.strip()

            git("init", "-q")
            file.write_bytes(b"merged")
            git("add", "-A")
            git("commit", "-q", "-m", "one")
            commit = git("rev-parse", "HEAD")
            file.write_bytes(b"not merged")
            with mock.patch.object(cs, "ROOT", root):
                self.assertEqual(cs.reasons_of(commit), b"merged")
                with self.assertRaisesRegex(cs.Blocked, "cannot be read from " + NOW):
                    cs.reasons_of(NOW)


if __name__ == "__main__":
    unittest.main()
