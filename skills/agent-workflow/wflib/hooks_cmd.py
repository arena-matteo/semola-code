"""``wf hooks install|status`` and ``wf render-agents``: opt-in Copilot hooks and per-harness agent rendering.

* ``hooks_config_text(skills_dir)`` is the repo-level hook configuration (``.github/hooks/agent-workflow.json``,
  Copilot hooks format ``{"version": 1, "hooks": {"preToolUse": [...]}}``) that runs the guard with ``--role any``
  (human-only ``wf`` operations are denied for agents). The commands are wrapped so that a missing or broken Python
  interpreter prints ``{}`` and exits 0: command ``preToolUse`` hooks are fail-closed on a non-zero exit, which
  would otherwise block every tool call of the repository (https://docs.github.com/en/copilot/reference/hooks-reference).
* ``wf hooks install`` is a HUMAN operation (dry-run by default, ``--apply`` writes, never overwrites a different file).
* ``wf render-agents`` renders the agent files for a harness profile (see ``wflib/render_agents.py``).
"""
from __future__ import annotations

import argparse
import difflib
import json
import os
import re
import shutil
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from wflib import frontmatter as fm
from wflib import render_agents
from wflib.common import (
    EXIT_FAIL, EXIT_OK, STATE_DIR, WORKFLOW_DIR, WfError, find_project_root, resolve_within, write_bytes_atomic,
)

HOOKS_FILE = ".github/hooks/agent-workflow.json"
GUARD_TAIL = "--event preToolUse --role any"
_SKILL_DIR = Path(__file__).resolve().parent.parent


# --------------------------------------------------------------------------- repo-level hooks configuration

def hooks_config(skills_dir: str = "skills") -> Dict[str, Any]:
    """The repo-level hooks configuration (``preToolUse`` -> guard with ``--role any``) as a dict."""
    script = render_agents.guard_script_path(skills_dir)
    if re.search(r"\s", script):
        script = '"%s"' % script
    unix = "python3 %s %s || python %s %s || echo '{}'" % (script, GUARD_TAIL, script, GUARD_TAIL)
    windows = "python %s %s; if ($LASTEXITCODE -ne 0) { '{}' }; exit 0" % (script, GUARD_TAIL)
    return {
        "version": 1,
        "hooks": {
            "preToolUse": [
                {"type": "command", "bash": unix, "powershell": windows, "cwd": ".", "timeoutSec": 10},
            ]
        },
    }


def hooks_config_text(skills_dir: str = "skills") -> str:
    """JSON text of ``hooks_config`` with the guard path built from the layout's skills directory."""
    return json.dumps(hooks_config(skills_dir), indent=2, ensure_ascii=False) + "\n"


def _lf(text: str) -> str:
    return text.replace("\r\n", "\n").replace("\r", "\n")


def detect_skills_dir(target: Path) -> str:
    """Skills directory of the project at ``target``: install.json layout, else the first layout that has the skill."""
    state = target / STATE_DIR / "install.json"
    if state.is_file():
        try:
            layout = json.loads(state.read_text(encoding="utf-8-sig")).get("layout") or {}
            value = layout.get("skills")
            if isinstance(value, str) and value.strip():
                return render_agents.clean_skills_dir(value)
        except (OSError, ValueError, AttributeError):
            pass
    candidates = (".github/skills", "skills", ".claude/skills")
    for candidate in candidates:
        if (target / candidate / render_agents.GUARD_RELATIVE).is_file():
            return candidate
    for candidate in candidates:
        if (target / candidate / "agent-workflow").is_dir():
            return candidate
    return "skills"


def _skills_dir_arg(value: str) -> str:
    try:
        cleaned = render_agents.clean_skills_dir(value)
    except ValueError as error:
        raise WfError("--skills-dir: %s" % error)
    if cleaned.startswith("/") or re.match(r"^[A-Za-z]:", cleaned) or ".." in cleaned.split("/"):
        raise WfError("--skills-dir must be a relative path inside the project (got %r)" % value)
    return cleaned


def _target_dir(value: Optional[str]) -> Path:
    target = Path(value).resolve() if value else find_project_root()
    if not target.is_dir():
        raise WfError("target directory does not exist: %s" % target)
    return target


def _refuse_symlinks(target: Path, relative: str) -> None:
    current = target
    for part in relative.split("/"):
        current = current / part
        if current.is_symlink():
            raise WfError("refusing to write through a symlink: %s" % current)


# --------------------------------------------------------------------------- wf hooks install

