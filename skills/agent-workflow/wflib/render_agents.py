"""Render the shipped ``*.agent.md`` files for a harness profile (``local`` | ``copilot``).

``render_agent(text, harness, options)`` is a pure text transformation driven by ``harness/profiles.json``:

* ``local``   identity (byte-identical output) unless model options are given: then only the ``model``,
  ``model-policy`` and ``reasoning-effort`` blocks are added/replaced. ``with_hooks`` is ignored (the Local harness
  has no agent-scoped hooks here; the repo-level hooks file is written by ``wf hooks install`` / the installer).
* ``copilot`` ``tools`` replaced by the profile aliases (read/search/edit/execute), ``handoffs`` and
  ``argument-hint`` removed (the Copilot harness does not support them), everything else kept; optional model
  blocks and, with ``with_hooks``, an agent-scoped ``hooks:`` block that runs ``hooks/workflow_guard.py``.

Only the front matter is touched: the body stays byte-identical and the newline style of the input (CRLF/LF),
a leading BOM and the absence of a final newline are preserved. The output is deterministic and idempotent.

Front matter fields relied on (https://code.visualstudio.com/docs/agents/reference/custom-agent-file-reference):
``tools`` (Copilot aliases ``execute read edit search agent web todo``, ``*`` = all), ``model`` (string or list),
``model-policy`` (``preferred`` | ``required``), ``reasoning-effort``, ``hooks``; ``handoffs``/``argument-hint``
are not supported by the Copilot harness. Agent-scoped hooks follow
https://docs.github.com/en/copilot/reference/hooks-reference#agent-scoped-hooks: an event map whose entries are
``type: command`` with ``command`` (fallback) and a ``windows`` override, paths resolved from the repository root.
"""
from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple

from wflib import frontmatter as fm

PROFILES_PATH = Path(__file__).resolve().parent.parent / "harness" / "profiles.json"
GUARD_RELATIVE = "agent-workflow/hooks/workflow_guard.py"  # below the skills directory
GUARD_MARKER = "workflow_guard.py"
MODEL_POLICIES = ("preferred", "required")
GUARD_ROLES = ("authoring", "executor")

_EFFORT_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]*$")
_YAML_KEYWORD_RE = re.compile(r"^(?:true|false|yes|no|on|off|null|~|[-+]?[0-9][0-9_.,:eE+-]*)$", re.IGNORECASE)
_PLAIN_SCALAR_RE = re.compile(r"^[A-Za-z0-9_][A-Za-z0-9_./() +-]*$")


# --------------------------------------------------------------------------- profiles

def load_profiles(path: Optional[Path] = None) -> Dict[str, Any]:
    """Read ``harness/profiles.json`` (or ``path``). ``ValueError`` when it is missing or malformed."""
    target = Path(path) if path is not None else PROFILES_PATH
    try:
        data = json.loads(target.read_text(encoding="utf-8-sig"))
    except OSError as error:
        raise ValueError("cannot read harness profiles %s: %s" % (target, error))
    except ValueError as error:
        raise ValueError("harness profiles %s are not valid JSON: %s" % (target, error))
    if not isinstance(data, dict) or not isinstance(data.get("harnesses"), dict):
        raise ValueError("harness profiles %s have no 'harnesses' object" % (target,))
    return data


def harness_names(profiles: Optional[Dict[str, Any]] = None) -> List[str]:
    data = profiles if profiles is not None else load_profiles()
    return sorted(data["harnesses"])


def _harness_profile(data: Dict[str, Any], harness: Any) -> Dict[str, Any]:
    harnesses = data.get("harnesses") or {}
    if not isinstance(harness, str) or harness not in harnesses or not isinstance(harnesses[harness], dict):
        raise ValueError("unknown harness %r (known: %s)" % (harness, ", ".join(sorted(harnesses)) or "none"))
    return harnesses[harness]


