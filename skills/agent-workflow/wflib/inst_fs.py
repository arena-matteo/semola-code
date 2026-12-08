"""Filesystem helpers shared by the discovery and install modules (standard library only, Python >= 3.9)."""
from __future__ import annotations

import os
import stat as stat_module
from pathlib import Path
from typing import Any

from wflib.common import WfError, resolve_within, write_bytes_atomic
from wflib.layout import clean_rel

REPARSE_POINT = 0x400  # FILE_ATTRIBUTE_REPARSE_POINT (symlinks and junctions on Windows)


def is_link_like(path: Any) -> bool:
    """True for symlinks and, on Windows, junctions and other reparse points (without following them)."""
    try:
        info = os.lstat(str(path))
    except OSError:
        return False
    if stat_module.S_ISLNK(info.st_mode):
        return True
    return bool(getattr(info, "st_file_attributes", 0) & REPARSE_POINT)


def safe_rel(value: Any, what: str = "path") -> str:
    """A normalised relative POSIX path or ``WfError`` (rejects absolute paths, drives, ``..`` and odd characters)."""
    try:
        rel = clean_rel(value, what)
    except ValueError as error:
        raise WfError(str(error)) from error
    if isinstance(value, str) and value.strip() != rel:
        raise WfError("%s is not a normalised relative POSIX path: %r" % (what, value))
    return rel


def dest_path(root: Any, rel: str) -> Path:
    """Destination of ``rel`` below ``root``: stays inside it and no component below ``root`` is a link."""
    rel = safe_rel(rel)
    try:
        resolved = resolve_within(root, rel)
    except ValueError as error:
        raise WfError("path escapes the project folder: %s" % rel) from error
    current = Path(root).resolve()
    for part in rel.split("/"):
        current = current / part
        if is_link_like(current):
            raise WfError("refusing to write through a symbolic link or junction: %s" % rel)
    return resolved


def read_limited(path: Any, limit: int = 262144) -> str:
    """Up to ``limit`` bytes of a text file decoded leniently; empty string when unreadable."""
    try:
        with open(str(path), "rb") as handle:
            data = handle.read(limit)
    except OSError:
        return ""
    return data.decode("utf-8", errors="replace")


def write_file(path: Path, data: bytes) -> None:
    """Atomic write keeping the permissions of an existing file (new files get the default umask permissions)."""
    mode = None
    if os.name != "nt":
        try:
            mode = stat_module.S_IMODE(path.stat().st_mode)
        except OSError:
            current_umask = os.umask(0)
            os.umask(current_umask)
            mode = 0o666 & ~current_umask
    write_bytes_atomic(path, data)
    if mode is not None:
        try:
            os.chmod(str(path), mode)
        except OSError:
            pass
