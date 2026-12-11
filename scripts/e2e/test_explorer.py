"""Tests for explorer.py, with a fake app instead of a Tauri build."""

from __future__ import annotations

import contextlib
import io
import json
import sys
import tempfile
import textwrap
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import explorer  # noqa: E402

# Stands in for the app: sorts its arguments like Rust (workspace file, folders, files) and logs
# the events the real app logs; "wrong" miscounts, "silent" logs nothing, "crash" exits, "deaf"
# never notices changes on disk.
FAKE_APP = textwrap.dedent(
    """
    import json, os, pathlib, sys, time
    mode = sys.argv[1]
    args = sys.argv[2:]
    data = pathlib.Path(args[args.index("--data-dir") + 1])
    paths = [pathlib.Path(a) for i, a in enumerate(args) if a != "--data-dir" and (i == 0 or args[i - 1] != "--data-dir")]
    (data / "logs").mkdir(parents=True)
    log = open(data / "logs" / "semola-1.log", "w")
    def event(name, fields):
        log.write("2026-12-09 10:00:00.000 INFO [semola] " + name + " " + json.dumps(fields) + "\\n")
        log.flush()
    if mode == "crash":
        sys.exit(4)
    if mode != "silent":
        ws = [p for p in paths if p.suffix == ".semola-workspace"]
        folders = [p for p in paths if p.is_dir()]
        files = [p for p in paths if p.is_file() and p not in ws]
        event("app.args", {"files": len(files), "folders": len(folders), "workspace": bool(ws)})
        for w in ws:
            text = "\\n".join(l for l in w.read_text().splitlines() if not l.startswith("//"))
            raw = json.loads(text)
            listed = [w.parent / f["path"] for f in raw["folders"]]
            found = sum(1 for p in listed if p.is_dir())
            event("workspace.open", {"path": str(w), "folders": found + (1 if mode == "wrong" else 0),
                  "missing": len(listed) - found, "settings": len(raw["settings"]), "source": "cli"})
        for f in folders:
            event("explorer.root", {"action": "add", "path": str(f), "source": "cli"})
        for f in files:
            event("file.open", {"path": str(f), "outcome": "ok", "ms": 1})
        for f in folders:
            event("explorer.list", {"path": str(f), "entries": len(os.listdir(f)), "skipped": 0, "outcome": "ok"})
        if folders and files:
            event("watch.set", {"roots": len(folders), "files": len(files), "ignored": 0, "polled": 0, "exclude": []})
            texts = {f: f.read_text() for f in files}
            reloaded = deleted = False
            while mode != "deaf" and not (reloaded and deleted):
                for f in files:
                    if not f.exists() and not deleted:
                        event("watch.change", {"created": 0, "modified": 0, "removed": 1, "rescan": False})
                        event("doc.deleted", {"dirty": False})
                        deleted = True
                    elif f.exists() and f.read_text() != texts[f] and not reloaded:
                        event("watch.change", {"created": 0, "modified": 1, "removed": 0, "rescan": False})
                        event("doc.reload", {"reason": "external", "outcome": "reloaded"})
                        reloaded = True
                time.sleep(0.05)
    time.sleep(60)
    """
)