def _agent_profile(profile: Dict[str, Any], name: Optional[str], harness: str) -> Optional[Dict[str, Any]]:
    agents = profile.get("agents") or {}
    if name:
        for key, value in agents.items():
            if key.casefold() == name.casefold():
                return value
    if profile.get("requires_agent_profile"):
        if not name:
            raise ValueError("the agent file has no 'name' in its front matter: the %r harness needs it to pick a profile" % harness)
        raise ValueError("unknown agent %r: no profile for harness %r (known agents: %s)" % (name, harness, ", ".join(agents)))
    return None


# --------------------------------------------------------------------------- options

def clean_skills_dir(value: Any) -> str:
    """Skills directory as a ``/`` path without ``./`` prefix and trailing slash (``skills`` when empty)."""
    given = str(value if value is not None else "").strip().replace("\\", "/")
    if any(ord(char) < 32 for char in given):
        raise ValueError("skills_dir contains control characters")
    text = given
    while text.startswith("./"):
        text = text[2:]
    text = text.rstrip("/")
    if text == "." or (given and not text):
        raise ValueError("skills_dir must name a directory such as 'skills' or '.github/skills', not '.'")
    return text or "skills"


def _model_list(value: Any) -> List[str]:
    items = [value] if isinstance(value, str) else list(value) if isinstance(value, (list, tuple)) else None
    if items is None:
        raise ValueError("a model entry must be a string or a list of strings, got %r" % (value,))
    models = []
    for item in items:
        if not isinstance(item, str) or not item.strip() or any(ord(char) < 32 for char in item):
            raise ValueError("invalid model id %r" % (item,))
        models.append(item.strip())
    if not models:
        raise ValueError("a model entry needs at least one model id")
    return models


def _effort(value: Any) -> str:
    text = str(value).strip() if isinstance(value, (str, int)) and not isinstance(value, bool) else ""
    if not _EFFORT_RE.match(text):
        raise ValueError("invalid reasoning effort %r (use a plain word such as low, medium, high)" % (value,))
    return text


def _by_agent(mapping: Any, label: str, convert: Callable[[Any], Any]) -> Dict[str, Any]:
    if mapping is None:
        return {}
    if not isinstance(mapping, dict):
        raise ValueError("option %s must map agent names to values" % label)
    result: Dict[str, Any] = {}
    for key, value in mapping.items():
        agent = str(key).strip().casefold()
        if not agent:
            raise ValueError("option %s has an empty agent name" % label)
        if agent in result:
            raise ValueError("option %s lists agent %r twice" % (label, key))
        result[agent] = convert(value)
    return result


