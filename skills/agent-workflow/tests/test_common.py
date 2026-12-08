"""Tests for wflib.common, wflib.digest and wflib.frontmatter."""
from __future__ import annotations

import os
import stat
import sys
import tempfile
import unittest
from datetime import timezone
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from wflib import common as c  # noqa: E402
from wflib import frontmatter as fm  # noqa: E402
from wflib.digest import canonical_bytes, plan_digest  # noqa: E402

ROOT = Path(__file__).resolve().parents[3]


class ParseTs(unittest.TestCase):
    def test_lenient_accepts_everything_the_legacy_parser_accepted(self):
        for value in ("2026-01-02T10:00:00Z", "2026-01-02T10:00:00+00:00", "2026-01-02T10:00:00", "2026-01-02 10:00:00"):
            self.assertEqual(c.parse_ts(value).tzinfo is not None, True, value)
        self.assertEqual(c.parse_ts("2026-01-02T10:00:00Z"), c.parse_ts("2026-01-02T10:00:00"))

    def test_fractions_of_any_length_and_offsets(self):
        self.assertEqual(c.parse_ts("2026-01-02T10:00:00.5Z").microsecond, 500000)
        self.assertEqual(c.parse_ts("2026-01-02T10:00:00.1234567Z").microsecond, 123456)
        self.assertEqual(c.parse_ts("2026-01-02T10:30:00+01:00").astimezone(timezone.utc).hour, 9)
        self.assertEqual(c.parse_ts("2026-01-02T10:30:00+0100").astimezone(timezone.utc).minute, 30)

    def test_strict_mode_is_rfc3339_shaped(self):
        c.parse_ts("2026-01-02T10:00:00Z", require_offset=True)
        c.parse_ts("2026-01-02T10:00:00.25+02:00", require_offset=True)
        for bad in ("2026-01-02T10:00:00", "2026-01-02", "2026-01-02T10:00Z", "not-a-date", "2026-13-45T99:99:99Z", ""):
            with self.assertRaises(ValueError, msg=bad):
                c.parse_ts(bad, require_offset=True)

    def test_garbage_and_non_strings_raise_value_error(self):
        for bad in ("garbage", "2026-13-45T10:00:00Z", None, 5):
            with self.assertRaises(ValueError, msg=repr(bad)):
                c.parse_ts(bad)


