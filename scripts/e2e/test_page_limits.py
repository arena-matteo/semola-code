"""Tests for page_limits.py, with a fake app instead of a Tauri build."""

from __future__ import annotations

import contextlib
import io
import sys
import textwrap
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import page_limits  # noqa: E402

# Stands in for the app: logs the results of the probe. "leak" reaches the server, "open" leaves one
# door open, "gone" left the page before the end, "old" has no Trusted Types, "release" never runs
# the probe, "crash" exits.
FAKE_APP = textwrap.dedent(
    """
    import json, os, pathlib, sys, time, urllib.request
    sys.path.insert(0, sys.argv[1])
    import page_limits
    mode, args = sys.argv[2], sys.argv[3:]
    logs = pathlib.Path(args[args.index("--data-dir") + 1]) / "logs"
    logs.mkdir()
    log = open(logs / "semola-1.log", "w")
    def event(name, fields):
        log.write("2027-01-01 10:00:00.000 INFO [semola] " + name + " " + json.dumps(fields) + "\\n")
        log.flush()
    if mode == "crash":
        sys.exit(4)
    event("app.start", {"pid": 1})
    if mode != "release":
        if mode == "leak":
            urllib.request.urlopen(os.environ["SEMOLA_E2E_PAGE_LIMITS"] + "/fetch?x").read()
        for door in page_limits.DOORS:
            result = "refused"
            if mode == "open" and door == "image":
                result = "open"
            if mode == "old" and door == "html":
                result = "unknown"
            if mode == "gone" and door == "end":
                break
            if door == "end":
                for asked, names in page_limits.BY_RUST.items():
                    event("page.probe", {"door": asked, "result": "asked"})
                    event("page.refused", {"what": names[-1]})
            event("page.probe", {"door": door, "result": result, "detail": ""})
    time.sleep(60)
    """
)


class PageLimits(unittest.TestCase):
    def run_fake(self, mode: str, timeout: str = "20") -> tuple[int, str]:
        here = str(Path(page_limits.__file__).parent)
        out = io.StringIO()
        command = [sys.executable, "-c", FAKE_APP, here, mode]
        with contextlib.redirect_stdout(out):
            code = page_limits.main(["page_limits.py", "--timeout", timeout, "--", *command])
        return code, out.getvalue()

    def failed(self, output: str) -> list[str]:
        return [line for line in output.splitlines() if line.startswith("FAIL")]

    def test_every_door_refused(self) -> None:
        for mode in ("fine", "old"):
            code, output = self.run_fake(mode)
            self.assertEqual((code, self.failed(output)), (0, []), output)

    def test_a_door_left_open(self) -> None:
        code, output = self.run_fake("open")
        self.assertEqual(code, 1)
        self.assertEqual(len(self.failed(output)), 1)
        self.assertIn("image is refused", self.failed(output)[0])

    def test_something_left_the_app(self) -> None:
        code, output = self.run_fake("leak")
        self.assertEqual(code, 1)
        self.assertIn("/fetch?x", self.failed(output)[0])

    def test_the_page_went_away(self) -> None:
        code, output = self.run_fake("gone", "3")
        self.assertEqual(code, 1)
        self.assertIn("end is refused", self.failed(output)[0])

    def test_no_probe(self) -> None:
        self.assertEqual(self.run_fake("release", "2")[0], 3)
        self.assertEqual(self.run_fake("crash")[0], 3)

    def test_unknown_is_accepted_for_html_only(self) -> None:
        seen = [("page.probe", {"door": d, "result": "unknown"}) for d in page_limits.DOORS]
        passed = [c["check"] for c in page_limits.checks(seen, []) if c["pass"]]
        self.assertEqual(passed, ["html is refused", "nothing left the app"])

    def test_rust_must_refuse_each_one_when_it_is_asked(self) -> None:
        probe = lambda door: ("page.probe", {"door": door})  # noqa: E731
        refused = lambda what: ("page.refused", {"what": what})  # noqa: E731
        seen = [refused("navigation"), probe("download"), probe("navigation"), refused("download")]
        for door in page_limits.BY_RUST:
            failed = [c["check"] for c in page_limits.checks(seen, []) if not c["pass"]]
            self.assertIn(f"Rust refused the {door}", failed)
        self.assertEqual(page_limits.refused_by_rust([], "download"), [])

    def test_arguments(self) -> None:
        for argv in ([], ["--"], ["--out", "--", "x"], ["--what", "1", "--", "x"],
                     ["--timeout", "x", "--", "y"]):
            self.assertIsNone(page_limits.parse(["page_limits.py", *argv]), argv)


if __name__ == "__main__":
    unittest.main()