def run_install(args: argparse.Namespace) -> int:
    target = _target_dir(args.target)
    skills_dir = _skills_dir_arg(args.skills_dir) if args.skills_dir else detect_skills_dir(target)
    text = hooks_config_text(skills_dir)
    _refuse_symlinks(target, HOOKS_FILE)
    try:
        destination = resolve_within(target, HOOKS_FILE)
    except ValueError as error:
        raise WfError(str(error))
    guard = target / render_agents.guard_script_path(skills_dir)
    print("hooks install: target=%s skills-dir=%s" % (target, skills_dir))
    if not guard.is_file():
        print("WARNING: guard script not found at %s (install the skill first; until then the hook only prints {})" % guard)
    if destination.exists():
        try:
            current = _lf(destination.read_bytes().decode("utf-8-sig"))
        except (OSError, UnicodeDecodeError) as error:
            raise WfError("cannot read the existing %s: %s" % (HOOKS_FILE, error))
        if current == text:
            print("= %s is already installed and up to date" % HOOKS_FILE)
            return EXIT_OK
        raise WfError(
            "refusing to overwrite a different existing %s: compare it with `wf hooks status`, then remove or "
            "merge it by hand and run this command again" % HOOKS_FILE
        )
    if not args.apply:
        print("would create %s:" % HOOKS_FILE)
        print(text.rstrip("\n"))
        print("dry run: nothing written. Installing hooks is a human operation: run `wf hooks install --apply` in your own terminal.")
        return EXIT_OK
    write_bytes_atomic(destination, text.encode("utf-8"))
    print("created %s" % HOOKS_FILE)
    print("Hooks are opt-in and preview features: start a new Copilot session in a trusted folder to load them (WF_GUARD_MODE=warn|off relaxes the guard).")
    return EXIT_OK


# --------------------------------------------------------------------------- wf hooks status

def _agent_dirs(target: Path) -> List[Path]:
    return [path for path in (target / ".github" / "agents", target / "agents") if path.is_dir()]


def _tail(path: Path, count: int) -> List[str]:
    try:
        lines = path.read_text(encoding="utf-8", errors="replace").splitlines()
    except OSError:
        return []
    return lines[-count:]


def run_status(args: argparse.Namespace) -> int:
    target = _target_dir(args.target)
    skills_dir = detect_skills_dir(target)
    problems = 0
    print("hooks status: target=%s" % target)

    config = target / HOOKS_FILE
    if not config.is_file():
        print("  repo-level config : %s - not installed (opt-in: `wf hooks install --apply`)" % HOOKS_FILE)
    else:
        try:
            raw = config.read_bytes().decode("utf-8-sig")
            data = json.loads(raw)
            hooks_map = data["hooks"]
            if not isinstance(hooks_map, dict):
                raise TypeError("hooks must be an object")
        except (OSError, UnicodeDecodeError, ValueError, KeyError, TypeError):
            print("  repo-level config : %s - UNREADABLE or not a Copilot hooks file" % HOOKS_FILE)
            problems += 1
        else:
            if _lf(raw) == hooks_config_text(skills_dir):
                print("  repo-level config : %s - installed, identical to the shipped template" % HOOKS_FILE)
            elif render_agents.GUARD_MARKER in json.dumps(hooks_map):
                print("  repo-level config : %s - installed, differs from the shipped template (customized?)" % HOOKS_FILE)
            else:
                print("  repo-level config : %s - present, but it does not run the agent-workflow guard" % HOOKS_FILE)

    guard = target / render_agents.guard_script_path(skills_dir)
    print("  guard script      : %s - %s" % (render_agents.guard_script_path(skills_dir), "present" if guard.is_file() else "MISSING"))
    found = ["%s=%s" % (name, shutil.which(name) or "not found") for name in ("python3", "python")]
    print("  python on PATH    : %s (the hook commands fall back to {} = guard inactive when none works)" % ", ".join(found))
    print("  guard mode        : WF_GUARD_MODE=%s (enforce|warn|off, default enforce)" % (os.environ.get("WF_GUARD_MODE") or "<unset>"))

    scoped: List[str] = []
    total = 0
    for directory in _agent_dirs(target):
        for path in sorted(directory.glob("*.agent.md")):
            total += 1
            try:
                text = path.read_bytes().decode("utf-8-sig")
            except (OSError, UnicodeDecodeError):
                continue
            front, _ = fm.split(text)
            block = fm.get_block(front, "hooks") if front is not None else None
            if block is not None and render_agents.GUARD_MARKER in "\n".join(block):
                scoped.append(render_agents.agent_name(text) or path.name)
    print("  agent-scoped hooks: %d of %d agent file(s)%s" % (len(scoped), total, (" (" + ", ".join(scoped) + ")") if scoped else ""))

    base = target / WORKFLOW_DIR
    markers: List[str] = []
    if base.is_dir():
        for marker in sorted(base.glob("*/.active-step.json")):
            try:
                step = json.loads(marker.read_text(encoding="utf-8-sig")).get("step_id", "?")
            except (OSError, ValueError, AttributeError):
                step = "unreadable"
            markers.append("%s:%s" % (marker.parent.name, step))
    print("  active steps      : %s" % (", ".join(markers) if markers else "none"))

    state = target / STATE_DIR / "hook-state.json"
    if state.is_file():
        try:
            counters = json.loads(state.read_text(encoding="utf-8-sig")).get("stop_blocks") or {}
            print("  stop-block counts : %s" % (", ".join("%s=%s" % item for item in sorted(counters.items())) or "none"))
        except (OSError, ValueError, AttributeError):
            print("  stop-block counts : unreadable %s/hook-state.json" % STATE_DIR)
    log = target / STATE_DIR / "hook.log"
    if log.is_file():
        print("  hook log          : %s/hook.log (%d bytes), last entries:" % (STATE_DIR, log.stat().st_size))
        for line in _tail(log, 3):
            print("    " + line[:200])
    else:
        print("  hook log          : none yet")
    return EXIT_FAIL if problems else EXIT_OK


