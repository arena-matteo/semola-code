"""``wf doctor``: health check of an installed method (read-only; ``--selftest`` runs ``wf selftest`` as a subprocess)."""
from __future__ import annotations

import importlib
import importlib.util
import json
import os
import re
import subprocess
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional

from wflib.common import WfError
from wflib.discovery import git_facts
from wflib.inst_fs import dest_path, is_link_like, read_limited
from wflib.inst_match import DETECTORS_FILE, load_custom_detectors
from wflib.inst_model import BASE_FILE, DOCS_DIR, HOOKS_FILE, STATE_FILE
from wflib.inst_scan import scan_artifacts
from wflib.inst_state import load_state, normalized_sha, state_layout
from wflib.layout import CATEGORIES, Layout

SKILL_DIR = Path(__file__).resolve().parent.parent
MIN_JSONSCHEMA = (4, 23, 0)
SELFTEST_TIMEOUT = 1800
_TICK_RE = re.compile(r"`([^`\r\n]+)`")
_PLACEHOLDER_CHARS = frozenset("<>*{}$%|")


class _Report:
    def __init__(self) -> None:
        self.checks: List[Dict[str, Any]] = []

    def add(self, check_id: str, status: str, message: str, details: Optional[List[str]] = None) -> None:
        item: Dict[str, Any] = {"id": check_id, "status": status, "message": message}
        if details:
            item["details"] = details
        self.checks.append(item)

    def count(self, status: str) -> int:
        return sum(1 for item in self.checks if item["status"] == status)

    def to_dict(self) -> Dict[str, Any]:
        problems, warnings = self.count("problem"), self.count("warn")
        return {"ok": problems == 0, "problems": problems, "warnings": warnings, "checks": self.checks, "exit_code": 1 if problems else 0}


def jsonschema_version() -> Optional[str]:
    """Installed jsonschema version or ``None`` (a seam: tests replace it)."""
    try:
        from importlib import metadata

        return metadata.version("jsonschema")
    except Exception:
        return None


def _version_tuple(text: str) -> tuple:
    return tuple(int(part) for part in re.findall(r"\d+", text)[:3])


def _check_python(report: _Report) -> None:
    version = "%d.%d.%d" % sys.version_info[:3]
    if sys.version_info < (3, 9):
        report.add("python", "problem", "Python %s is too old: the tools need 3.9 or newer" % version)
    elif sys.version_info < (3, 11):
        report.add("python", "warn", "Python %s works for the tools; the handoff validator is supported on 3.11 or newer" % version)
    else:
        report.add("python", "ok", "Python %s" % version)


def _check_jsonschema(report: _Report) -> None:
    version = jsonschema_version()
    if version is None:
        report.add("jsonschema", "problem", "jsonschema is not installed: handoff validation is BLOCKED (pip install -r requirements.txt)")
    elif _version_tuple(version) < MIN_JSONSCHEMA:
        report.add("jsonschema", "problem", "jsonschema %s is older than %s" % (version, ".".join(map(str, MIN_JSONSCHEMA))))
    else:
        report.add("jsonschema", "ok", "jsonschema %s" % version)


def _managed_markdown(state: Dict[str, Any], layout: Layout) -> List[str]:
    prefixes = tuple(layout.dir_of(category) + "/" for category in CATEGORIES)
    return [rel for rel in sorted(state["files"]) if rel.lower().endswith(".md") and rel.startswith(prefixes)]


def _check_files(report: _Report, root: Path, state: Dict[str, Any]) -> None:
    missing: List[str] = []
    modified: List[str] = []
    for rel, record in sorted(state["files"].items()):
        path = dest_path(root, rel)
        if not path.is_file():
            missing.append(rel)
        elif normalized_sha(path.read_bytes()) != record["sha256"]:
            modified.append(rel)
    total = len(state["files"])
    if missing:
        report.add("files-missing", "problem", "%d of %d installed files are missing (run `wf upgrade --apply` to restore them)" % (len(missing), total), missing[:30])
    else:
        report.add("files-present", "ok", "all %d installed files exist" % total)
    if modified:
        report.add("files-modified", "warn", "%d installed file(s) differ from what was installed (customized or tampered)" % len(modified), modified[:30])
    else:
        report.add("files-pristine", "ok", "no installed file was modified")


