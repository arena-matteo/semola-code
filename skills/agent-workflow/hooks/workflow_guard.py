#!/usr/bin/env python3
"""agent-workflow hooks guard for GitHub Copilot (CLI / VS Code) ``preToolUse`` and ``agentStop`` hooks.

Self-contained (standard library only, Python >= 3.9, no imports from ``wflib``) and FAIL-OPEN: any
internal error prints ``{}`` ("no opinion", never an approval), is logged best-effort and exits 0.
It writes only ``.agent-workflow/hook-state.json`` and ``.agent-workflow/hook.log`` (max ~100 KB).

    python workflow_guard.py --event <preToolUse|PreToolUse|agentStop|Stop> [--role authoring|executor|any] [--root DIR]

The payload is one JSON object on stdin, the decision one JSON object on stdout. Environment:
``WF_GUARD_MODE=enforce`` (default) | ``warn`` (log, allow) | ``off``.

Rules (``enforce``)
  R1  all roles (incl. ``any``): shell tools must not run human-only operations: ``wf.py approve``,
      ``wf.py adopt|upgrade|rollback|uninstall ... --apply``, ``wf.py hooks install``.
  R2  ``--role authoring`` (Promptizer/Prompter/Planner): file tools may only CREATE a NEW file under
      ``WORKFLOW_HANDOFFS/<slug>/`` (``HANDOFF.md`` may be overwritten). Everything else is denied.
  R3  ``--role executor``: file mutations only (a) inside ``allowed_paths`` of the active step marker(s)
      ``WORKFLOW_HANDOFFS/*/.active-step.json`` (union), (b) NEW files under ``WORKFLOW_HANDOFFS/<task>/``,
      (c) overwriting ``.active-step.json`` / ``HANDOFF.md``. Existing artifacts there are immutable.
  R4  ``agentStop`` + executor: an active marker whose step has no ``report.<step>.r*.json`` blocks the stop
      (at most twice per marker; the counter lives in ``.agent-workflow/hook-state.json``).

Documentation relied on (hooks are a PREVIEW feature, so parsing is tolerant: unknown fields are ignored)
  https://docs.github.com/en/copilot/reference/hooks-reference
    * event name selects the payload style. camelCase ``preToolUse``: ``{sessionId, timestamp, cwd, toolName,
      toolArgs}``; VS Code compatible ``PreToolUse``: ``{hook_event_name, session_id, timestamp, cwd, tool_name,
      tool_input}`` (``tool_input`` is parsed from a JSON string "when possible"; ``tool_name`` is then the Claude
      name, e.g. ``Bash``/``Write``/``Edit``). ``agentStop``: ``{..., cwd, transcriptPath, stopReason,
      stop_hook_active}``; ``Stop``: ``{hook_event_name, ..., cwd, transcript_path, stop_reason, stop_hook_active}``.
    * ``preToolUse`` output: ``{"permissionDecision": "allow|deny|ask", "permissionDecisionReason": str}``; empty
      output (``{}``) = default behaviour, so "no opinion" is ``{}`` and we never print ``allow``.
    * ``agentStop`` output: ``{"decision": "block", "reason": str}`` (same names in both styles); the CLI ends the
      turn anyway after 8 consecutive blocks, we self-limit to 2 per marker.
    * command ``preToolUse`` hooks are FAIL-CLOSED on a non-zero exit / crash (timeouts are fail-open), hence the
      guard always exits 0 and ``hooks.example.json`` wraps the interpreter call.
    * agent-scoped hooks (frontmatter ``hooks:``) accept ``PreToolUse``/``Stop``; a subagent's ``Stop`` runs as
      ``SubagentStop`` (same output names), so ``subagentStop`` is accepted as an alias of ``agentStop``.
  https://code.visualstudio.com/docs/agent-customization/hooks and
  https://code.visualstudio.com/docs/agents/reference/hooks-reference (legacy Local harness)
    * Local harness hooks send the snake_case payload and read ``hookSpecificOutput`` (``hookEventName``,
      ``permissionDecision``, ``permissionDecisionReason`` / ``decision``, ``reason``). For the VS Code compatible
      style (PascalCase event or snake_case payload) the output therefore carries BOTH the documented top-level
      fields and the ``hookSpecificOutput`` wrapper; the camelCase style prints the top-level fields only.
"""
from __future__ import annotations

import json
import os
import re
import sys
import time

TYPE_CHECKING = False
if TYPE_CHECKING:  # annotations only: importing typing would slow down every hook call
    from typing import Any, Dict, List, Optional, Tuple

WORKFLOW_DIR = "WORKFLOW_HANDOFFS"
STATE_DIR = ".agent-workflow"
MARKER_NAME = ".active-step.json"
HANDOFF_NAME = "HANDOFF.md"
STATE_FILE = "hook-state.json"
LOG_FILE = "hook.log"
MAX_LOG_BYTES = 100 * 1024
MAX_STOP_BLOCKS = 2
MAX_MARKER_BYTES = 1024 * 1024
MAX_STDIN_BYTES = 16 * 1024 * 1024
ROLES = ("authoring", "executor", "any")
MODES = ("enforce", "warn", "off")