# --------------------------------------------------------------------------- wf render-agents

def _assignments(items: Optional[List[str]], option: str) -> Dict[str, str]:
    result: Dict[str, str] = {}
    seen = set()
    for item in items or []:
        name, separator, value = item.partition("=")
        name, value = name.strip(), value.strip()
        if not separator or not name or not value:
            raise WfError("%s expects NAME=VALUE (e.g. \"Planner=high\"), got %r" % (option, item))
        if name.casefold() in seen:
            raise WfError("%s lists agent %r twice" % (option, name))
        seen.add(name.casefold())
        result[name] = value
    return result


def _default_source(root: Path) -> Path:
    for candidate in (root / "agents", root / ".github" / "agents", _SKILL_DIR.parent.parent / "agents"):
        if candidate.is_dir() and any(candidate.glob("*.agent.md")):
            return candidate
    raise WfError("no agents directory with *.agent.md files found (looked in agents/ and .github/agents/): pass --source DIR")


def _defines_model(text: str) -> bool:
    front, _ = fm.split(text)
    return front is not None and fm.get_block(front, "model") is not None


def _diff(name: str, old: str, new: str, harness: str) -> List[str]:
    return list(difflib.unified_diff(
        _lf(old).split("\n"), _lf(new).split("\n"),
        fromfile="%s (source)" % name, tofile="%s (%s)" % (name, harness), n=1, lineterm="",
    ))


def run_render(args: argparse.Namespace) -> int:
    root = find_project_root()
    source = Path(args.source).resolve() if args.source else _default_source(root)
    if not source.is_dir():
        raise WfError("source directory does not exist: %s" % source)
    files = sorted(source.glob("*.agent.md"))
    if not files:
        raise WfError("no *.agent.md files in %s" % source)
    out_dir: Optional[Path] = Path(args.out).resolve() if args.out else None
    if out_dir is not None and out_dir == source:
        raise WfError("--out must differ from the source directory: the source files are never overwritten")
    skills_dir = _skills_dir_arg(args.skills_dir) if args.skills_dir else detect_skills_dir(root)
    models = {name: [item.strip() for item in value.split(",") if item.strip()] for name, value in _assignments(args.model, "--model").items()}
    efforts = _assignments(args.reasoning_effort, "--reasoning-effort")
    options = {
        "skills_dir": skills_dir,
        "with_hooks": bool(args.with_hooks),
        "models": models,
        "model_policy": args.model_policy,
        "reasoning_effort": efforts,
    }

    originals: List[Tuple[Path, str]] = []
    for path in files:
        try:
            originals.append((path, path.read_bytes().decode("utf-8")))
        except (OSError, UnicodeDecodeError) as error:
            raise WfError("cannot read %s: %s" % (path, error))
    known = {(render_agents.agent_name(text) or path.name).casefold() for path, text in originals}
    for option, mapping in (("--model", models), ("--reasoning-effort", efforts)):
        for name in mapping:
            if name != "*" and name.casefold() not in known:
                raise WfError("%s: no agent named %r in %s (known: %s)" % (
                    option, name, source, ", ".join(sorted(render_agents.agent_name(text) or path.name for path, text in originals))))
    if args.model_policy and not models and not any(_defines_model(text) for _, text in originals):
        print("WARNING: --model-policy has no effect: no agent defines a model (use --model NAME=ID[,ID...])")

    rendered: List[Tuple[Path, str, str]] = []
    errors: List[str] = []
    try:
        profiles = render_agents.load_profiles()
        render_agents.validate_options(args.harness, options, profiles)
        hooks_possible = render_agents.supports_hooks(args.harness, profiles)
    except ValueError as error:
        raise WfError(str(error))
    if args.with_hooks and not hooks_possible:
        print("WARNING: --with-hooks has no effect with --harness %s: agent-scoped hooks need the copilot harness "
              "(the repo-level hooks file is written by `wf hooks install`)" % args.harness)
    for path, text in originals:
        try:
            rendered.append((path, text, render_agents.render_agent(text, args.harness, options, profiles)))
        except ValueError as error:
            errors.append("%s: %s" % (path.name, error))
    if errors:
        raise WfError("cannot render for harness %r:\n  %s" % (args.harness, "\n  ".join(errors)))

    changed = 0
    print("render-agents: harness=%s source=%s (%d file(s))" % (args.harness, source, len(rendered)))
    for path, text, result in rendered:
        differs, keys = render_agents.render_summary(text, result)
        label = render_agents.agent_name(text) or path.name
        if differs:
            changed += 1
            print("~ %s (%s): changed front matter: %s" % (path.name, label, ", ".join(keys) or "formatting"))
            if out_dir is None:
                for line in _diff(path.name, text, result, args.harness):
                    print("  " + line)
        else:
            print("= %s (%s): unchanged" % (path.name, label))
    print("summary: %d changed, %d unchanged" % (changed, len(rendered) - changed))
    if out_dir is None:
        print("dry run: nothing written (add --out DIR to write the rendered files; the source is never overwritten)")
        return EXIT_OK
    for path, _, result in rendered:
        try:
            write_bytes_atomic(out_dir / path.name, result.encode("utf-8"))
        except OSError as error:
            raise WfError("cannot write %s: %s" % (out_dir / path.name, error))
    print("wrote %d file(s) to %s" % (len(rendered), out_dir))
    return EXIT_OK


