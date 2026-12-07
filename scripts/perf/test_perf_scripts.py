"""Tests for measure.py and check.py, with a fake app instead of a Tauri build."""

from __future__ import annotations

import contextlib
import io
import json
import os
import subprocess
import sys
import tempfile
import textwrap
import time
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import check  # noqa: E402
import measure  # noqa: E402

# Stands in for the app: after a delay, logs editor.ready with the epoch time, keeps a child
# process alive (like a web view process), and waits to be stopped.
FAKE_APP = textwrap.dedent(
    """
    import json, pathlib, subprocess, sys, time
    delay, mode = float(sys.argv[1]), sys.argv[2]
    data = pathlib.Path(sys.argv[sys.argv.index("--data-dir") + 1])
    child = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(60)"])
    time.sleep(delay)
    (data / "logs").mkdir(parents=True)
    with open(data / "logs" / "semola-1.log", "w") as f:
        f.write("2026-12-07 10:00:00.000 INFO [webview] ui.ready\\n")
        if mode == "ready":
            at = round(time.time() * 1000)
            f.write("2026-12-07 10:00:00.100 INFO [webview] workbench.ready " + json.dumps({"at": at, "sinceNavigation": 5}) + "\\n")
            f.write("2026-12-07 10:00:01.100 INFO [webview] editor.ready " + json.dumps({"at": at + 1000, "sinceNavigation": 6}) + "\\n")
    if mode == "crash":
        sys.exit(4)
    time.sleep(60)
    """
)

BUDGETS = {
    "mode": "warn",
    "tolerance": 0.1,
    "budgets": {
        "linux": {"cold_start_ms": 1000, "idle_rss_mib": 150, "artifact_mib": 15,
                  "artifact_patterns": {"*.AppImage": 90}},
        "macos": {"cold_start_ms": 1000, "idle_rss_mib": 150, "artifact_mib": 15},
        "windows": {"cold_start_ms": 1500, "idle_rss_mib": 350, "artifact_mib": 15},
    },
}


def result(cold: float, rss: float, artifacts: dict | None = None, os_name: str = "linux") -> dict:
    return {
        "os": os_name,
        "runs": [{}] * 5,
        "median": {"cold_start_ms": cold, "idle_rss_mib": rss},
        "artifacts_mib": artifacts or {},
    }