_NT = os.name == "nt"

_USAGE = (
    "usage: workflow_guard.py --event <preToolUse|PreToolUse|agentStop|Stop> "
    "[--role authoring|executor|any] [--root DIR]\n"
    "Reads one JSON hook payload on stdin and prints one JSON decision on stdout ({} = no opinion).\n"
    "Environment: WF_GUARD_MODE=enforce|warn|off. See the module docstring for the rules.\n"
)

_EVENT_KINDS = {"pretooluse": "tool", "agentstop": "stop", "stop": "stop", "subagentstop": "stop"}

# Tool-name hints (case-insensitive substrings).
_SHELL_HINTS = ("exec", "bash", "powershell", "pwsh", "shell", "terminal", "runcommand", "run_command", "cmd")
_SHELL_EXACT = frozenset(("sh", "zsh", "ksh", "fish", "cmd", "run", "command"))
_MUTATE_HINTS = (
    "edit", "write", "create", "replace", "insert", "patch", "delete", "move", "rename", "remove", "append",
    "save", "overwrite", "update", "modify", "mkdir", "touch", "copy", "truncate", "unlink",
)
_DELETE_HINTS = ("delete", "remove", "unlink", "rmdir")
_MOVE_HINTS = ("move", "rename")
_READ_SUBCOMMANDS = frozenset(("view", "read", "list", "ls", "find", "search", "show", "cat"))

# Argument keys (normalised: lower case, without '_', '-' and spaces).
_COMMAND_KEYS = frozenset(("command", "cmd", "commandline", "script", "input", "commands", "code", "text", "args", "arguments"))
_PATH_KEYS = frozenset((
    "path", "paths", "file", "files", "filepath", "filepaths", "filename", "filenames", "target", "targets",
    "targetfile", "destination", "dest", "dirpath", "directory", "dir", "folder", "newpath", "oldpath",
    "source", "src", "uri", "abspath", "absolutepath", "relativepath", "fullpath", "topath", "frompath",
))
_PATCH_KEYS = frozenset(("input", "patch", "diff", "patchtext", "unifieddiff", "changes", "edit", "operation", "operations"))
_CONTENT_KEYS = frozenset((
    "content", "filetext", "text", "newstr", "oldstr", "newstring", "oldstring", "code", "body", "data", "contents",
))

_WF_BARE = "wf"
_WF_FILE = re.compile(r"^wf\.(?:py|exe|cmd|bat|ps1|sh)$", re.IGNORECASE)
_APPLY_COMMANDS = frozenset(("adopt", "upgrade", "rollback", "uninstall"))
_WRAPPERS = frozenset((
    "py", "pwsh", "powershell", "cmd", "bash", "sh", "zsh", "env", "sudo", "call", "exec", "time", "nohup", "uv",
    "uvx", "pipx", "poetry", "start", "command", "builtin", "xargs", "npx",
))
_SEPARATORS = ";&|\n\r`(){}"


# --------------------------------------------------------------------------- small helpers

def _ci(text: str) -> str:
    """Comparison key for paths: case-insensitive on Windows only."""
    return text.lower() if _NT else text


def _nk(key: Any) -> str:
    return re.sub(r"[\s_\-]", "", str(key)).lower()


def _allow(reason: str = "", rule: str = "") -> Dict[str, str]:
    return {"decision": "allow", "reason": reason, "rule": rule}


def _deny(rule: str, reason: str) -> Dict[str, str]:
    return {"decision": "deny", "reason": "%s: %s" % (rule, reason), "rule": rule}


def _block(rule: str, reason: str) -> Dict[str, str]:
    return {"decision": "block", "reason": reason, "rule": rule}


def _first(payload: Dict[str, Any], *keys: str) -> Any:
    for key in keys:
        value = payload.get(key)
        if value is not None:
            return value
    return None


def _event_kind(event: Any) -> Optional[str]:
    return _EVENT_KINDS.get(str(event or "").strip().lower())


def _norm_role(role: Any) -> str:
    text = str(role or "any").strip().lower()
    return text if text in ROLES else "any"


def _norm_mode(mode: Any) -> str:
    text = str(mode or "enforce").strip().lower()
    return text if text in MODES else "enforce"


def _is_vscode_style(event: Any, payload: Optional[Dict[str, Any]]) -> bool:
    if str(event or "")[:1].isupper():
        return True
    return isinstance(payload, dict) and "hook_event_name" in payload


# --------------------------------------------------------------------------- payload access

def tool_name_of(payload: Dict[str, Any]) -> str:
    name = _first(payload, "toolName", "tool_name", "tool", "name")
    return name if isinstance(name, str) else ""


