"""Shared, stdlib-only helpers (Python >= 3.9)."""
from __future__ import annotations

import hashlib
import json
import os
import re
import stat
import subprocess
import tempfile
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Callable, Iterable, Optional, Sequence, Tuple

EXIT_OK = 0
EXIT_FAIL = 1
EXIT_BLOCKED = 2

WORKFLOW_DIR = "WORKFLOW_HANDOFFS"
STATE_DIR = ".agent-workflow"

SLUG_RE = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,63}")
# Names Windows treats as devices (with or without an extension): a task folder called "nul" cannot exist there.
_WINDOWS_RESERVED = frozenset(
    ["con", "prn", "aux", "nul"] + ["com%d" % n for n in range(1, 10)] + ["lpt%d" % n for n in range(1, 10)]
)


class WfError(Exception):
    """A user-facing problem: the command is blocked and exits with code 2."""


# --------------------------------------------------------------------------- time

_TS_RE = re.compile(
    r"^(\d{4})-(\d{2})-(\d{2})"
    r"(?:[Tt ](\d{2}):(\d{2})(?::(\d{2})(?:[.,](\d+))?)?)?"
    r"\s*([Zz]|[+-]\d{2}(?::?\d{2})?)?$"
)


def utc_now() -> str:
    """Current UTC time as ``YYYY-MM-DDTHH:MM:SSZ``."""
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def parse_ts(value: Any, require_offset: bool = False) -> datetime:
    """Parse an ISO-8601 / RFC 3339 timestamp into an aware UTC datetime.

    Lenient mode (default) accepts everything ``datetime.fromisoformat`` accepts (naive values
    count as UTC) plus fractions of any length on every supported Python. ``require_offset=True``
    is the strict RFC 3339 ``date-time`` shape (time with seconds and a UTC offset).
    Raises ``ValueError`` for anything else.
    """
    if not isinstance(value, str):
        raise ValueError("timestamp must be a string")
    text = value.strip()
    parsed: Optional[datetime] = None
    if not require_offset:
        try:
            candidate = text[:-1] + "+00:00" if text[-1:] in ("Z", "z") else text
            parsed = datetime.fromisoformat(candidate)
        except ValueError:
            parsed = None
    if parsed is None:
        match = _TS_RE.match(text)
        if not match:
            raise ValueError("invalid RFC 3339 timestamp: %r" % (value,))
        year, month, day, hour, minute, second, fraction, offset = match.groups()
        if require_offset and (hour is None or second is None or offset is None):
            raise ValueError("timestamp needs a time with seconds and a UTC offset: %r" % (value,))
        micro = int((fraction or "0")[:6].ljust(6, "0"))
        tzinfo = timezone.utc
        if offset and offset not in ("Z", "z"):
            sign = 1 if offset[0] == "+" else -1
            digits = offset[1:].replace(":", "")
            tzinfo = timezone(sign * timedelta(hours=int(digits[:2]), minutes=int(digits[2:4] or 0)))
        parsed = datetime(
            int(year), int(month), int(day), int(hour or 0), int(minute or 0), int(second or 0), micro,
            tzinfo=tzinfo,
        )
    if parsed.tzinfo is None:
        if require_offset:
            raise ValueError("timestamp has no UTC offset: %r" % (value,))
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc)


# --------------------------------------------------------------------------- hashing