def normalize_options(options: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    """Validated copy of the render options (unknown keys are ignored). Agent names match case-insensitively, ``*`` = all."""
    raw = dict(options or {})
    policy = raw.get("model_policy")
    if policy is not None and policy not in MODEL_POLICIES:
        raise ValueError("model_policy must be one of %s, got %r" % (", ".join(MODEL_POLICIES), policy))
    return {
        "skills_dir": clean_skills_dir(raw.get("skills_dir") or "skills"),
        "with_hooks": bool(raw.get("with_hooks")),
        "models": _by_agent(raw.get("models"), "models", _model_list),
        "model_policy": policy,
        "reasoning_effort": _by_agent(raw.get("reasoning_effort"), "reasoning_effort", _effort),
    }


def _lookup(mapping: Dict[str, Any], name: Optional[str]) -> Any:
    if name and name.strip().casefold() in mapping:
        return mapping[name.strip().casefold()]
    return mapping.get("*")


# --------------------------------------------------------------------------- YAML snippets

def _yaml_text(value: str) -> str:
    """``value`` as a plain YAML scalar, single-quoted only when a plain scalar would be misread."""
    plain = (
        value == value.strip() and value != ""
        and value[0] not in "-?:,[]{}#&*!|>'\"%@`"
        and ": " not in value and " #" not in value and not value.endswith(":")
    )
    return value if plain else "'" + value.replace("'", "''") + "'"


def _yaml_scalar(value: str) -> str:
    """Model ids and efforts: plain when unambiguous, else quoted (also for YAML keywords and numbers)."""
    if _PLAIN_SCALAR_RE.match(value) and value == value.strip() and not _YAML_KEYWORD_RE.match(value):
        return value
    return "'" + value.replace("'", "''") + "'"


def _model_lines(models: List[str]) -> List[str]:
    if len(models) == 1:
        return ["model: " + _yaml_scalar(models[0])]
    return ["model:"] + ["  - " + _yaml_scalar(item) for item in models]


def guard_script_path(skills_dir: str) -> str:
    """Path of the guard script below the skills directory (``/`` separators, repo-relative)."""
    return "%s/%s" % (clean_skills_dir(skills_dir), GUARD_RELATIVE)


def guard_command(skills_dir: str, event: str, role: str, windows: bool = False) -> str:
    """Command line of an agent-scoped guard hook (``python3`` on Unix, ``python`` on Windows)."""
    script = guard_script_path(skills_dir)
    if re.search(r"\s", script):
        script = '"%s"' % script
    return "%s %s --event %s --role %s" % ("python" if windows else "python3", script, event, role)


def hooks_block(skills_dir: str, events: List[str], role: str) -> List[str]:
    """Front matter lines of the agent-scoped ``hooks:`` block (``command`` fallback + ``windows`` override)."""
    lines = ["hooks:"]
    for event in events:
        lines.append("  %s:" % event)
        lines.append("    - type: command")
        lines.append("      command: %s" % _yaml_text(guard_command(skills_dir, event, role, windows=False)))
        lines.append("      windows: %s" % _yaml_text(guard_command(skills_dir, event, role, windows=True)))
    return lines


# --------------------------------------------------------------------------- front matter editing

def _set_block(front: str, key: str, new_lines: Optional[List[str]]) -> str:
    """``frontmatter.set_block`` that keeps comment lines placed before the first key."""
    parsed = fm.blocks(front)
    lines = front.split("\n")
    if not parsed:
        if new_lines is None:
            return front
        return "\n".join([line for line in lines if line.strip()] + new_lines)
    prefix = lines[:lines.index(parsed[0][1][0])]
    updated = fm.set_block(front, key, new_lines)
    return "\n".join(prefix + [updated]) if prefix else updated


def agent_name(text: str) -> Optional[str]:
    """The ``name`` of an agent file (``None`` when there is no front matter or no name)."""
    front, _ = fm.split(text)
    if front is None:
        return None
    value = fm.get_value(front, "name")
    return value.strip() if value and value.strip() else None


def _check_profile_agent(profile: Dict[str, Any], agent: Dict[str, Any], harness: str) -> None:
    tools = agent.get("tools")
    if tools is not None:
        aliases = profile.get("tool_aliases")
        if not isinstance(tools, list) or not all(isinstance(item, str) and item for item in tools):
            raise ValueError("profile %r: 'tools' must be null or a list of names" % harness)
        if isinstance(aliases, list):
            unknown = [item for item in tools if item not in aliases]
            if unknown:
                raise ValueError("profile %r: unknown tool alias(es) %s (allowed: %s)" % (harness, ", ".join(unknown), ", ".join(aliases)))
    if agent.get("guard_role", "none") not in GUARD_ROLES + ("none",):
        raise ValueError("profile %r: guard_role must be authoring, executor or none" % harness)


def _check_front(front: str) -> None:
    parsed, _ = fm.split(fm.join(front, ""))
    if parsed is None:
        raise ValueError("the rendered front matter cannot be parsed")
    blocks = fm.blocks(parsed)
    keys = [key for key, _ in blocks]
    duplicated = sorted({key for key in keys if keys.count(key) > 1})
    if duplicated:
        raise ValueError("duplicate front matter key(s): %s" % ", ".join(duplicated))
    for key, lines in blocks:
        if not lines[0].startswith(key + ":"):
            raise ValueError("malformed front matter block %r" % key)


# --------------------------------------------------------------------------- the renderer

def validate_options(harness: str, options: Optional[Dict[str, Any]] = None, profiles: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    """Normalised options for ``harness`` (``ValueError`` for an unknown harness or invalid options)."""
    opts = normalize_options(options)
    _harness_profile(profiles if profiles is not None else load_profiles(), harness)
    return opts


def supports_hooks(harness: str, profiles: Optional[Dict[str, Any]] = None) -> bool:
    """True when the harness profile can carry agent-scoped hooks (``copilot``)."""
    return bool(_harness_profile(profiles if profiles is not None else load_profiles(), harness).get("hooks_supported"))


def render_agent(
    text: str, harness: str, options: Optional[Dict[str, Any]] = None, profiles: Optional[Dict[str, Any]] = None,
) -> str:
    """Render one agent file for ``harness`` (see the module docstring).

    ``options``: ``skills_dir`` (default ``"skills"``), ``with_hooks`` (bool: agent-scoped hooks; ignored by harnesses
    without hook support such as ``local``, whose hooks are the repo-level file of ``wf hooks install``), ``models``
    (agent name -> list of model ids or one id), ``model_policy`` (``preferred`` | ``required``), ``reasoning_effort``
    (agent name -> effort). ``ValueError`` for an unknown harness, an unknown agent (when the harness needs a
    profile), invalid options or a foreign ``hooks:`` block that would have to be replaced.
    """
    data = profiles if profiles is not None else load_profiles()
    opts = validate_options(harness, options, data)
    profile = _harness_profile(data, harness)
    front, body = fm.split(text)
    wants_models = bool(opts["models"] or opts["model_policy"] or opts["reasoning_effort"])
    if front is None:
        if profile.get("requires_agent_profile") or wants_models:
            raise ValueError("the agent file has no YAML front matter (--- fences)")
        return text
    name = (fm.get_value(front, "name") or "").strip() or None
    agent = _agent_profile(profile, name, harness)
    updated = front
    if agent is not None:
        _check_profile_agent(profile, agent, harness)
        if agent.get("tools") is not None:
            updated = _set_block(updated, "tools", ["tools:"] + ["  - %s" % item for item in agent["tools"]])
        for key in agent.get("drop") or []:
            if fm.get_block(updated, key) is not None:
                updated = _set_block(updated, key, None)
    models = _lookup(opts["models"], name)
    if models:
        updated = _set_block(updated, "model", _model_lines(models))
    if opts["model_policy"] and fm.get_block(updated, "model") is not None:
        updated = _set_block(updated, "model-policy", ["model-policy: %s" % opts["model_policy"]])
    effort = _lookup(opts["reasoning_effort"], name)
    if effort:
        updated = _set_block(updated, "reasoning-effort", ["reasoning-effort: %s" % _yaml_scalar(effort)])
    if opts["with_hooks"] and profile.get("hooks_supported") and agent is not None:
        role = agent.get("guard_role", "none")
        events = list(agent.get("hooks") or [])
        allowed = data.get("hook_events") or []
        unknown = [event for event in events if allowed and event not in allowed]
        if unknown:
            raise ValueError("profile %r: unknown hook event(s) %s (allowed: %s)" % (harness, ", ".join(unknown), ", ".join(allowed)))
        if role != "none" and events:
            existing = fm.get_block(updated, "hooks")
            if existing is not None and GUARD_MARKER not in "\n".join(existing):
                raise ValueError("agent %r already defines its own `hooks:` block; refusing to overwrite it" % (name,))
            updated = _set_block(updated, "hooks", hooks_block(opts["skills_dir"], events, role))
    if updated == front:
        return text
    _check_front(updated)
    joined = fm.join(updated, body)
    checked_front, checked_body = fm.split(joined)
    if checked_front is None or checked_body != body:
        raise ValueError("internal error: the agent body changed while rendering")
    result = ("\ufeff" if text.startswith("\ufeff") else "") + fm.restore_newlines(joined, fm.detect_newline(text))
    if not body and not text.endswith(("\n", "\r")):
        result = result.rstrip("\r\n")
    return result


def render_summary(text: str, rendered: str) -> Tuple[bool, List[str]]:
    """``(changed, changed_front_matter_keys)`` between an agent file and its rendering."""
    if text == rendered:
        return False, []
    old_front, _ = fm.split(text)
    new_front, _ = fm.split(rendered)
    old = {key: "\n".join(lines) for key, lines in fm.blocks(old_front or "")}
    new = {key: "\n".join(lines) for key, lines in fm.blocks(new_front or "")}
    keys = [key for key in list(old) + [item for item in new if item not in old] if old.get(key) != new.get(key)]
    return True, keys
