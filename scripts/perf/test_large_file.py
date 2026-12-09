"""Tests for large_file.py, with a fake app instead of a Tauri build."""

from __future__ import annotations

import contextlib
import io
import json
import os
import sys
import tempfile
import textwrap
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import large_file  # noqa: E402

# Stands in for the app: reads the file named last on its command line, then logs file.load
# with its size (or nothing, or exits), and waits to be stopped.
FAKE_APP = textwrap.dedent(
    """
    import json, pathlib, sys, time
    mode = sys.argv[1]
    data = pathlib.Path(sys.argv[sys.argv.index("--data-dir") + 1])
    size = pathlib.Path(sys.argv[-1]).stat().st_size
    (data / "logs").mkdir(parents=True)
    with open(data / "logs" / "semola-1.log", "w") as f:
        f.write("2026-12-09 10:00:00.000 INFO [webview] workbench.ready {\\"at\\": 1}\\n")
        if mode == "load":
            fields = {"ms": 1200, "bytes": size, "chunks": 1, "lines": 9, "maxStallMs": 40, "encoding": "UTF-8"}
            f.write("2026-12-09 10:00:01.000 INFO [webview] file.load " + json.dumps(fields) + "\\n")
    if mode == "crash":
        sys.exit(4)
    time.sleep(60)
    """
)

BUDGETS = {
    "mode": "warn",
    "tolerance": 0.1,
    "budgets": {},
    "large_file": {"status": "proposed", "mode": "warn",
                   "budgets": {"linux": {"load_ms": 15000, "max_stall_ms": 250}}},
}


def result(load: int, stall: int, os_name: str = "linux") -> dict:
    return {"os": os_name, "fixture_bytes": 100 * large_file.MIB, "runs": [{}] * 3,
            "median": {"load_ms": load, "max_stall_ms": stall, "rss_after_load_mib": 300}}