def tool_args_of(payload: Dict[str, Any]) -> Any:
    """Tool arguments: an object when possible, else the raw string (free-form tools such as ``apply_patch``)."""
    raw = _first(payload, "toolArgs", "tool_args", "tool_input", "toolInput", "arguments", "args", "input")
    if isinstance(raw, str):
        text = raw.strip()
        if text[:1] in ("{", "["):
            try:
                return json.loads(text)
            except (ValueError, RecursionError):
                return raw
    return raw


def _strings(value: Any, depth: int = 0) -> List[str]:
    if depth > 5:
        return []
    if isinstance(value, str):
        return [value]
    found: List[str] = []
    if isinstance(value, dict):
        for item in value.values():
            found.extend(_strings(item, depth + 1))
    elif isinstance(value, (list, tuple)):
        for item in value:
            found.extend(_strings(item, depth + 1))
    return found


# --------------------------------------------------------------------------- R1: human-only wf commands

def _is_shell_tool(name: str) -> bool:
    lowered = name.lower()
    return lowered in _SHELL_EXACT or any(hint in lowered for hint in _SHELL_HINTS)


def _joined(value: Any) -> List[str]:
    strings = _strings(value)
    if isinstance(value, (list, tuple)) and len(strings) > 1:
        return strings + [" ".join(strings)]
    return strings


def _command_texts(args: Any) -> List[str]:
    texts: List[str] = []
    if isinstance(args, str):
        texts.append(args)
    elif isinstance(args, dict):
        for key, value in args.items():
            if _nk(key) in _COMMAND_KEYS:
                texts.extend(_joined(value))
        if not texts:
            texts.extend(_joined(args))  # unknown schema: every string value counts
    elif isinstance(args, (list, tuple)):
        texts.extend(_joined(args))
    if len(texts) > 1:
        texts.append(" ".join(texts))
    return texts


def _split_command(text: str) -> Tuple[List[List[str]], List[str]]:
    """Split a shell command line into segments of unquoted tokens (quotes removed, separators split).

    Quoted strings containing whitespace are also returned in ``nested`` so that ``bash -c "..."`` and
    ``powershell -Command '...'`` are scanned recursively. Escapes are deliberately not interpreted
    (Windows paths use backslashes); the recursion makes the scan tolerant to mis-split quotes.
    """
    segments: List[List[str]] = [[]]
    nested: List[str] = []
    buffer: List[str] = []
    started = False
    index, size = 0, len(text)

    def flush() -> None:
        nonlocal buffer, started
        if started:
            segments[-1].append("".join(buffer))
        buffer, started = [], False

    while index < size:
        char = text[index]
        if char in "\"'":
            end = text.find(char, index + 1)
            if end == -1:
                end = size
            inner = text[index + 1:end]
            if re.search(r"\s", inner):
                nested.append(inner)
            buffer.append(inner)
            started = True
            index = end + 1
            continue
        if char in _SEPARATORS:
            flush()
            if segments[-1]:
                segments.append([])
        elif char.isspace():
            flush()
        else:
            buffer.append(char)
            started = True
        index += 1
    flush()
    return [segment for segment in segments if segment], nested


def _basename(token: str) -> str:
    return re.split(r"[\\/]", token.strip("\"'"))[-1]


def _is_wrapper(token: str) -> bool:
    base = re.sub(r"\.exe$", "", _basename(token).lower())
    return base.startswith("python") or base in _WRAPPERS


def _is_apply_flag(token: str) -> bool:
    head = token.strip("\"'").split("=", 1)[0].lower()
    return len(head) >= 3 and head.startswith("--") and "--apply".startswith(head)


def _scan_tokens(tokens: List[str]) -> Optional[str]:
    for index, token in enumerate(tokens):
        base = _basename(token)
        if not _WF_FILE.match(base):  # wf.py & co. are distinctive: they count anywhere on the line
            if base.lower() != _WF_BARE:
                continue
            before = index - 1
            while before >= 0 and tokens[before][:1] in ("-", "/"):
                before -= 1
            if before >= 0 and not _is_wrapper(tokens[before]):
                continue  # a bare "wf" is only a command at the start of a segment or after an interpreter
        rest = tokens[index + 1:]
        position = 0
        while position < len(rest) and rest[position].startswith("-"):
            position += 1
        if position >= len(rest):
            continue
        sub = rest[position].strip("\"'").lower()
        after = rest[position + 1:]
        if sub == "approve":
            return "wf approve"
        if sub in _APPLY_COMMANDS and any(_is_apply_flag(item) for item in after):
            return "wf %s --apply" % sub
        if sub == "hooks":
            action = next((item for item in after if not item.startswith("-")), "")
            if action.strip("\"'").lower() == "install":
                return "wf hooks install"
    return None