class Hashing(unittest.TestCase):
    def test_normalized_hash_ignores_line_endings_only(self):
        self.assertEqual(c.normalized_sha256_bytes(b"a\r\nb\r\n"), c.normalized_sha256_bytes(b"a\nb\n"))
        self.assertEqual(c.normalized_sha256_bytes(b"a\rb"), c.normalized_sha256_bytes(b"a\nb"))
        self.assertNotEqual(c.normalized_sha256_bytes(b"a\nb\n"), c.normalized_sha256_bytes(b"a\nc\n"))
        self.assertNotEqual(c.sha256_bytes(b"a\r\n"), c.sha256_bytes(b"a\n"))

    def test_file_hashes(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "f.txt"
            path.write_bytes(b"x\r\ny\r\n")
            self.assertEqual(c.sha256_file(path), c.sha256_bytes(b"x\r\ny\r\n"))
            self.assertEqual(c.normalized_sha256_file(path), c.normalized_sha256_bytes(b"x\ny\n"))

    def test_plan_digest_ignores_volatile_fields_and_key_order(self):
        base = {"schema_version": "2.0", "payload": {"steps": [1, 2], "summary": "s"}, "task_id": "t",
                "handoff_id": "a", "created_at": "2026-01-01T00:00:00Z", "approval": {"status": "pending", "evidence": None}}
        other = {"approval": {"status": "approved", "evidence": {"x": 1}}, "created_at": "2027-01-01T00:00:00Z",
                 "handoff_id": "b", "task_id": "t", "payload": {"summary": "s", "steps": [1, 2]}, "schema_version": "2.0"}
        self.assertEqual(plan_digest(base), plan_digest(other))
        changed = dict(other, payload={"summary": "s", "steps": [1, 2, 3]})
        self.assertNotEqual(plan_digest(base), plan_digest(changed))
        self.assertEqual(canonical_bytes({"b": 1, "a": "é"}), '{"a":"é","b":1}'.encode("utf-8"))


class Files(unittest.TestCase):
    def test_atomic_write_newline_handling(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "sub" / "f.txt"
            c.write_text_atomic(path, "a\r\nb\nc")
            self.assertEqual(path.read_bytes(), b"a\nb\nc")
            c.write_text_atomic(path, "a\nb", newline="\r\n")
            self.assertEqual(path.read_bytes(), b"a\r\nb")
            c.write_text_atomic(path, "a\r\nb", newline=None)
            self.assertEqual(path.read_bytes(), b"a\r\nb")
            self.assertEqual([p.name for p in path.parent.iterdir()], ["f.txt"], "no temp files left behind")

    def test_atomic_write_keeps_permissions(self):
        if os.name == "nt":
            self.skipTest("POSIX permission bits")
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "f.txt"
            path.write_bytes(b"old")
            os.chmod(path, 0o640)
            c.write_bytes_atomic(path, b"new")
            self.assertEqual(path.read_bytes(), b"new")
            self.assertEqual(stat.S_IMODE(path.stat().st_mode), 0o640, "existing mode preserved")
            fresh = Path(tmp) / "g.txt"
            c.write_bytes_atomic(fresh, b"x")
            umask = os.umask(0)
            os.umask(umask)
            self.assertEqual(stat.S_IMODE(fresh.stat().st_mode), 0o666 & ~umask, "new file gets the umask default")

    def test_json_round_trip_is_utf8_and_lf(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "d.json"
            c.dump_json(path, {"k": "è"})
            self.assertTrue(path.read_bytes().endswith(b"}\n"))
            self.assertIn("è".encode("utf-8"), path.read_bytes())
            self.assertEqual(c.load_json(path), {"k": "è"})
            path.write_bytes(b"\xef\xbb\xbf{\"a\": 1}")
            self.assertEqual(c.load_json(path), {"a": 1}, "BOM tolerated")


def sharing_violation() -> PermissionError:
    error = PermissionError(13, "Access is denied", None, 5)
    if getattr(error, "winerror", None) != 5:
        error.winerror = 5  # the constructor ignores it away from Windows
    return error


class SharingViolations(unittest.TestCase):
    """Windows reports a short PermissionError while a scanner or indexer holds a freshly written file."""

    def test_a_short_sharing_violation_is_retried(self):
        calls = []
        real_replace = os.replace

        def flaky(source, destination):
            calls.append(source)
            if len(calls) < 3:
                raise sharing_violation()
            real_replace(source, destination)

        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "f.json"
            path.write_bytes(b"old")
            with mock.patch.object(c, "_WINDOWS", True), mock.patch.object(c.time, "sleep") as sleep, mock.patch.object(c.os, "replace", flaky):
                c.write_bytes_atomic(path, b"new")
            self.assertEqual(path.read_bytes(), b"new")
            self.assertEqual((len(calls), sleep.call_count), (3, 2))
            self.assertEqual([p.name for p in path.parent.iterdir()], ["f.json"], "no temp file left behind")

    def test_a_lock_that_does_not_go_away_is_reported_and_leaves_nothing_behind(self):
        def locked(source, destination):
            raise sharing_violation()

        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "f.json"
            with mock.patch.object(c, "_WINDOWS", True), mock.patch.object(c.time, "sleep"), mock.patch.object(c.os, "replace", locked):
                with self.assertRaises(PermissionError):
                    c.write_bytes_atomic(path, b"new")
            self.assertEqual(list(path.parent.iterdir()), [])

    def test_other_platforms_are_not_retried(self):
        calls = []

        def locked(source, destination):
            calls.append(source)
            raise sharing_violation()

        with tempfile.TemporaryDirectory() as tmp:
            with mock.patch.object(c, "_WINDOWS", False), mock.patch.object(c.time, "sleep") as sleep, mock.patch.object(c.os, "replace", locked):
                with self.assertRaises(PermissionError):
                    c.write_bytes_atomic(Path(tmp) / "f.json", b"x")
            self.assertEqual((len(calls), sleep.call_count), (1, 0))

    def test_a_read_only_destination_is_not_retried(self):
        calls = []

        def locked(source, destination):
            calls.append(source)
            raise sharing_violation()

        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "ro.json"
            path.write_bytes(b"old")
            os.chmod(path, stat.S_IREAD)
            try:
                if os.access(str(path), os.W_OK):
                    self.skipTest("this account can write read-only files")
                with mock.patch.object(c, "_WINDOWS", True), mock.patch.object(c.time, "sleep") as sleep, mock.patch.object(c.os, "replace", locked):
                    with self.assertRaises(PermissionError):
                        c.write_bytes_atomic(path, b"new")
                self.assertEqual((len(calls), sleep.call_count), (1, 0))
            finally:
                os.chmod(path, stat.S_IWRITE | stat.S_IREAD)

    def test_remove_file_is_retried_too(self):
        calls = []
        real_unlink = os.unlink

        def flaky(path):
            calls.append(path)
            if len(calls) < 3:
                raise sharing_violation()
            real_unlink(path)

        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "gone.txt"
            path.write_bytes(b"x")
            with mock.patch.object(c, "_WINDOWS", True), mock.patch.object(c.time, "sleep"), mock.patch.object(c.os, "unlink", flaky):
                c.remove_file(path)
            self.assertFalse(path.exists())
            self.assertEqual(len(calls), 3)


class Paths(unittest.TestCase):
    def test_slug_rules(self):
        for good in ("task-1", "Task_1.v2", "a", "console", "com10", "auxiliary", "v1.0"):
            self.assertTrue(c.valid_slug(good), good)
        for bad in ("", "../x", "a/b", "a b", "-x", ".hidden", "a..b", "x" * 65, None, "task\n", "task.", "nul", "COM1", "con.v2", "Lpt9.txt"):
            self.assertFalse(c.valid_slug(bad), repr(bad))
        with self.assertRaises(c.WfError):
            c.require_slug("../x")

    def test_resolve_within_and_scope(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            self.assertEqual(c.resolve_within(root, "a/../b"), (root / "b").resolve())
            for bad in ("../x", "a/../../x", str(Path(tmp).parent / "elsewhere")):
                with self.assertRaises(ValueError, msg=bad):
                    c.resolve_within(root, bad)
            self.assertEqual(c.rel_posix(root / "a" / "b.txt", root), "a/b.txt")
        self.assertTrue(c.in_scope("src/a.py", ["src"]))
        self.assertTrue(c.in_scope("src", ["src/"]))
        self.assertFalse(c.in_scope("srcx/a.py", ["src"]))
        self.assertFalse(c.in_scope("a.py", []))

    def test_task_dir_stays_inside_workflow_handoffs(self):
        with tempfile.TemporaryDirectory() as tmp:
            self.assertEqual(c.task_dir(tmp, "t1"), (Path(tmp).resolve() / "WORKFLOW_HANDOFFS" / "t1"))
            with self.assertRaises(c.WfError):
                c.task_dir(tmp, "../../x")

    def test_find_project_root(self):
        with tempfile.TemporaryDirectory() as tmp:
            top = Path(tmp).resolve()
            deep = top / "a" / "b" / "c"
            deep.mkdir(parents=True)
            self.assertEqual(c.find_project_root(deep), deep, "no marker: start dir")
            (top / ".git").mkdir()
            self.assertEqual(c.find_project_root(deep), top)
            (top / "a" / "WORKFLOW_HANDOFFS").mkdir()
            self.assertEqual(c.find_project_root(deep), top / "a", "nearest workflow marker wins over git root")


class Frontmatter(unittest.TestCase):
    TEXT = "---\nname: X\ndescription: >-\n  first line\n  second line\ntools:\n  - read_file\n  - 'grep search'\nhandoffs:\n  - label: Go\n    agent: Y\n    prompt: >-\n      Do it\n      now.\n    send: true\n---\n# Body\n"

    def test_split_and_blocks(self):
        front, body = fm.split(self.TEXT)
        self.assertEqual(body, "# Body\n")
        self.assertEqual([k for k, _ in fm.blocks(front)], ["name", "description", "tools", "handoffs"])
        self.assertEqual(fm.get_value(front, "name"), "X")
        self.assertEqual(fm.get_value(front, "description"), "first line second line")
        self.assertEqual(fm.get_list(front, "tools"), ["read_file", "grep search"])
        self.assertEqual(fm.join(front, body), self.TEXT)

    def test_handoffs_parser(self):
        entries = fm.get_handoffs(self.TEXT)
        self.assertEqual(entries, [{"label": "Go", "agent": "Y", "prompt": "Do it now.", "send": "true"}])

    def test_set_block_replace_remove_append(self):
        front, _ = fm.split(self.TEXT)
        self.assertEqual(fm.get_list(fm.set_block(front, "tools", ["tools: [a, b]"]), "tools"), ["a", "b"])
        self.assertIsNone(fm.get_block(fm.set_block(front, "handoffs", None), "handoffs"))
        self.assertEqual(fm.get_value(fm.set_block(front, "model", ["model: m1"]), "model"), "m1")

    def test_newline_helpers_and_no_frontmatter(self):
        self.assertEqual(fm.detect_newline("a\r\nb"), "\r\n")
        self.assertEqual(fm.restore_newlines("a\nb", "\r\n"), "a\r\nb")
        self.assertEqual(fm.split("no front matter\n"), (None, "no front matter\n"))

    def test_real_agent_files_round_trip(self):
        agents = ROOT / "agents"
        if not agents.is_dir():
            self.skipTest("agents/ not present in this layout")
        files = sorted(agents.glob("*.agent.md"))
        self.assertGreaterEqual(len(files), 4)
        for path in files:
            text = path.read_text(encoding="utf-8")
            front, body = fm.split(text)
            self.assertIsNotNone(front, path.name)
            self.assertTrue(fm.get_value(front, "name"), path.name)
            self.assertEqual(fm.join(front, body), text.replace("\r\n", "\n"), path.name)


if __name__ == "__main__":
    unittest.main()
