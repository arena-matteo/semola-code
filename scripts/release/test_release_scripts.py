"""Tests for package.py and smoke.py (standard library only; no Tauri build needed)."""

from __future__ import annotations

import contextlib
import hashlib
import io
import json
import os
import stat
import sys
import tarfile
import tempfile
import textwrap
import time
import unittest
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import package  # noqa: E402
import smoke  # noqa: E402

# Stands in for the app: writes log lines into <data-dir>/logs, then waits to be stopped.
FAKE_APP = textwrap.dedent(
    """
    import sys, time, pathlib
    events, exit_code = sys.argv[1].split(","), int(sys.argv[2])
    data = pathlib.Path(sys.argv[sys.argv.index("--data-dir") + 1])
    (data / "logs").mkdir(parents=True)
    with open(data / "logs" / "semola-1.log", "w") as f:
        for e in filter(None, events):
            f.write("2026-12-06 10:00:00.000 " + e + " {}\\n")
    if sys.argv[3] != "--data-dir":
        # argv[3]: file outside the data dir that receives the pid of a long-lived child.
        import subprocess
        child = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(60)"])
        pathlib.Path(sys.argv[3]).write_text(str(child.pid))
    if exit_code >= 0:
        sys.exit(exit_code)
    time.sleep(60)
    """
)