def _check_leftovers(report: _Report, root: Path, state: Dict[str, Any], layout: Layout) -> None:
    found = set()
    for rel in state["files"]:
        if (root / (rel + ".new")).is_file():
            found.add(rel + ".new")
    for folder in [layout.dir_of(category) for category in CATEGORIES] + [DOCS_DIR]:
        base = root / folder
        if not base.is_dir() or is_link_like(base):
            continue
        for current, dirnames, filenames in os.walk(str(base), followlinks=False):
            dirnames[:] = [name for name in dirnames if not is_link_like(os.path.join(current, name))]
            for filename in filenames:
                if filename.endswith(".new"):
                    found.add((Path(current) / filename).relative_to(root).as_posix())
    if found:
        report.add("leftover-new", "problem", "%d unresolved .new file(s): merge each into its original, then delete it" % len(found), sorted(found)[:30])
    else:
        report.add("leftover-new", "ok", "no leftover .new files")


_OBSOLETE_WORDS_RE = re.compile(r"\b(obsolete|removed|renamed|deprecated|legacy|formerly|former|replaced|superseded|no longer)\b", re.IGNORECASE)


def _check_references(report: _Report, root: Path, state: Dict[str, Any], layout: Layout) -> None:
    prefixes = tuple(layout.dir_of(category) + "/" for category in CATEGORIES)
    missing: Dict[str, str] = {}
    checked = 0
    for rel in _managed_markdown(state, layout):
        text = read_limited(root / rel, 2 * 1024 * 1024)
        for line in text.splitlines():
            if "`" not in line or _OBSOLETE_WORDS_RE.search(line):
                continue  # prose about paths that no longer exist is not a dangling reference
            for token in _TICK_RE.findall(line):
                for word in token.split():
                    if not word.startswith(prefixes) or word.endswith("/") or any(char in _PLACEHOLDER_CHARS for char in word):
                        continue
                    reference = re.sub(r":\d+(?:-\d+)?$", "", re.split(r"[#?]", word)[0]).rstrip(".,;:)")
                    if not reference or ".." in reference.split("/"):
                        continue
                    checked += 1
                    if not (root / reference).exists():
                        missing.setdefault(reference, rel)
    if missing:
        report.add("references", "problem", "%d referenced path(s) in installed markdown do not exist" % len(missing),
                   ["%s (in %s)" % (reference, rel) for reference, rel in sorted(missing.items())[:30]])
    else:
        report.add("references", "ok", "%d path references in installed markdown resolve" % checked)


def _check_context(report: _Report, root: Path, layout: Layout) -> None:
    if (root / layout.context).is_file():
        report.add("context", "ok", "project context present: %s" % layout.context)
    else:
        report.add("context", "warn", "project context %s does not exist yet (the agents read it first)" % layout.context)


def _check_hooks(report: _Report, root: Path, state: Dict[str, Any]) -> None:
    path = root / HOOKS_FILE
    wanted = bool((state.get("options") or {}).get("with_hooks"))
    if not path.is_file():
        if wanted:
            report.add("hooks", "problem", "hooks were enabled but %s is missing" % HOOKS_FILE)
        return
    try:
        data = json.loads(path.read_text(encoding="utf-8-sig"))
    except (OSError, ValueError) as error:
        report.add("hooks", "problem", "%s is not valid JSON: %s" % (HOOKS_FILE, error))
        return
    if not isinstance(data, dict):
        report.add("hooks", "problem", "%s must be a JSON object" % HOOKS_FILE)
    else:
        report.add("hooks", "ok", "%s is valid JSON" % HOOKS_FILE)


def _check_git(report: _Report, root: Path) -> None:
    facts = git_facts(root)
    if not facts["is_repo"]:
        report.add("git", "ok", "not a git repository (nothing to check)")
        return
    crlf = facts["autocrlf"] or "unset"
    if facts["gitattributes_has_workflow_rule"]:
        report.add("git", "ok", "git core.autocrlf=%s and .gitattributes keeps WORKFLOW_HANDOFFS on LF" % crlf)
    else:
        report.add("git", "warn", "git core.autocrlf=%s and .gitattributes has no rule for WORKFLOW_HANDOFFS: add `WORKFLOW_HANDOFFS/** text eol=lf` "
                   "so approved plan digests stay stable across checkouts" % crlf)


