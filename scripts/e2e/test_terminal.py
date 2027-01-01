"""Tests for terminal.py, with a fake app instead of a Tauri build."""

from __future__ import annotations

import contextlib
import io
import json
import sys
import tempfile
import textwrap
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
import terminal  # noqa: E402

# Stands in for the app: logs the workbench, the terminal's start in the folder it was given and,
# when a line arrives (the e2e variable, or the file `typed` the fake xdotool writes), the shell's
# echo and answer in the terminal's log. "home" starts the terminal elsewhere, "mute" never
# answers, "crash" exits.
FAKE_APP = textwrap.dedent(
    """
    import json, os, pathlib, sys, time
    mode = sys.argv[1]
    args = sys.argv[2:]
    data = pathlib.Path(args[args.index("--data-dir") + 1])
    (data / "logs" / "terminal").mkdir(parents=True)
    log = open(data / "logs" / "semola-1.log", "w")
    out = open(data / "logs" / "terminal" / "semola-1-t1.log", "w")
    def event(name, fields):
        log.write("2026-12-14 10:00:00.000 INFO [semola] " + name + " " + json.dumps(fields) + "\\n")
        log.flush()
    def shown(text):
        out.write("2026-12-14 10:00:00.000 OUT " + json.dumps(text) + "\\n")
        out.flush()
    if mode == "crash":
        sys.exit(4)
    settings = json.loads((data / "settings.json").read_text())
    event("workbench.ready", {"ms": 1})
    line = os.environ.get("SEMOLA_E2E_TERMINAL_INPUT")
    typed = data.parent / "typed"
    if not line:
        while not typed.exists():
            time.sleep(0.05)
        event("command.run", {"id": "workbench.action.terminal.toggleTerminal", "source": "keyboard"})
    event("terminal.spawn", {"id": "t1", "shell": "bash", "args": ["-l"],
          "cwd": "home" if mode == "home" else "root", "cols": 80, "rows": 24})
    shown("\\x1b[?2004h$ ")
    if line:
        event("terminal.testInput", {"bytes": len(line)})
    else:
        while typed.read_text() == "":
            time.sleep(0.05)
        line = typed.read_text()
    if mode != "mute" and settings.get("log.captureContent"):
        shown(line.rstrip("\\r") + "\\r\\n")
        shown("e2e-te\\x1b[0mrm-ok\\r\\n$ ")
    time.sleep(60)
    """
)