class PackageTest(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.tmp = Path(self._tmp.name)
        self.out = self.tmp / "out"

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def file(self, name: str, data: bytes = b"binary") -> Path:
        p = self.tmp / name
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(data)
        return p

    def test_version_and_tag_check(self) -> None:
        conf = self.file("tauri.conf.json", json.dumps({"version": "0.1.0-alpha.1"}).encode())
        self.assertEqual(package.version(conf), "0.1.0-alpha.1")
        self.assertEqual(package.version(), json.loads(package.CONF.read_text())["version"])
        out = io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(out):
            self.assertEqual(package.main(["p", "check-tag", f"v{package.version()}"]), 0)
            self.assertEqual(package.main(["p", "check-tag", "v9.9.9"]), 1)
        self.assertIn("expected v", out.getvalue())

    def test_windows_zip_layout(self) -> None:
        exe = self.file("semola-code.exe", b"MZ")
        dest = package.package_windows(exe, "1.2.3", self.out)
        self.assertEqual(dest.name, "semola-code-1.2.3-windows-x64.zip")
        with zipfile.ZipFile(dest) as z:
            self.assertEqual(
                sorted(z.namelist()),
                ["Semola Code/data/README.txt", "Semola Code/semola-code.exe"],
            )
            self.assertEqual(z.read("Semola Code/semola-code.exe"), b"MZ")

    def test_linux_appimage_and_tarball(self) -> None:
        binary = self.file("semola-code", b"ELF")
        appimage = self.file("bundle/appimage/Semola Code_1.2.3_amd64.AppImage", b"AI")
        image, archive = package.package_linux(binary, appimage, "1.2.3", self.out)
        self.assertEqual(image.name, "semola-code-1.2.3-linux-x86_64.AppImage")
        self.assertTrue(os.access(image, os.X_OK))
        self.assertEqual(archive.name, "semola-code-1.2.3-linux-x86_64.tar.gz")
        with tarfile.open(archive) as t:
            members = {m.name: m for m in t.getmembers()}
        self.assertEqual(
            sorted(members),
            ["semola-code", "semola-code/data", "semola-code/data/README.txt",
             "semola-code/semola-code"],
        )
        self.assertEqual(members["semola-code/semola-code"].mode, 0o755)
        self.assertEqual(members["semola-code/data/README.txt"].mode, 0o644)
        self.assertEqual(members["semola-code/semola-code"].uid, 0)

    def test_macos_zip_stages_app_and_data_folder(self) -> None:
        app = self.tmp / "Semola Code.app"
        self.file("Semola Code.app/Contents/MacOS/semola-code", b"MACHO")
        (app / "Contents" / "MacOS" / "semola-code").chmod(0o755)
        staged: list[str] = []

        def fake_zipper(src: Path, dest: Path) -> None:
            staged.extend(sorted(str(p.relative_to(src)) for p in src.rglob("*")))
            mode = (src / "Semola Code.app/Contents/MacOS/semola-code").stat().st_mode
            self.assertTrue(mode & stat.S_IXUSR)
            dest.write_bytes(b"zip")

        dest = package.package_macos(app, "1.2.3", "universal", self.out, zipper=fake_zipper)
        self.assertEqual(dest.name, "semola-code-1.2.3-macos-universal.zip")
        self.assertIn("Semola Code.app/Contents/MacOS/semola-code", staged)
        self.assertIn("semola-code-data/README.txt", staged)

    def test_sums_match_sha256sum_format_and_skip_themselves(self) -> None:
        self.file("out/b.zip", b"bbb")
        self.file("out/a.tar.gz", b"aaa")
        (self.out / package.SUMS).write_text("stale")
        sums = package.write_sums(self.out).read_text()
        expected = "".join(
            f"{hashlib.sha256(d).hexdigest()}  {n}\n" for n, d in [("a.tar.gz", b"aaa"), ("b.zip", b"bbb")]
        )
        self.assertEqual(sums, expected)

    def test_usage(self) -> None:
        with contextlib.redirect_stderr(io.StringIO()):
            self.assertEqual(package.main(["p"]), 2)
            self.assertEqual(package.main(["p", "nonsense"]), 2)


class SmokeTest(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.app = Path(self._tmp.name) / "fake_app.py"
        self.app.write_text(FAKE_APP)

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def run_smoke(self, events: str, exit_code: int, timeout: float = 20) -> tuple[int, str]:
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = smoke.smoke([sys.executable, str(self.app), events, str(exit_code)], timeout, 0.1)
        return code, out.getvalue()

    def test_pass_when_both_events_are_logged(self) -> None:
        code, out = self.run_smoke("app.start,ui.ready", -1)
        self.assertEqual(code, 0, out)
        self.assertIn("smoke PASS", out)
        self.assertIn("ui.ready: 2026-12-06 10:00:00.000 ui.ready {}", out)

    def test_timeout_when_the_web_view_never_reports(self) -> None:
        code, out = self.run_smoke("app.start", -1, timeout=1.5)
        self.assertEqual(code, 1)
        self.assertIn("ui.ready: MISSING", out)
        self.assertIn("timeout", out)

    def test_early_exit_fails_fast(self) -> None:
        code, out = self.run_smoke("app.start", 3)
        self.assertEqual(code, 1)
        self.assertIn("exited first, code 3", out)

    @unittest.skipIf(os.name == "nt", "process-group check is POSIX; Windows uses taskkill /T")
    def test_children_of_the_program_are_stopped_too(self) -> None:
        pid_file = Path(self._tmp.name) / "child.pid"
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            cmd = [sys.executable, str(self.app), "app.start,ui.ready", "-1", str(pid_file)]
            code = smoke.smoke(cmd, 20, 0.1)
        self.assertEqual(code, 0, out.getvalue())
        child = int(pid_file.read_text())
        time.sleep(0.5)
        with self.assertRaises(ProcessLookupError):
            os.kill(child, 0)  # gone, not left behind as an orphan

    def test_event_names_match_whole_words(self) -> None:
        tmp = Path(self._tmp.name) / "logs"
        tmp.mkdir()
        (tmp / "x.log").write_text("t app.started {}\nt ui.ready {}\n")
        self.assertEqual(list(smoke.found_events(tmp)), ["ui.ready"])
        self.assertEqual(smoke.found_events(tmp / "missing"), {})

    def test_usage(self) -> None:
        with contextlib.redirect_stderr(io.StringIO()):
            self.assertEqual(smoke.main(["s", "app"]), 2)


if __name__ == "__main__":
    unittest.main()
