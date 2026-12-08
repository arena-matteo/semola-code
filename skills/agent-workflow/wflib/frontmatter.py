"""Minimal front-matter helpers for ``*.agent.md`` files (the YAML subset this project uses).

All functions work on LF-normalised text; use ``detect_newline`` / ``restore_newlines`` to keep the
original line-ending style of a file. Only top-level keys are interpreted.
"""
from __future__ import annotations

import re
from typing import Dict, List, Optional, Tuple

_KEY_RE = re.compile(r"^([A-Za-z_][\w-]*):(.*)$")
_BLOCK_SCALARS = (">", ">-", ">+", "|", "|-", "|+")


def detect_newline(text: str) -> str:
    return "\r\n" if "\r\n" in text else "\n"


def restore_newlines(text: str, newline: str) -> str:
    text = text.replace("\r\n", "\n")
    return text if newline == "\n" else text.replace("\n", newline)


def split(text: str) -> Tuple[Optional[str], str]:
    """Return ``(front, body)``: ``front`` excludes the ``---`` fences (None when absent)."""
    norm = text.replace("\r\n", "\n")
    if norm.startswith("\ufeff"):
        norm = norm[1:]
    if not norm.startswith("---\n"):
        return None, norm
    end = norm.find("\n---", 3)
    while end != -1:
        after = norm[end + 4:end + 5]
        if after in ("", "\n"):
            break
        end = norm.find("\n---", end + 1)
    if end == -1:
        return None, norm
    front = norm[4:end]
    body = norm[end + 5:] if norm[end + 4:end + 5] == "\n" else ""
    return front, body


def join(front: str, body: str) -> str:
    return "---\n" + front.rstrip("\n") + "\n---\n" + body


def blocks(front: str) -> List[Tuple[str, List[str]]]:
    """Top-level ``(key, lines)`` blocks in order; ``lines[0]`` is the ``key:`` line."""
    result: List[Tuple[str, List[str]]] = []
    for line in front.split("\n"):
        match = _KEY_RE.match(line)
        if match and not line.startswith((" ", "\t")):
            result.append((match.group(1), [line]))
        elif result:
            result[-1][1].append(line)
    return result


def get_block(front: str, key: str) -> Optional[List[str]]:
    for name, lines in blocks(front):
        if name == key:
            return list(lines)
    return None


def _unquote(value: str) -> str:
    value = value.strip()
    if len(value) >= 2 and value[0] == value[-1] and value[0] in ("'", '"'):
        return value[1:-1]
    return value


def _scalar_from_block(lines: List[str]) -> str:
    head = _KEY_RE.match(lines[0]).group(2).strip()  # type: ignore[union-attr]
    if head in _BLOCK_SCALARS:
        folded = head.startswith(">")
        parts = [line.strip() for line in lines[1:]]
        while parts and not parts[-1]:
            parts.pop()
        if folded:
            out: List[str] = []
            for part in parts:
                if part:
                    out.append(part)
                elif out and out[-1] != "\n":
                    out.append("\n")
            text = ""
            for piece in out:
                text += piece if piece == "\n" else ((" " if text and not text.endswith("\n") else "") + piece)
            return text
        return "\n".join(parts)
    return _unquote(head)


def get_value(front: str, key: str) -> Optional[str]:
    lines = get_block(front, key)
    return None if lines is None else _scalar_from_block(lines)


def get_list(front: str, key: str) -> List[str]:
    """Items of ``key`` written as ``- item`` lines or as an inline ``[a, b]`` list."""
    lines = get_block(front, key)
    if lines is None:
        return []
    head = _KEY_RE.match(lines[0]).group(2).strip()  # type: ignore[union-attr]
    if head.startswith("[") and head.endswith("]"):
        inner = head[1:-1].strip()
        return [_unquote(item) for item in inner.split(",") if item.strip()] if inner else []
    items = []
    for line in lines[1:]:
        stripped = line.strip()
        if stripped.startswith("- "):
            items.append(_unquote(stripped[2:]))
    return items


def get_handoffs(text: str) -> List[Dict[str, str]]:
    """The ``handoffs`` entries as dicts with ``label``, ``agent``, ``prompt`` and ``send`` strings."""
    front, _ = split(text)
    if front is None:
        return []
    lines = get_block(front, "handoffs")
    if not lines:
        return []
    items: List[List[str]] = []
    for line in lines[1:]:
        if re.match(r"^\s*-\s+\w", line):
            items.append([line])
        elif items:
            items[-1].append(line)
    result: List[Dict[str, str]] = []
    for item in items:
        entry: Dict[str, str] = {}
        sub = [re.sub(r"^(\s*)-\s+", r"\1  ", item[0], count=1)] + item[1:]
        indent = len(sub[0]) - len(sub[0].lstrip())
        pseudo = "\n".join(line[indent:] if line.startswith(" " * indent) else line.lstrip() for line in sub)
        for name, block in blocks(pseudo):
            entry[name] = _scalar_from_block(block)
        result.append(entry)
    return result


def set_block(front: str, key: str, new_lines: Optional[List[str]]) -> str:
    """Replace the ``key`` block with ``new_lines`` (incl. the ``key:`` line), remove it (``None``) or append it."""
    out: List[str] = []
    done = False
    for name, lines in blocks(front):
        if name == key:
            done = True
            if new_lines is not None:
                out.extend(new_lines)
        else:
            out.extend(lines)
    if not done and new_lines is not None:
        while out and not out[-1].strip():
            out.pop()
        out.extend(new_lines)
    return "\n".join(out)