def human_only_operation(text: Any, _depth: int = 0) -> Optional[str]:
    """Name of the human-only ``wf`` operation run by the command line ``text`` (``None`` when there is none)."""
    if not isinstance(text, str) or not text.strip():
        return None
    segments, nested = _split_command(text)
    for tokens in segments:
        found = _scan_tokens(tokens)
        if found:
            return found
    if _depth < 3:
        for inner in nested:
            found = human_only_operation(inner, _depth + 1)
            if found:
                return found
    return None


# --------------------------------------------------------------------------- mutation targets

def _op_kind(name: str) -> str:
    if any(hint in name for hint in _DELETE_HINTS):
        return "delete"
    if any(hint in name for hint in _MOVE_HINTS):
        return "move"
    return "write"


def _looks_like_path(text: str) -> bool:
    return any(char in text for char in "/\\.")


def _path_values(args: Any) -> List[str]:
    found: List[str] = []

    def walk(value: Any, is_path_key: bool, depth: int) -> None:
        if depth > 6:
            return
        if isinstance(value, str):
            text = value.strip()
            if is_path_key and text and "\n" not in text and ("://" not in text or text[:7].lower() == "file://"):
                found.append(text)
        elif isinstance(value, (list, tuple)):
            for item in value:
                walk(item, is_path_key, depth + 1)
        elif isinstance(value, dict):
            # {"src/a.py": "content"} (a path -> content map) as opposed to an object like {"path": "src/a.py", ...}
            if is_path_key and not any(_nk(key) in _PATH_KEYS for key in value) and all(
                isinstance(item, str) and isinstance(key, str) and _looks_like_path(key) for key, item in value.items()
            ):
                found.extend(key.strip() for key in value if key.strip() and "\n" not in key)
            for key, item in value.items():
                walk(item, _nk(key) in _PATH_KEYS, depth + 1)

    walk(args, False, 0)
    return found


_PATCH_HEADER = re.compile(r"^\*\*\*\s+(Add|Update|Delete)\s+File:\s*(.+?)\s*$")
_PATCH_MOVE = re.compile(r"^\*\*\*\s+Move\s+to:\s*(.+?)\s*$")


def _diff_path(text: str) -> str:
    text = text.split("\t", 1)[0].strip().strip("\"'")
    if text.startswith(("a/", "b/")):
        text = text[2:]
    return text


def _parse_patch(text: str, unified: bool) -> List[Tuple[str, str]]:
    """Targets named by ``*** Add/Update/Delete File:`` / ``*** Move to:`` headers and unified-diff ``---``/``+++`` pairs."""
    lines = text.splitlines()
    found: List[Tuple[str, str]] = []
    index = 0
    while index < len(lines):
        line = lines[index]
        header = _PATCH_HEADER.match(line)
        if header:
            verb, path = header.group(1).lower(), header.group(2)
            if verb == "delete":
                found.append(("delete", path))
            elif verb == "update":
                move = _PATCH_MOVE.match(lines[index + 1]) if index + 1 < len(lines) else None
                if move:
                    found.append(("move", path))
                    found.append(("move", move.group(1)))
                    index += 1
                else:
                    found.append(("write", path))
            else:
                found.append(("write", path))
        elif unified and line.startswith("--- ") and index + 1 < len(lines) and lines[index + 1].startswith("+++ "):
            old, new = _diff_path(line[4:]), _diff_path(lines[index + 1][4:])
            if new == "/dev/null":
                if old and old != "/dev/null":
                    found.append(("delete", old))
            else:
                found.append(("write", new))
                if old and old not in ("/dev/null", new):
                    found.append(("move", old))
            index += 1
        index += 1
    return found


def _patch_targets(args: Any, patch_tool: bool) -> List[Tuple[str, str]]:
    found: List[Tuple[str, str]] = []

    def visit(value: Any, key: Optional[str], depth: int) -> None:
        if depth > 6:
            return
        if isinstance(value, str):
            norm = _nk(key) if key is not None else ""
            if norm in _CONTENT_KEYS and not patch_tool:
                return
            keyed = key is None or norm in _PATCH_KEYS
            if patch_tool or keyed or value.lstrip().startswith("*** Begin Patch"):
                found.extend(_parse_patch(value, unified=patch_tool or keyed))
        elif isinstance(value, dict):
            for sub_key, item in value.items():
                visit(item, str(sub_key), depth + 1)
        elif isinstance(value, (list, tuple)):
            for item in value:
                visit(item, key, depth + 1)

    visit(args, None, 0)
    return found


def mutation_targets(tool_name: str, args: Any) -> List[Tuple[str, str]]:
    """``(kind, raw_path)`` pairs a tool call would mutate (``kind``: write | delete | move). Read-only tools give ``[]``."""
    name = (tool_name or "").lower()
    if isinstance(args, dict):
        sub = args.get("command")
        if isinstance(sub, str) and sub.strip().lower() in _READ_SUBCOMMANDS:
            return []  # str_replace_editor style "view"
    targets: List[Tuple[str, str]] = []
    if any(hint in name for hint in _MUTATE_HINTS):
        kind = _op_kind(name)
        targets.extend((kind, raw) for raw in _path_values(args))
    targets.extend(_patch_targets(args, "patch" in name or "diff" in name))
    unique: List[Tuple[str, str]] = []
    for item in targets:
        if item not in unique:
            unique.append(item)
    return unique


