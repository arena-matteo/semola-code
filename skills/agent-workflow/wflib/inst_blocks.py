"""Managed blocks inside existing text files and the optional three-way merge (standard library only)."""
from __future__ import annotations

import os
import shutil
import subprocess
import tempfile
from typing import List, Optional, Tuple

from wflib.common import WfError


def detect_newline(text: str) -> str:
    return "\r\n" if "\r\n" in text else "\n"


def has_block(text: str, begin: str, end: str) -> bool:
    start = text.find(begin)
    return start != -1 and text.find(end, start) != -1


def upsert_block(text: str, begin: str, end: str, body_lines: List[str]) -> str:
    """Insert the marked block at the end of ``text`` or refresh it in place; the rest of the file is untouched."""
    newline = detect_newline(text)
    block = newline.join([begin] + list(body_lines) + [end])
    start = text.find(begin)
    if start != -1:
        stop = text.find(end, start)
        if stop == -1:
            raise WfError("unterminated agent-workflow block (begin marker without end marker); fix the file by hand")
        return text[:start] + block + text[stop + len(end):]
    head = text
    if head and not head.endswith(("\n", "\r")):
        head += newline
    if head:
        head += newline
    return head + block + newline


def remove_block(text: str, begin: str, end: str) -> Tuple[str, bool]:
    """Remove the marked block (and the blank line added with it); ``(text, False)`` when there is none."""
    start = text.find(begin)
    stop = text.find(end, start) if start != -1 else -1
    if start == -1 or stop == -1:
        return text, False
    head, tail = text[:start], text[stop + len(end):]
    if tail.startswith("\r\n"):
        tail = tail[2:]
    elif tail.startswith("\n"):
        tail = tail[1:]
    if head.endswith("\r\n\r\n"):
        head = head[:-2]
    elif head.endswith("\n\n"):
        head = head[:-1]
    return head + tail, True


def merge3(base: bytes, ours: bytes, theirs: bytes, timeout: float = 30.0) -> Tuple[Optional[bytes], str]:
    """Clean three-way merge through ``git merge-file`` or ``(None, reason)``; the newline style of ``ours`` is kept."""
    git = shutil.which("git")
    if git is None:
        return None, "git is not available for the merge"
    style = "\r\n" if b"\r\n" in ours else "\n"

    def lf(data: bytes) -> bytes:
        return data.replace(b"\r\n", b"\n").replace(b"\r", b"\n")

    with tempfile.TemporaryDirectory(prefix="wf-merge-") as folder:
        paths = []
        for name, data in (("ours", ours), ("base", base), ("theirs", theirs)):
            path = os.path.join(folder, name)
            with open(path, "wb") as handle:
                handle.write(lf(data))
            paths.append(path)
        try:
            completed = subprocess.run(
                [git, "merge-file", "-p", "-L", "ours", "-L", "base", "-L", "theirs"] + paths,
                cwd=folder, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=timeout,
            )
        except (OSError, subprocess.SubprocessError):
            return None, "git merge-file could not run"
    if completed.returncode == 0:
        merged = completed.stdout
        return (merged if style == "\n" else merged.replace(b"\n", b"\r\n")), "merged cleanly"
    if 0 < completed.returncode < 128:
        return None, "%d conflicting hunk(s)" % completed.returncode
    return None, "git merge-file failed"