# --------------------------------------------------------------------------- registration

def _run_hooks_help(args: argparse.Namespace) -> int:
    getattr(args, "_hooks_parser").print_help()
    return 2


def register(subparsers: Any) -> None:
    hooks = subparsers.add_parser("hooks", help="opt-in Copilot hooks: install the repo-level guard config, show status")
    hooks.set_defaults(func=_run_hooks_help, _hooks_parser=hooks)
    actions = hooks.add_subparsers(dest="hooks_action", metavar="<action>")

    install = actions.add_parser(
        "install",
        help="write .github/hooks/agent-workflow.json (dry run unless --apply; HUMAN operation)",
        description="Write the repo-level Copilot hooks file that runs the agent-workflow guard (human-only operations are "
                    "denied for agents). Dry run by default; never overwrites a different existing file.",
    )
    install.add_argument("--target", help="project root (default: the nearest project root of the current directory)")
    install.add_argument("--skills-dir", help="skills directory of the layout (default: detected, e.g. skills or .github/skills)")
    install.add_argument("--apply", action="store_true", help="write the file (a human must run this)")
    install.set_defaults(func=run_install)

    status = actions.add_parser("status", help="show the hooks configuration, guard script and recent guard activity")
    status.add_argument("--target", help="project root (default: the nearest project root of the current directory)")
    status.set_defaults(func=run_status)

    render = subparsers.add_parser(
        "render-agents",
        help="render the agent files for a harness (local | copilot); dry run unless --out is given",
        description="Render the agent files (*.agent.md) for a harness profile. `local` is the identity (unless model options are "
                    "given); `copilot` uses tool aliases and drops handoffs/argument-hint. Without --out a diff-style "
                    "summary is printed; the source files are never overwritten.",
    )
    render.add_argument("--harness", required=True, choices=("local", "copilot"), help="target harness profile")
    render.add_argument("--source", help="directory with *.agent.md (default: agents/ or .github/agents/ of the project)")
    render.add_argument("--out", help="write the rendered files into this directory (must differ from the source)")
    render.add_argument("--skills-dir", help="skills directory used in hook commands (default: detected, e.g. skills)")
    render.add_argument("--with-hooks", action="store_true", help="add agent-scoped guard hooks (copilot harness only; ignored by local)")
    render.add_argument("--model", action="append", metavar="NAME=ID[,ID...]",
                        help="preferred model(s) of an agent, repeatable (NAME may be * for all agents)")
    render.add_argument("--model-policy", choices=("preferred", "required"), help="whether the listed models are preferred or required")
    render.add_argument("--reasoning-effort", action="append", metavar="NAME=EFFORT",
                        help="initial reasoning effort of an agent, repeatable (e.g. \"Planner=high\")")
    render.set_defaults(func=run_render)