# --------------------------------------------------------------------------- paths

def resolve_root(explicit: Optional[str], payload: Optional[Dict[str, Any]] = None) -> str:
    """``--root`` as given, else the payload cwd walked up to the nearest workflow/git root."""
    if explicit:
        return os.path.abspath(os.path.expanduser(explicit))
    start = None
    if isinstance(payload, dict):
        for key in ("cwd", "workingDirectory", "working_directory"):
            value = payload.get(key)
            if isinstance(value, str) and value.strip() and os.path.isdir(value.strip()):
                start = value.strip()
                break
    start = os.path.abspath(start or os.getcwd())
    git_root = None
    current = start
    while True:
        if os.path.isdir(os.path.join(current, WORKFLOW_DIR)) or os.path.isdir(os.path.join(current, STATE_DIR)):
            return current
        if git_root is None and os.path.exists(os.path.join(current, ".git")):
            git_root = current
        parent = os.path.dirname(current)
        if parent == current:
            break
        current = parent
    return git_root or start


def _to_rel(raw: str, root_real: str) -> Optional[str]:
    """Repo-relative ``/`` path of ``raw`` (``""`` = the root itself); ``None`` when it points outside ``root_real``."""
    text = raw.strip()
    if len(text) >= 2 and text[0] == text[-1] and text[0] in "\"'":
        text = text[1:-1].strip()
    if not text or "\x00" in text:
        return None
    if text[:7].lower() == "file://":
        from urllib.parse import unquote  # lazy: only needed for file:// URIs

        text = unquote(text[7:])
        if re.match(r"^/[A-Za-z]:", text):
            text = text[1:]
    text = text.replace("\\", "/")
    if text.startswith("//?/"):  # Windows extended-length prefix: \\?\C:\dir or \\?\UNC\server\share\dir
        text = ("//" + text[8:]) if text[4:8].upper() == "UNC/" else text[4:]
    if _NT and re.match(r"^/[A-Za-z](?:/|$)", text):
        text = text[1] + ":" + text[2:]  # MSYS / Git Bash style /c/dir
    if text.startswith("~"):
        text = os.path.expanduser(text)
    try:
        candidate = os.path.normpath(os.path.join(root_real, text))
        if os.path.normcase(os.path.splitdrive(candidate)[0]) != os.path.normcase(os.path.splitdrive(root_real)[0]):
            return None  # another drive or share: outside, and never worth a (possibly slow) network lookup
        real = os.path.realpath(candidate)
        if os.path.normcase(real) == os.path.normcase(root_real):
            return ""
        rel = os.path.relpath(real, root_real).replace(os.sep, "/")
    except (OSError, ValueError):
        return None
    if rel == ".." or rel.startswith("../") or os.path.isabs(rel):
        return None
    return rel


def _norm_scope(entry: str, root_real: str) -> Optional[str]:
    text = entry.strip().replace("\\", "/")
    if not text:
        return None
    if os.path.isabs(text) or re.match(r"^[A-Za-z]:/", text):
        return _to_rel(text, root_real) or None
    while text.startswith("./"):
        text = text[2:]
    text = os.path.normpath(text.rstrip("/") or ".").replace("\\", "/")
    if text in (".", "") or text == ".." or text.startswith("../"):
        return None
    return text


def _in_scope(rel: str, entries: List[str]) -> bool:
    key = _ci(rel)
    return any(key == _ci(entry) or key.startswith(_ci(entry) + "/") for entry in entries)


# --------------------------------------------------------------------------- active step markers and state

def load_markers(root: str) -> List[Dict[str, Any]]:
    """Active-step markers ``WORKFLOW_HANDOFFS/*/.active-step.json`` (unreadable ones are returned with ``valid=False``)."""
    base = os.path.join(root, WORKFLOW_DIR)
    try:
        names = sorted(os.listdir(base))
    except OSError:
        return []
    markers: List[Dict[str, Any]] = []
    for name in names:
        path = os.path.join(base, name, MARKER_NAME)
        if not os.path.isfile(path):
            continue
        info: Dict[str, Any] = {
            "task": name, "path": "%s/%s/%s" % (WORKFLOW_DIR, name, MARKER_NAME), "valid": False,
            "step_id": None, "allowed_paths": [], "started_at": "", "dir": os.path.join(base, name),
        }
        try:
            if os.path.getsize(path) > MAX_MARKER_BYTES:
                raise ValueError("marker too large")
            with open(path, "rb") as handle:
                data = json.loads(handle.read().decode("utf-8-sig"))
            if not isinstance(data, dict):
                raise ValueError("marker is not an object")
            allowed = data.get("allowed_paths")
            info["allowed_paths"] = [item for item in allowed if isinstance(item, str)] if isinstance(allowed, list) else []
            step = data.get("step_id")
            if isinstance(step, str) and step.strip():
                info["step_id"] = step.strip()
            elif isinstance(step, int) and not isinstance(step, bool):
                info["step_id"] = str(step)
            started = data.get("started_at")
            info["started_at"] = started if isinstance(started, str) else ""
            info["valid"] = True
        except (OSError, ValueError, RecursionError):
            pass
        markers.append(info)
    return markers