def normalize_newlines(data: bytes) -> bytes:
    return data.replace(b"\r\n", b"\n").replace(b"\r", b"\n")


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def sha256_file(path: Any) -> str:
    digest = hashlib.sha256()
    with open(str(path), "rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def normalized_sha256_bytes(data: bytes) -> str:
    """SHA-256 of text with CRLF/CR folded to LF (stable across ``autocrlf`` checkouts)."""
    return hashlib.sha256(normalize_newlines(data)).hexdigest()


def normalized_sha256_file(path: Any) -> str:
    return normalized_sha256_bytes(Path(path).read_bytes())


# --------------------------------------------------------------------------- files

def read_text(path: Any) -> str:
    return Path(path).read_text(encoding="utf-8-sig")


_WINDOWS = os.name == "nt"
# Access denied, sharing violation, lock violation: what Windows reports while another process holds the file for a moment.
_TRANSIENT_WINERRORS = (5, 32, 33)
_RETRIES = 10
_PAUSE_SECONDS = 0.05


def _retry_sharing_violation(action: Callable[[], Any], path: Any) -> Any:
    """Run ``action`` again after a short pause when Windows reports a sharing problem on ``path``.

    Antivirus scanners, search indexers and cloud-sync clients keep a freshly written file open for a moment; a
    replace or delete that hits that moment fails although nothing is wrong. A read-only file is not retried
    (waiting does not help) and neither is any other platform's error.
    """
    for attempt in range(_RETRIES):
        try:
            return action()
        except PermissionError as error:
            transient = _WINDOWS and getattr(error, "winerror", None) in _TRANSIENT_WINERRORS
            if not transient or attempt == _RETRIES - 1 or (os.path.exists(str(path)) and not os.access(str(path), os.W_OK)):
                raise
            time.sleep(_PAUSE_SECONDS * (attempt + 1))


def replace_file(source: Any, destination: Any) -> None:
    """``os.replace`` that tolerates the short sharing violations Windows reports (see ``_retry_sharing_violation``)."""
    _retry_sharing_violation(lambda: os.replace(str(source), str(destination)), destination)


def remove_file(path: Any) -> None:
    """``os.unlink`` that tolerates the short sharing violations Windows reports (see ``_retry_sharing_violation``)."""
    _retry_sharing_violation(lambda: os.unlink(str(path)), path)


def write_bytes_atomic(path: Any, data: bytes) -> None:
    """Write ``data`` to ``path`` through a temporary file in the same directory.

    The file keeps the permissions of the one it replaces (a new file gets the normal umask default;
    ``mkstemp`` alone would leave it readable by the owner only).
    """
    target = Path(path)
    target.parent.mkdir(parents=True, exist_ok=True)
    try:
        mode = stat.S_IMODE(target.stat().st_mode)
    except OSError:
        umask = os.umask(0)
        os.umask(umask)
        mode = 0o666 & ~umask
    handle_fd, temp_name = tempfile.mkstemp(prefix=target.name + ".", suffix=".tmp", dir=str(target.parent))
    try:
        with os.fdopen(handle_fd, "wb") as handle:
            handle.write(data)
            handle.flush()
            try:
                os.fsync(handle.fileno())
            except OSError:
                pass
        try:
            os.chmod(temp_name, mode)
        except OSError:
            pass
        replace_file(temp_name, target)
    except BaseException:
        try:
            os.unlink(temp_name)
        except OSError:
            pass
        raise


def write_text_atomic(path: Any, text: str, newline: Optional[str] = "\n") -> None:
    """Write UTF-8 text atomically. ``newline`` is ``"\\n"``, ``"\\r\\n"`` or ``None`` (keep as is)."""
    if newline is not None:
        text = text.replace("\r\n", "\n").replace("\r", "\n")
        if newline != "\n":
            text = text.replace("\n", newline)
    write_bytes_atomic(path, text.encode("utf-8"))


def load_json(path: Any) -> Any:
    return json.loads(read_text(path))


def dump_json(path: Any, obj: Any) -> None:
    write_text_atomic(path, json.dumps(obj, indent=2, ensure_ascii=False) + "\n")


# --------------------------------------------------------------------------- paths

def valid_slug(slug: Any) -> bool:
    """Task folder name usable on every platform (no separators, no ``..``, no trailing dot, no Windows device name)."""
    if not isinstance(slug, str) or not SLUG_RE.fullmatch(slug) or ".." in slug or slug.endswith("."):
        return False
    return slug.split(".", 1)[0].lower() not in _WINDOWS_RESERVED


def require_slug(slug: Any) -> str:
    if not valid_slug(slug):
        raise WfError("invalid task slug %r (use letters, digits, '.', '_' or '-'; at most 64 characters)" % (slug,))
    return slug


def rel_posix(path: Any, root: Any) -> str:
    """``path`` relative to ``root`` with ``/`` separators. ``ValueError`` if it is outside."""
    return Path(path).resolve().relative_to(Path(root).resolve()).as_posix()


def resolve_within(root: Any, relative: Any) -> Path:
    """Resolve ``relative`` below ``root``; ``ValueError`` when it would escape the workspace."""
    root_resolved = Path(root).resolve()
    candidate = (root_resolved / str(relative)).resolve()
    if candidate != root_resolved and root_resolved not in candidate.parents:
        raise ValueError("Path escapes workspace: %s" % (relative,))
    return candidate


def in_scope(target: str, allowed_paths: Iterable[str]) -> bool:
    """True when ``target`` is one of ``allowed_paths`` or below one of them (exact files or dir prefixes)."""
    return any(
        target == allowed.rstrip("/") or target.startswith(allowed.rstrip("/") + "/")
        for allowed in allowed_paths
    )


def find_project_root(start: Any = None) -> Path:
    """Nearest ancestor that holds ``.agent-workflow/install.json`` or ``WORKFLOW_HANDOFFS``.

    Falls back to the nearest git root, then to ``start`` itself.
    """
    origin = Path(start if start is not None else Path.cwd()).resolve()
    git_root: Optional[Path] = None
    for candidate in [origin] + list(origin.parents):
        if (candidate / STATE_DIR / "install.json").is_file() or (candidate / WORKFLOW_DIR).is_dir():
            return candidate
        if git_root is None and (candidate / ".git").exists():
            git_root = candidate
    return git_root or origin


def task_dir(root: Any, slug: str) -> Path:
    """``<root>/WORKFLOW_HANDOFFS/<slug>`` (the slug must stay inside ``WORKFLOW_HANDOFFS``)."""
    base = Path(root).resolve() / WORKFLOW_DIR
    try:
        return resolve_within(base, slug)
    except ValueError as error:
        raise WfError("task slug %r escapes %s/" % (slug, WORKFLOW_DIR)) from error


# --------------------------------------------------------------------------- git

def run_git(root: Any, *args: str, timeout: float = 30.0) -> Optional[Tuple[int, str]]:
    """Run ``git`` in ``root``. Returns ``(returncode, stdout)`` or ``None`` when git is unavailable."""
    try:
        completed = subprocess.run(
            ["git"] + list(args),
            cwd=str(root),
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            timeout=timeout,
        )
    except (OSError, subprocess.SubprocessError):
        return None
    return completed.returncode, completed.stdout.decode("utf-8", errors="replace")


def git_available(root: Any) -> bool:
    result = run_git(root, "rev-parse", "--is-inside-work-tree")
    return bool(result and result[0] == 0 and result[1].strip() == "true")