class GenerateTest(unittest.TestCase):
    def test_same_bytes_from_the_same_seed_whole_lines_and_some_non_ascii(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            a, b, c = (Path(tmp) / n for n in ("a.txt", "b.txt", "c.txt"))
            size = large_file.generate(a, 0.5)
            large_file.generate(b, 0.5)
            large_file.generate(c, 0.5, seed=2)
            data = a.read_bytes()
            self.assertEqual(size, len(data))
            self.assertGreaterEqual(size, large_file.MIB // 2)
            self.assertLess(size - large_file.MIB // 2, 300)  # stops at the first line past the size
            self.assertEqual(data, b.read_bytes())
            self.assertNotEqual(data, c.read_bytes())
            self.assertTrue(data.endswith(b"\n"))
            self.assertNotIn(b"\r", data)
            text = data.decode("utf-8")
            self.assertTrue(any(w in text for w in large_file.OTHER_WORDS))
            self.assertGreater(text.count("\n"), 5000)

    def test_cli_generate(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "f.txt"
            with contextlib.redirect_stdout(io.StringIO()) as out:
                code = large_file.main(["large_file.py", "generate", str(path), "--size-mb", "0.1"])
            self.assertEqual(code, 0)
            self.assertIn(f"{path.stat().st_size} bytes", out.getvalue())


class LogTest(unittest.TestCase):
    def test_reads_the_first_file_load_only(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            logs = Path(tmp)
            self.assertIsNone(large_file.load_event(logs / "missing"))
            (logs / "semola-1.log").write_text(
                "x INFO [webview] file.open {\"ms\": 2, \"mode\": \"large\"}\n"
                "x INFO [webview] file.load {not json}\n"
                "x INFO [webview] my.file.load {\"ms\": 1}\n"
                "x INFO [webview] file.load {\"ms\": 6110, \"maxStallMs\": 48, \"chunks\": 8}\n"
                "x INFO [webview] file.load {\"ms\": 1}\n",
                encoding="utf-8",
            )
            self.assertEqual(large_file.load_event(logs), {"ms": 6110, "maxStallMs": 48, "chunks": 8})


class RunTest(unittest.TestCase):
    def command(self, mode: str) -> list[str]:
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        app = Path(self.tmp.name) / "fake_app.py"
        app.write_text(FAKE_APP, encoding="utf-8")
        return [sys.executable, str(app), mode]

    def test_runs_medians_and_the_fixture_on_the_command_line(self) -> None:
        with contextlib.redirect_stderr(io.StringIO()):
            r = large_file.run(self.command("load"), runs=2, size_mb=0.2, timeout=20, os_name="linux")
        self.assertEqual(len(r["runs"]), 2)
        self.assertEqual(r["runs"][0]["bytes"], r["fixture_bytes"])
        self.assertEqual(r["median"]["load_ms"], 1200)
        self.assertEqual(r["median"]["max_stall_ms"], 40)
        self.assertGreater(r["median"]["rss_after_load_mib"], 0)
        self.assertIn("median  1200", large_file.table(r))

    def test_no_file_load_or_an_early_exit_is_a_failure(self) -> None:
        with contextlib.redirect_stderr(io.StringIO()):
            with self.assertRaisesRegex(RuntimeError, "no file.load within 2 s"):
                large_file.run(self.command("silent"), runs=1, size_mb=0.05, timeout=2)
            with self.assertRaisesRegex(RuntimeError, "exited first, code 4"):
                large_file.run(self.command("crash"), runs=1, size_mb=0.05, timeout=20)

    def test_main_writes_json(self) -> None:
        out = Path(tempfile.mkdtemp()) / "r.json"
        self.addCleanup(lambda: out.unlink(missing_ok=True))
        argv = ["large_file.py", "run", "--runs", "1", "--size-mb", "0.05", "--out", str(out),
                "--", *self.command("load")]
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            self.assertEqual(large_file.main(argv), 0)
        self.assertEqual(json.loads(out.read_text())["median"]["load_ms"], 1200)

    def test_usage(self) -> None:
        for argv in (["x"], ["x", "run"], ["x", "run", "--"], ["x", "run", "--runs", "--", "a"],
                     ["x", "run", "--what", "1", "--", "a"], ["x", "generate"],
                     ["x", "generate", "f", "--size-mb"], ["x", "generate", "f", "--size-mb", "big"]):
            with contextlib.redirect_stderr(io.StringIO()):
                self.assertEqual(large_file.main(argv), 2, argv)


class CheckTest(unittest.TestCase):
    def run_check(self, r: dict, budgets: dict = BUDGETS) -> tuple[int, str]:
        with tempfile.TemporaryDirectory() as tmp, contextlib.redirect_stdout(io.StringIO()) as out:
            summary = Path(tmp) / "summary.md"
            os.environ["GITHUB_STEP_SUMMARY"] = str(summary)
            try:
                code = large_file.check_result(r, budgets)
            finally:
                del os.environ["GITHUB_STEP_SUMMARY"]
            self.assertIn("### Large file on", summary.read_text())
        return code, out.getvalue()

    def test_within_and_over_budget_in_warn_mode(self) -> None:
        code, text = self.run_check(result(9000, 260))  # 260 is within the 10 % tolerance
        self.assertEqual(code, 0)
        self.assertIn("| Open and load in chunks | 9000 ms | 15000 ms | PASS |", text)
        self.assertIn("PASS (within tolerance)", text)
        self.assertIn("budgets proposed, mode warn", text)
        code, text = self.run_check(result(20000, 40))
        self.assertEqual(code, 0)
        self.assertIn("::warning title=Large-file budget::Open and load in chunks on linux: 20000 ms", text)

    def test_fail_mode_and_an_os_without_budgets(self) -> None:
        failing = {**BUDGETS, "large_file": {**BUDGETS["large_file"], "mode": "fail"}}
        self.assertEqual(self.run_check(result(20000, 40), failing)[0], 1)
        code, text = self.run_check(result(20000, 40, "windows"), failing)
        self.assertEqual(code, 0)
        self.assertIn("| none | - |", text)

    def test_budget_file(self) -> None:
        real = large_file.load_budgets()
        large = real["large_file"]
        self.assertEqual((large["status"], large["mode"]), ("decided", "warn"))
        # proposed in THINK decision 8, decided by the owner on 2026-12-09 (plan r3)
        self.assertEqual(large["budgets"]["linux"], {"load_ms": 15000, "max_stall_ms": 250})
        with tempfile.TemporaryDirectory() as tmp:
            bad = Path(tmp) / "b.json"
            bad.write_text(json.dumps({**BUDGETS, "large_file": {"mode": "maybe"}}))
            with self.assertRaises(ValueError):
                large_file.load_budgets(bad)


if __name__ == "__main__":
    unittest.main()