class MeasureTest(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.tmp = Path(self._tmp.name)
        self.app = self.tmp / "fake_app.py"
        self.app.write_text(FAKE_APP)

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def cmd(self, delay: float, mode: str) -> list[str]:
        return [sys.executable, str(self.app), str(delay), mode]

    def test_cold_start_idle_ram_medians_and_artifacts(self) -> None:
        artifact = self.tmp / "semola-code-1.0.0-linux-x86_64.tar.gz"
        artifact.write_bytes(b"x" * (3 * measure.MIB // 2))
        r = measure.measure(self.cmd(0.3, "ready"), runs=3, idle=0.3, timeout=20, artifacts=[artifact])
        self.assertEqual(len(r["runs"]), 3)
        for run in r["runs"]:
            self.assertGreaterEqual(run["cold_start_ms"], 250)
            self.assertLess(run["cold_start_ms"], 5000)
            self.assertGreater(run["idle_rss_mib"], 0)
            self.assertIn("idle_uss_mib", run)
            self.assertLessEqual(run["idle_uss_mib"], run["idle_rss_mib"])
            if os.name != "nt":
                self.assertGreaterEqual(len(run["processes"]), 2, run)  # app + its child
        self.assertEqual(r["median"]["cold_start_ms"], sorted(x["cold_start_ms"] for x in r["runs"])[1])
        self.assertEqual(r["artifacts_mib"], {artifact.name: 1.5})
        self.assertIn("idle_uss_mib", r["median"])
        if sys.platform.startswith("linux"):
            self.assertIn("idle_pss_mib", r["median"])
        self.assertEqual(r["os"], measure.os_key())
        self.assertIn("median", measure.table(r))

    def test_macos_reads_rss_only(self) -> None:
        r = measure.one_run(self.cmd(0.1, "ready"), idle=0, timeout=20, os_name="macos")
        self.assertGreater(r["idle_rss_mib"], 0)
        self.assertNotIn("idle_uss_mib", r)
        self.assertTrue(all(set(p) == {"name", "rss_mib"} for p in r["processes"]), r)

    def test_watchdog_stops_a_hung_run(self) -> None:
        # A run that hangs after the ready event: the watchdog prints the stack, stops the
        # app's process tree and exits with code 3 (a subprocess, because it calls os._exit).
        script = textwrap.dedent(
            f"""
            import sys, time
            sys.path.insert(0, {str(Path(measure.__file__).parent)!r})
            import measure
            real = measure.start_watchdog
            measure.start_watchdog = lambda seconds, proc: real(1, proc)
            measure.memory = lambda procs, unique=True: time.sleep(60)
            measure.measure({self.cmd(0.1, "ready")!r}, 1, 0, 10, [], watchdog=True)
            """
        )
        started = time.monotonic()
        done = subprocess.run([sys.executable, "-c", script], capture_output=True, text=True, timeout=30)
        self.assertEqual(done.returncode, measure.WATCHDOG_EXIT, done.stderr)
        self.assertLess(time.monotonic() - started, 20)
        self.assertIn("watchdog: run still going after 1 s", done.stderr)
        self.assertIn("in one_run", done.stderr)

    def test_no_editor_ready_is_a_failure(self) -> None:
        with self.assertRaisesRegex(RuntimeError, "no workbench.ready within 1 s"):
            measure.one_run(self.cmd(0.1, "no-ready"), idle=0, timeout=1, os_name="linux")

    def test_early_exit_is_a_failure(self) -> None:
        with self.assertRaisesRegex(RuntimeError, "exited first, code 4"):
            measure.one_run(self.cmd(0.1, "crash"), idle=0, timeout=10, os_name="linux")

    def test_ready_at_parses_only_the_named_event(self) -> None:
        logs = self.tmp / "logs"
        logs.mkdir()
        (logs / "a.log").write_text(
            't INFO [webview] workbench.readyish {"at": 1}\n'
            't INFO [webview] workbench.ready {"at": "bad"}\n'
            't INFO [webview] editor.ready {"at": 1796637851000}\n'
            't INFO [webview] workbench.ready {"at": 1796637850123, "sinceNavigation": 7}\n'
        )
        self.assertEqual(measure.ready_at(logs), 1796637850123.0)
        self.assertEqual(measure.ready_at(logs, "editor.ready"), 1796637851000.0)
        self.assertIsNone(measure.ready_at(self.tmp / "missing"))

    def test_event_option_times_to_another_event(self) -> None:
        r1 = measure.one_run(self.cmd(0.2, "ready"), idle=0, timeout=20, os_name="linux")
        r2 = measure.one_run(self.cmd(0.2, "ready"), idle=0, timeout=20, os_name="linux",
                             event="editor.ready")
        self.assertGreater(r2["cold_start_ms"], r1["cold_start_ms"] + 500)

    def test_main_writes_json_and_checks(self) -> None:
        out_file = self.tmp / "perf.json"
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = measure.main(
                ["m", "--runs", "1", "--idle", "0", "--out", str(out_file), "--check", "--",
                 *self.cmd(0.1, "ready")]
            )
        self.assertEqual(code, 0, out.getvalue())
        saved = json.loads(out_file.read_text())
        self.assertEqual(saved["command"], Path(sys.executable).name)
        self.assertEqual(saved["ready_event"], "workbench.ready")
        self.assertIn("### Performance on", out.getvalue())

    def test_usage(self) -> None:
        with contextlib.redirect_stderr(io.StringIO()):
            self.assertEqual(measure.main(["m", "--runs", "3"]), 2)
            self.assertEqual(measure.main(["m", "--bogus", "--", "app"]), 2)
            self.assertEqual(measure.main(["m", "--"]), 2)


class CheckTest(unittest.TestCase):
    def run_check(self, r: dict, mode: str = "warn") -> tuple[int, str, str]:
        budgets = {**BUDGETS, "mode": mode}
        with tempfile.TemporaryDirectory() as tmp:
            summary = Path(tmp) / "summary.md"
            old = os.environ.get("GITHUB_STEP_SUMMARY")
            os.environ["GITHUB_STEP_SUMMARY"] = str(summary)
            try:
                out = io.StringIO()
                with contextlib.redirect_stdout(out):
                    code = check.check(r, budgets)
            finally:
                if old is None:
                    del os.environ["GITHUB_STEP_SUMMARY"]
                else:
                    os.environ["GITHUB_STEP_SUMMARY"] = old
            return code, out.getvalue(), summary.read_text()

    def test_verdicts_with_tolerance(self) -> None:
        self.assertEqual(check.verdict(1000, 1000, 0.1), "PASS")
        self.assertEqual(check.verdict(1100, 1000, 0.1), "PASS (within tolerance)")
        self.assertEqual(check.verdict(1101, 1000, 0.1), "OVER")

    def test_within_budget(self) -> None:
        code, out, summary = self.run_check(result(800, 120, {"a.tar.gz": 2.1}))
        self.assertEqual(code, 0)
        self.assertNotIn("::warning", out)
        self.assertIn("| Artifact a.tar.gz | 2.1 MiB | 15 MiB | PASS |", summary)
        self.assertIn("0 value(s) over budget", out)

    def test_uss_and_pss_are_shown_but_not_budgeted(self) -> None:
        r = result(800, 400)
        r["median"].update({"idle_uss_mib": 140.2, "idle_pss_mib": 260.5})
        code, out, summary = self.run_check(r)
        self.assertIn("Idle RAM for comparison (not budgeted): USS 140.2 MiB, PSS 260.5 MiB.", summary)
        self.assertIn("1 value(s) over budget", out)  # only the RSS line

    def test_over_budget_warns_in_warn_mode(self) -> None:
        code, out, _ = self.run_check(result(1200, 120, {"x.tar.gz": 16.6}))
        self.assertEqual(code, 0)
        self.assertIn("::warning title=Performance budget::Cold start to interactive workbench on linux: 1200 ms", out)
        self.assertIn("::warning title=Performance budget::Artifact x.tar.gz on linux: 16.6 MiB", out)
        self.assertIn("2 value(s) over budget (warn mode)", out)

    def test_artifact_patterns_override_the_size_budget(self) -> None:
        code, out, summary = self.run_check(result(800, 120, {"x.AppImage": 77.1, "x.tar.gz": 2.1}))
        self.assertEqual(code, 0)
        self.assertIn("| Artifact x.AppImage | 77.1 MiB | 90 MiB | PASS |", summary)
        self.assertIn("| Artifact x.tar.gz | 2.1 MiB | 15 MiB | PASS |", summary)
        _, out, _ = self.run_check(result(800, 120, {"x.AppImage": 100.0}))
        self.assertIn("Artifact x.AppImage on linux: 100.0 MiB, budget 90 MiB", out)
        # the pattern is per OS: on macOS the general budget applies
        _, out, _ = self.run_check(result(800, 120, {"x.AppImage": 20.0}, os_name="macos"))
        self.assertIn("budget 15 MiB", out)

    def test_over_budget_fails_in_fail_mode(self) -> None:
        code, out, _ = self.run_check(result(800, 400, os_name="windows"), mode="fail")
        self.assertEqual(code, 1)
        self.assertIn("perf check FAIL: 1 value(s) over budget", out)

    def test_per_os_budgets(self) -> None:
        code, out, _ = self.run_check(result(1400, 300, os_name="windows"))
        self.assertEqual(code, 0)
        self.assertNotIn("::warning", out)

    def test_budget_file(self) -> None:
        real = check.load_budgets()
        self.assertEqual(real["mode"], "warn")
        self.assertEqual(set(real["budgets"]), {"linux", "macos", "windows"})
        # owner decision 2026-12-07 (m0-perf-baseline S4)
        b = real["budgets"]
        self.assertEqual([b[o]["cold_start_ms"] for o in ("linux", "macos", "windows")], [1500, 2000, 1500])
        self.assertEqual([b[o]["idle_rss_mib"] for o in ("linux", "macos", "windows")], [475, 240, 350])
        self.assertEqual(check.artifact_budget("semola-code-1-linux-x86_64.AppImage", b["linux"]), 90)
        self.assertEqual(check.artifact_budget("semola-code-1-linux-x86_64.tar.gz", b["linux"]), 15)
        with tempfile.TemporaryDirectory() as tmp:
            bad = Path(tmp) / "b.json"
            bad.write_text(json.dumps({**BUDGETS, "mode": "maybe"}))
            with self.assertRaises(ValueError):
                check.load_budgets(bad)

    def test_cli(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            f = Path(tmp) / "r.json"
            f.write_text(json.dumps(result(500, 100)))
            with contextlib.redirect_stdout(io.StringIO()):
                self.assertEqual(check.main(["c", str(f)]), 0)
            with contextlib.redirect_stderr(io.StringIO()):
                self.assertEqual(check.main(["c"]), 2)


if __name__ == "__main__":
    unittest.main()