def _check_detectors(report: _Report, root: Path) -> None:
    if not os.path.lexists(str(root / DETECTORS_FILE)):
        return
    entries, problems = load_custom_detectors(root)
    if problems:
        report.add("detectors", "warn", "%s has %d problem(s); the affected entries are ignored" % (DETECTORS_FILE, len(problems)), problems[:30])
    else:
        report.add("detectors", "ok", "%s: %d custom detector(s) load" % (DETECTORS_FILE, len(entries)))


def _check_modules(report: _Report) -> None:
    if str(SKILL_DIR) not in sys.path:
        sys.path.insert(0, str(SKILL_DIR))
    try:
        wf = importlib.import_module("wf")
    except Exception as error:
        report.add("modules", "warn", "wf.py could not be imported for the module check (%s: %s)" % (type(error).__name__, error))
        return
    problems = []
    loaded = 0
    for name in getattr(wf, "COMMAND_MODULES", ()):
        try:
            importlib.import_module(name)
            loaded += 1
        except ModuleNotFoundError as error:
            if error.name != name:
                problems.append("%s: %s" % (name, error))
        except Exception as error:
            problems.append("%s: %s: %s" % (name, type(error).__name__, error))
    if problems:
        report.add("modules", "problem", "%d command module(s) fail to load" % len(problems), problems)
    else:
        report.add("modules", "ok", "%d command modules load" % loaded)


def run_selftest(root: Path, layout: Optional[Layout]) -> Dict[str, Any]:
    """Run ``wf selftest`` of the installed copy (or of this skill) in a subprocess; returns ``{"status", "message"}``."""
    candidates = []
    if layout is not None:
        candidates.append(root / (layout.skills + "/agent-workflow"))
    candidates.append(SKILL_DIR)
    skill = next((item for item in candidates if (item / "wf.py").is_file()), None)
    if skill is None or not (skill / "wflib" / "selftest.py").is_file():
        return {"status": "warn", "message": "wf selftest is not available in this build"}
    env = dict(os.environ, PYTHONDONTWRITEBYTECODE="1")
    try:
        completed = subprocess.run(
            [sys.executable, str(skill / "wf.py"), "selftest"], cwd=str(root), stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
            timeout=SELFTEST_TIMEOUT, env=env,
        )
    except (OSError, subprocess.SubprocessError) as error:
        return {"status": "problem", "message": "wf selftest could not run: %s" % error}
    tail = "\n".join(completed.stdout.decode("utf-8", errors="replace").strip().splitlines()[-8:])
    if completed.returncode == 0:
        return {"status": "ok", "message": "wf selftest passed"}
    return {"status": "problem", "message": "wf selftest failed (exit %d)\n%s" % (completed.returncode, tail)}


def run_doctor(target: Any, selftest: bool = False) -> Dict[str, Any]:
    root = Path(target).resolve()
    if not root.is_dir():
        raise WfError("target folder not found: %s" % target)
    report = _Report()
    _check_python(report)
    _check_jsonschema(report)
    layout: Optional[Layout] = None
    state: Optional[Dict[str, Any]] = None
    try:
        state = load_state(root)
    except WfError as error:
        report.add("install-state", "problem", "%s is unusable: %s" % (STATE_FILE, error))
    if state is not None:
        layout = state_layout(state)
        report.add("install-state", "ok", "%s: method %s, %s layout, harness %s" % (
            STATE_FILE, state.get("method_version"), layout.name, state.get("harness")))
        if not (root / BASE_FILE).is_file():
            report.add("base-archive", "warn", "%s is missing: upgrades cannot tell pristine files from customized ones (run `wf upgrade --apply`)" % BASE_FILE)
        _check_files(report, root, state)
        _check_leftovers(report, root, state, layout)
        _check_references(report, root, state, layout)
        _check_context(report, root, layout)
        _check_hooks(report, root, state)
    elif not any(item["id"] == "install-state" for item in report.checks):
        report.add("install-state", "problem", "the method is not installed here (%s does not exist); run `wf detect`" % STATE_FILE)
    _check_git(report, root)
    _check_detectors(report, root)
    _check_modules(report)
    invalid = [item for item in scan_artifacts(root) if item.valid is False]
    if invalid:
        report.add("artifacts", "warn", "%d in-flight artifact(s) do not validate (they are never modified)" % len(invalid),
                   [item.path for item in invalid[:30]])
    if selftest:
        outcome = run_selftest(root, layout)
        report.add("selftest", outcome["status"], outcome["message"])
    return report.to_dict()