def _has_report(marker: Dict[str, Any]) -> bool:
    prefix = _ci("report.%s.r" % marker["step_id"])
    try:
        names = os.listdir(marker["dir"])
    except OSError:
        return False
    return any(_ci(name).startswith(prefix) and name.lower().endswith(".json") for name in names)


def _marker_key(marker: Dict[str, Any]) -> str:
    return "%s/%s@%s" % (marker["task"], marker["step_id"], marker["started_at"])


def _state_path(root: str) -> str:
    return os.path.join(root, STATE_DIR, STATE_FILE)


def _load_counters(root: str) -> Dict[str, int]:
    try:
        with open(_state_path(root), "rb") as handle:
            data = json.loads(handle.read().decode("utf-8-sig"))
        raw = data.get("stop_blocks") if isinstance(data, dict) else None
        if isinstance(raw, dict):
            return {str(key): value for key, value in raw.items() if isinstance(value, int) and not isinstance(value, bool)}
    except (OSError, ValueError, RecursionError):
        pass
    return {}


def _save_counters(root: str, counters: Dict[str, int]) -> bool:
    try:
        os.makedirs(os.path.join(root, STATE_DIR), exist_ok=True)
        with open(_state_path(root), "w", encoding="utf-8") as handle:
            handle.write(json.dumps({"schema": 1, "stop_blocks": counters}, indent=2, sort_keys=True) + "\n")
        return True
    except OSError:
        return False


# --------------------------------------------------------------------------- rule evaluation

def _scope_text(markers: List[Dict[str, Any]]) -> str:
    parts = []
    for marker in markers:
        paths = ", ".join(marker["allowed_paths"][:6]) or "(none declared)"
        if len(marker["allowed_paths"]) > 6:
            paths += ", ..."
        parts.append("step %s of task %s: %s" % (marker["step_id"] or "?", marker["task"], paths))
    return "; ".join(parts)


def _authoring_problem(kind: str, rel: str, exists: bool) -> Optional[str]:
    parts = rel.split("/")
    if _ci(parts[0]) != _ci(WORKFLOW_DIR):
        where = "the workflow state directory %s/ is managed by the wf CLI" % STATE_DIR if _ci(parts[0]) == _ci(STATE_DIR) \
            else "it is outside %s/" % WORKFLOW_DIR
        return "'%s' cannot be changed by an authoring role: %s. Only NEW files under %s/<task-slug>/ may be created." % (
            rel or ".", where, WORKFLOW_DIR)
    if len(parts) < 3:
        return "'%s' is not inside a task directory: create files under %s/<task-slug>/ only." % (rel, WORKFLOW_DIR)
    base = _ci(parts[-1])
    if base == _ci(MARKER_NAME):
        return "'%s' is the active-step marker, managed by `wf step start/finish`; authoring roles never write it." % rel
    if kind == "write":
        if base == _ci(HANDOFF_NAME) or not exists:
            return None
        return "'%s' already exists and workflow artifacts are immutable: create a new file (e.g. the next revision) instead." % rel
    return "'%s': deleting or moving files is not allowed for an authoring role." % rel


def _executor_problem(
    kind: str, rel: str, exists: bool, markers: List[Dict[str, Any]], invalid: List[Dict[str, Any]], scope: List[str],
) -> Optional[str]:
    parts = rel.split("/")
    first = _ci(parts[0])
    if first == _ci(STATE_DIR):
        return "'%s' belongs to the wf CLI (%s/ state): never edit it directly." % (rel, STATE_DIR)
    if first == _ci(WORKFLOW_DIR):
        if len(parts) < 3:
            return "'%s' is not inside a task directory: create files under %s/<task_id>/ only." % (rel, WORKFLOW_DIR)
        base = _ci(parts[-1])
        if kind == "write":
            if base == _ci(HANDOFF_NAME) or (base == _ci(MARKER_NAME) and len(parts) == 3 and markers) or not exists:
                return None
            return "'%s' already exists and workflow artifacts are immutable: write a new file (e.g. the next revision) instead." % rel
        return "'%s' is an existing workflow artifact: deleting or moving it is not allowed." % rel
    if not markers:
        note = ""
        if invalid:
            note = " (ignored unreadable marker: %s)" % ", ".join(item["path"] for item in invalid)
        return ("no active step marker%s: run `wf step start <plan> <step>` first. Until then only NEW files under "
                "%s/<task_id>/ may be created, '%s' cannot be changed." % (note, WORKFLOW_DIR, rel))
    if _in_scope(rel, scope):
        return None
    return "'%s' is outside the allowed_paths of the active step(s) [%s]. Stop and report a scope blocker instead of editing it." % (
        rel, _scope_text(markers))