class FixtureTest(unittest.TestCase):
    def test_root_folder_and_full_log_on(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            fx = terminal.build_fixture(Path(tmp))
            self.assertTrue((fx["root"] / "a.txt").is_file())
            settings = json.loads((fx["data"] / "settings.json").read_text())
            self.assertEqual(settings, {"log.captureContent": True})


class OutputTest(unittest.TestCase):
    def test_joins_out_lines_without_escapes_and_skips_input(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp) / "logs" / "terminal"
            folder.mkdir(parents=True)
            (folder / "a-t1.log").write_text(
                "t OUT " + json.dumps("$ echo e2e\"-term-\"ok\r\n") + "\n"
                "t IN " + json.dumps("e2e-term-ok") + "\n"
                "t OUT " + json.dumps("e2e-te\x1b[1;32mrm-o") + "\n"
                "t OUT " + json.dumps("k\r\n") + "\n"
                "t OUT <12 bytes>\n",
                encoding="utf-8",
            )
            text = terminal.terminal_output(Path(tmp))
            self.assertEqual(text, '$ echo e2e"-term-"oke2e-term-ok')
            self.assertEqual(text.count(terminal.MARKER), 1)

    def test_the_typed_line_alone_does_not_match(self) -> None:
        self.assertNotIn(terminal.MARKER, terminal.LINE)


class RunTest(unittest.TestCase):
    def command(self, mode: str) -> list[str]:
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        app = Path(tmp.name) / "fake_app.py"
        app.write_text(FAKE_APP, encoding="utf-8")
        return [sys.executable, str(app), mode]

    def run_main(self, argv: list[str]) -> tuple[int, str]:
        with contextlib.redirect_stdout(io.StringIO()) as out, contextlib.redirect_stderr(io.StringIO()):
            code = terminal.main(argv)
        return code, out.getvalue()

    def test_input_mode_passes_with_a_correct_app(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "r.json"
            code, text = self.run_main(
                ["terminal.py", "--input", "--timeout", "20", "--out", str(out), "--", *self.command("ok")]
            )
            self.assertEqual(code, 0, text)
            self.assertIn("terminal e2e (--input): 3 passed, 0 failed", text)
            result = json.loads(out.read_text())
            self.assertTrue(all(c["pass"] for c in result["checks"]))

    def test_keys_mode_presses_then_types_once_the_shell_has_spoken(self) -> None:
        calls: list[str] = []
        base: dict = {}
        real_fixture = terminal.build_fixture

        def fixture(path: Path) -> dict:
            base["path"] = path
            (path / "typed").parent.mkdir(parents=True, exist_ok=True)
            return real_fixture(path)

        def press(_pid: int) -> None:
            calls.append("toggle")
            (base["path"] / "typed").write_text("", encoding="utf-8")

        def type_line(_pid: int) -> None:
            calls.append("type")
            (base["path"] / "typed").write_text(terminal.LINE + "\r", encoding="utf-8")

        with mock.patch.object(terminal, "build_fixture", fixture), mock.patch.object(
            terminal, "press_toggle", press
        ), mock.patch.object(terminal, "type_line", type_line), mock.patch.object(
            terminal.shutil, "which", lambda _name: "/usr/bin/xdotool"
        ), mock.patch.dict(terminal.os.environ, {terminal.INPUT_VARIABLE: "leftover"}):
            code, text = self.run_main(["terminal.py", "--keys", "--timeout", "20", "--", *self.command("ok")])
            self.assertEqual(terminal.os.environ[terminal.INPUT_VARIABLE], "leftover")
        self.assertEqual(code, 0, text)
        self.assertEqual(calls, ["toggle", "type"])
        self.assertIn("PASS  Ctrl+` ran Toggle Terminal from the keyboard", text)

    def test_a_terminal_started_at_home_fails_that_check(self) -> None:
        code, text = self.run_main(["terminal.py", "--input", "--timeout", "20", "--", *self.command("home")])
        self.assertEqual(code, 1)
        self.assertIn("FAIL  terminal.spawn in the workspace folder", text)

    def test_no_answer_fails_after_the_timeout(self) -> None:
        code, text = self.run_main(["terminal.py", "--input", "--timeout", "3", "--", *self.command("mute")])
        self.assertEqual(code, 1)
        self.assertIn("FAIL  the shell answered e2e-term-ok", text)

    def test_a_failure_shows_the_events_and_the_raw_log(self) -> None:
        code, text = self.run_main(["terminal.py", "--input", "--timeout", "3", "--", *self.command("mute")])
        self.assertEqual(code, 1)
        self.assertIn('terminal.testInput {"bytes": 19}', text)
        self.assertIn('OUT "\\u001b[?2004h$ "', text)

    def test_a_success_shows_neither(self) -> None:
        code, text = self.run_main(["terminal.py", "--input", "--timeout", "20", "--", *self.command("ok")])
        self.assertEqual(code, 0, text)
        self.assertNotIn("terminal.testInput {", text)
        self.assertNotIn(" OUT ", text)

    def test_the_report_is_short_and_plain(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp) / "logs" / "terminal"
            folder.mkdir(parents=True)
            lines = [f"t OUT \"{n} \u2500\"" for n in range(200)]
            (folder / "a-t1.log").write_text("\n".join(lines), encoding="utf-8")
            text = terminal.report([], Path(tmp))
            self.assertTrue(text.isascii())
            self.assertIn("199 \\u2500", text)
            self.assertNotIn("OUT \"100 ", text)

    def test_an_early_exit(self) -> None:
        code, text = self.run_main(["terminal.py", "--input", "--timeout", "20", "--", *self.command("crash")])
        self.assertEqual(code, 3)
        self.assertIn("exited first", text)

    def test_keys_without_xdotool(self) -> None:
        with mock.patch.object(terminal.shutil, "which", lambda _name: None):
            code, text = self.run_main(["terminal.py", "--keys", "--", "app"])
        self.assertEqual(code, 3)
        self.assertIn("needs xdotool", text)

    def test_usage(self) -> None:
        for argv in (
            ["terminal.py", "--", "app"],
            ["terminal.py", "--keys", "--input", "--", "app"],
            ["terminal.py", "--input"],
            ["terminal.py", "--input", "--timeout", "x", "--", "app"],
        ):
            with contextlib.redirect_stderr(io.StringIO()):
                self.assertIsNone(terminal.parse(argv), argv)
        self.assertEqual(terminal.parse(["t", "--keys", "--", "a", "b"])["command"], ["a", "b"])


if __name__ == "__main__":
    unittest.main()