class FixtureTest(unittest.TestCase):
    def test_two_roots_outside_folder_links_and_workspace_file(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            fx = explorer.build_fixture(Path(tmp))
            names = sorted(p.name for p in fx["rootA"].iterdir())
            self.assertIn(".hidden", names)
            self.assertEqual(len(names), fx["entriesA"])
            if (fx["rootA"] / "escape").is_symlink():
                self.assertEqual(fx["entriesA"], 6)
                self.assertTrue((fx["rootA"] / "escape" / "secret.txt").is_file())
            text = fx["workspace"].read_text()
            self.assertTrue(text.startswith("// generated"))
            raw = json.loads(text.split("\n", 1)[1])
            self.assertEqual([f["path"] for f in raw["folders"]], ["rootA", "rootB", "gone"])
            self.assertEqual(raw["settings"], {"explorer.showHiddenFiles": False})


class EventsTest(unittest.TestCase):
    def test_parses_named_events_only(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            logs = Path(tmp)
            self.assertEqual(explorer.events(logs / "missing"), [])
            (logs / "semola-1.log").write_text(
                'x INFO [webview] workbench.ready {"at": 1}\n'
                "x INFO [webview] file.open {broken}\n"
                "x INFO [webview] plain text line\n"
                'x INFO [semola] explorer.list {"entries": 3}\n',
                encoding="utf-8",
            )
            self.assertEqual(
                explorer.events(logs),
                [("workbench.ready", {"at": 1}), ("explorer.list", {"entries": 3})],
            )


class RunTest(unittest.TestCase):
    def command(self, mode: str) -> list[str]:
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        app = Path(tmp.name) / "fake_app.py"
        app.write_text(FAKE_APP, encoding="utf-8")
        return [sys.executable, str(app), mode]

    def run_main(self, argv: list[str]) -> tuple[int, str]:
        with contextlib.redirect_stdout(io.StringIO()) as out, contextlib.redirect_stderr(io.StringIO()):
            code = explorer.main(argv)
        return code, out.getvalue()

    def test_every_check_passes_with_a_correct_app(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "r.json"
            code, text = self.run_main(
                ["explorer.py", "--timeout", "20", "--out", str(out), "--", *self.command("ok")]
            )
            self.assertEqual(code, 0, text)
            self.assertIn("12 passed, 0 failed", text)
            result = json.loads(out.read_text())
            self.assertTrue(all(c["pass"] for c in result["checks"]))
            self.assertEqual(set(result["events"]), {"workspace", "folder", "watch"})

    def test_a_wrong_count_fails_that_check(self) -> None:
        code, text = self.run_main(["explorer.py", "--timeout", "20", "--", *self.command("wrong")])
        self.assertEqual(code, 1)
        self.assertIn("FAIL  workspace: 2 folders, 1 missing, 1 setting", text)
        self.assertIn("11 passed, 1 failed", text)

    def test_changes_on_disk_not_noticed_fail_those_checks(self) -> None:
        code, text = self.run_main(["explorer.py", "--timeout", "3", "--", *self.command("deaf")])
        self.assertEqual(code, 1)
        self.assertIn("PASS  watch.set: the folder and 2 open files, none ignored", text)
        self.assertIn("FAIL  doc.reload of the clean file changed outside", text)
        self.assertIn("FAIL  doc.deleted of the file deleted outside", text)
        self.assertIn("9 passed, 3 failed", text)

    def test_watch_root_is_a_link_to_root_a_where_one_can_be_made(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            fx = explorer.build_fixture(Path(tmp))
            root = explorer.watch_root(Path(tmp), fx)
            self.assertEqual(root.resolve(), fx["rootA"].resolve())
            if root.is_symlink():
                self.assertEqual(root.name, "linkA")
                self.assertTrue((root / "a.txt").is_file())

    def test_watching_waits_for_both_files_and_the_watched_set(self) -> None:
        opened = [("file.open", {"outcome": "ok"})] * 2
        self.assertFalse(explorer.watching(opened))
        self.assertFalse(explorer.watching([*opened, ("watch.set", {"roots": 1, "files": 1})]))
        self.assertTrue(explorer.watching([*opened, ("watch.set", {"roots": 1, "files": 2})]))

    def test_no_events_or_an_early_exit(self) -> None:
        code, text = self.run_main(["explorer.py", "--timeout", "1", "--", *self.command("silent")])
        self.assertEqual(code, 3)
        self.assertIn("no log events", text)
        code, text = self.run_main(["explorer.py", "--timeout", "20", "--", *self.command("crash")])
        self.assertEqual(code, 3)
        self.assertIn("exited first, code 4", text)

    def test_keep_leaves_the_fixture(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            keep = Path(tmp) / "fx"
            code, _ = self.run_main(
                ["explorer.py", "--keep", str(keep), "--timeout", "20", "--", *self.command("ok")]
            )
            self.assertEqual(code, 0)
            self.assertTrue((keep / "two.semola-workspace").is_file())
            # An existing folder is not reused.
            code, text = self.run_main(["explorer.py", "--keep", str(keep), "--", *self.command("ok")])
            self.assertEqual(code, 3)

    def test_usage(self) -> None:
        for argv in (["x"], ["x", "--"], ["x", "--timeout", "--", "a"], ["x", "--what", "1", "--", "a"],
                     ["x", "--timeout", "soon", "--", "a"]):
            with contextlib.redirect_stderr(io.StringIO()):
                self.assertEqual(explorer.main(argv), 2, argv)


if __name__ == "__main__":
    unittest.main()