def _evaluate_tool(payload: Dict[str, Any], role: str, root: str) -> Dict[str, str]:
    name = tool_name_of(payload)
    if not name:
        return _allow()
    args = tool_args_of(payload)
    if _is_shell_tool(name):
        for text in _command_texts(args):
            operation = human_only_operation(text)
            if operation:
                return _deny(
                    "R1",
                    "`%s` is a human-only operation. Do not run, retry or work around it: ask the user to run it in "
                    "their own terminal (outside this agent session) and continue after they confirm." % operation,
                )
        return _allow()
    if role not in ("authoring", "executor"):
        return _allow()
    targets = mutation_targets(name, args)
    if not targets:
        return _allow()
    rule = "R2" if role == "authoring" else "R3"
    root_real = os.path.realpath(root)
    markers: List[Dict[str, Any]] = []
    invalid: List[Dict[str, Any]] = []
    scope: List[str] = []
    if role == "executor":
        for item in load_markers(root_real):
            (markers if item["valid"] else invalid).append(item)
        for item in markers:
            scope.extend(entry for entry in (_norm_scope(path, root_real) for path in item["allowed_paths"]) if entry)
    for kind, raw in targets:
        rel = _to_rel(raw, root_real)
        if rel is None:
            return _deny(rule, "'%s' points outside the repository (%s): restricted roles may not touch it." % (raw, root_real))
        if rel == "":
            return _deny(rule, "the repository root itself cannot be modified.")
        exists = os.path.lexists(os.path.join(root_real, *rel.split("/")))
        if role == "authoring":
            problem = _authoring_problem(kind, rel, exists)
        else:
            problem = _executor_problem(kind, rel, exists, markers, invalid, scope)
        if problem:
            return _deny(rule, problem)
    return _allow()


def _evaluate_stop(role: str, root: str, commit: bool) -> Dict[str, str]:
    if role != "executor":
        return _allow()
    root_real = os.path.realpath(root)
    markers = [item for item in load_markers(root_real) if item["valid"] and item["step_id"]]
    counters = _load_counters(root_real)
    pending = [item for item in markers if not _has_report(item)]
    eligible = [item for item in pending if counters.get(_marker_key(item), 0) < MAX_STOP_BLOCKS]
    if not eligible:
        return _allow()
    lead = eligible[0]
    reason = "step %s is still active: produce its report and run `wf step finish` (task %s)." % (lead["step_id"], lead["task"])
    if len(eligible) > 1:
        reason += " Also still active: %s." % ", ".join("step %s (task %s)" % (item["step_id"], item["task"]) for item in eligible[1:])
    if commit:
        live = {_marker_key(item) for item in markers}
        updated = {key: value for key, value in counters.items() if key in live}
        for item in eligible:
            updated[_marker_key(item)] = updated.get(_marker_key(item), 0) + 1
        if not _save_counters(root_real, updated):
            return _allow("could not persist the stop counter in %s/%s: not blocking" % (STATE_DIR, STATE_FILE), "R4")
    return _block("R4", reason)


def evaluate(payload: Dict[str, Any], event: str, role: str, root: Any, mode: str = "enforce") -> Dict[str, str]:
    """Pure decision ``{"decision": "allow"|"deny"|"block", "reason": str, "rule": str}`` for one hook payload.

    ``rule`` is empty for a plain allow. In ``warn`` mode a violation is reported as an allow that keeps the rule
    id (and a reason starting with ``WARN``); ``off`` always allows. The only side effect is the R4 stop counter.
    """
    mode = _norm_mode(mode)
    kind = _event_kind(event)
    if mode == "off" or kind is None or not isinstance(payload, dict):
        return _allow()
    role = _norm_role(role)
    root_text = os.fspath(root)
    if kind == "tool":
        verdict = _evaluate_tool(payload, role, root_text)
    else:
        verdict = _evaluate_stop(role, root_text, commit=(mode == "enforce"))
    if mode == "warn" and verdict["decision"] != "allow":
        return {
            "decision": "allow",
            "reason": "WARN (WF_GUARD_MODE=warn, not enforced; would %s): %s" % (verdict["decision"], verdict["reason"]),
            "rule": verdict["rule"],
        }
    return verdict


def render_output(verdict: Dict[str, str], event: str, payload: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    """Hook stdout object for ``verdict``: ``{}`` unless it is a deny (preToolUse) or a block (agentStop)."""
    decision = verdict.get("decision")
    kind = _event_kind(event)
    reason = verdict.get("reason", "")
    compat = _is_vscode_style(event, payload)
    if kind == "tool" and decision == "deny":
        output: Dict[str, Any] = {"permissionDecision": "deny", "permissionDecisionReason": reason}
        if compat:
            output["hookSpecificOutput"] = {
                "hookEventName": "PreToolUse", "permissionDecision": "deny", "permissionDecisionReason": reason,
            }
        return output
    if kind == "stop" and decision == "block":
        output = {"decision": "block", "reason": reason}
        if compat and str(event).strip().lower() != "subagentstop":
            output["hookSpecificOutput"] = {"hookEventName": "Stop", "decision": "block", "reason": reason}
        return output
    return {}


# --------------------------------------------------------------------------- log, I/O, CLI

def _log(root: Optional[str], message: str) -> None:
    """Best-effort one-line log in ``.agent-workflow/hook.log``; rotates by truncation above ~100 KB."""
    try:
        if not root:
            return
        directory = os.path.join(root, STATE_DIR)
        os.makedirs(directory, exist_ok=True)
        path = os.path.join(directory, LOG_FILE)
        line = "%s %s\n" % (time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), " ".join(message.split())[:600])
        try:
            size = os.path.getsize(path)
        except OSError:
            size = 0
        if size + len(line) > MAX_LOG_BYTES:
            with open(path, "rb") as handle:
                data = handle.read()
            keep = data[-(MAX_LOG_BYTES // 2):]
            newline = keep.find(b"\n")
            keep = keep[newline + 1:] if newline != -1 else b""
            with open(path, "wb") as handle:
                handle.write(keep)
        with open(path, "a", encoding="utf-8", errors="replace") as handle:
            handle.write(line)
    except Exception:  # noqa: BLE001 - logging must never break the hook
        pass


def parse_payload(raw: bytes) -> Dict[str, Any]:
    """The JSON object in ``raw`` (UTF-8, UTF-8 BOM or UTF-16); ``{}`` for anything else."""
    if not raw or len(raw) > MAX_STDIN_BYTES:
        return {}
    text = raw.decode("utf-16", "replace") if raw[:2] in (b"\xff\xfe", b"\xfe\xff") else raw.decode("utf-8-sig", "replace")
    try:
        data = json.loads(text)
    except (ValueError, RecursionError):
        return {}
    return data if isinstance(data, dict) else {}


def _read_payload() -> Dict[str, Any]:
    stream = sys.stdin
    try:
        if stream is None or stream.isatty():
            return {}
        buffer = getattr(stream, "buffer", None)
        raw = buffer.read(MAX_STDIN_BYTES + 1) if buffer is not None else stream.read(MAX_STDIN_BYTES + 1).encode("utf-8", "replace")
    except Exception:  # noqa: BLE001
        return {}
    return parse_payload(raw)


def _parse_cli(argv: List[str]) -> Dict[str, Optional[str]]:
    options: Dict[str, Optional[str]] = {"event": None, "role": None, "root": None}
    index = 0
    while index < len(argv):
        name, equals, value = argv[index].partition("=")
        if name in ("--event", "--role", "--root"):
            if equals:
                options[name[2:]] = value
            elif index + 1 < len(argv):
                index += 1
                options[name[2:]] = argv[index]
        index += 1
    return options


def _emit(output: Dict[str, Any]) -> None:
    try:
        text = json.dumps(output, ensure_ascii=True, separators=(",", ":"))
    except Exception:  # noqa: BLE001
        text = "{}"
    try:
        sys.stdout.write(text + "\n")
        sys.stdout.flush()
    except Exception:  # noqa: BLE001
        pass


def main(argv: Optional[List[str]] = None) -> int:
    argv = list(sys.argv[1:] if argv is None else argv)
    if "-h" in argv or "--help" in argv:
        sys.stdout.write(_USAGE)
        return 0
    output: Dict[str, Any] = {}
    log_root: Optional[str] = None
    try:
        options = _parse_cli(argv)
        event = options["event"] or ""
        role = _norm_role(options["role"])
        mode = _norm_mode(os.environ.get("WF_GUARD_MODE"))
        payload = _read_payload()
        if mode != "off" and _event_kind(event):
            root = resolve_root(options["root"], payload)
            log_root = root
            verdict = evaluate(payload, event, role, root, mode)
            if verdict["rule"]:
                _log(root, "event=%s role=%s mode=%s rule=%s decision=%s tool=%s :: %s" % (
                    event, role, mode, verdict["rule"], verdict["decision"], tool_name_of(payload) or "-", verdict["reason"]))
            output = render_output(verdict, event, payload)
    except BaseException as error:  # noqa: BLE001 - fail open: never break the agent because of the guard
        output = {}
        try:
            _log(log_root or os.getcwd(), "internal error (allowed): %s: %s" % (type(error).__name__, error))
        except BaseException:  # noqa: BLE001
            pass
    _emit(output)
    return 0


if __name__ == "__main__":
    sys.exit(main())
