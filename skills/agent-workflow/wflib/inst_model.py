"""Data model, constants and option parsing of the install engine (standard library only, Python >= 3.9)."""
from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional

from wflib.common import STATE_DIR, WfError
from wflib.layout import Layout

STATE_FILE = STATE_DIR + "/install.json"
BASE_FILE = STATE_DIR + "/base.zip"
BACKUP_DIR = STATE_DIR + "/backup"
DOCS_DIR = STATE_DIR + "/docs"
DISCOVERY_FILE = STATE_DIR + "/discovery.json"
REPORT_FILE = STATE_DIR + "/adoption-report.md"
UPGRADE_REPORT_FILE = STATE_DIR + "/upgrade-report.md"
HOOKS_FILE = ".github/hooks/agent-workflow.json"
STATE_SCHEMA = 1
JOURNAL_SCHEMA = 1

BLOCK_BEGIN = "<!-- agent-workflow:begin -->"
BLOCK_END = "<!-- agent-workflow:end -->"
GITIGNORE_BEGIN = "# agent-workflow:begin"
GITIGNORE_END = "# agent-workflow:end"
GITIGNORE_LINE = BACKUP_DIR + "/"

HARNESSES = ("local", "copilot")
MODEL_POLICIES = ("preferred", "required")
CONFLICT_POLICIES = ("keep", "replace", "merge")

# Actions that write a file (the destination is ``Action.dest``) or delete one.
WRITE_ACTIONS = frozenset({
    "add", "replace", "legacy-replace", "replace-modified", "merge", "conflict-new", "context-create",
    "block-update", "block-remove", "report-update",
})
DELETE_ACTIONS = frozenset({"remove-obsolete", "remove"})
REPORT_ACTIONS = frozenset({"noop", "keep", "keep-obsolete", "context-skip", "keep-modified"})
ACTION_NAMES = tuple(sorted(WRITE_ACTIONS | DELETE_ACTIONS | REPORT_ACTIONS | {"state-write"}))


@dataclass
class Action:
    """One planned step. ``path`` is the managed file the step is about (target-relative, ``/`` separators)."""

    action: str
    path: str
    kind: str
    reason: str
    content: Optional[bytes] = field(default=None, repr=False)
    write_path: Optional[str] = None
    old_raw_sha: Optional[str] = None
    generator: Optional[Callable[["Plan"], bytes]] = field(default=None, repr=False)

    @property
    def dest(self) -> str:
        return self.write_path or self.path

    @property
    def deletes(self) -> bool:
        return self.action in DELETE_ACTIONS

    @property
    def mutates(self) -> bool:
        """True when applying the action changes the target (a ``conflict-new`` whose ``.new`` is current does not)."""
        if self.action in DELETE_ACTIONS:
            return True
        return self.action in WRITE_ACTIONS and (self.content is not None or self.generator is not None)

    def to_dict(self) -> Dict[str, Any]:
        data: Dict[str, Any] = {"path": self.path, "kind": self.kind, "action": self.action, "reason": self.reason}
        if self.write_path:
            data["write_path"] = self.write_path
        return data


@dataclass
class ArtifactInfo:
    """What the read-only scan of ``WORKFLOW_HANDOFFS`` found in one envelope file."""

    path: str
    schema_version: Optional[str]
    stage: Optional[str]
    valid: Optional[bool]
    errors: List[str] = field(default_factory=list)
    warnings: List[str] = field(default_factory=list)

    def to_dict(self) -> Dict[str, Any]:
        return {
            "path": self.path, "schema_version": self.schema_version, "stage": self.stage, "valid": self.valid,
            "errors": list(self.errors), "warnings": list(self.warnings),
        }


def artifacts_summary(items: List[ArtifactInfo]) -> Dict[str, Any]:
    valid = sum(1 for item in items if item.valid is True)
    invalid = sum(1 for item in items if item.valid is False)
    unchecked = sum(1 for item in items if item.valid is None)
    message = "in-flight artifacts untouched: %d files (%d valid, %d legacy/invalid%s)" % (
        len(items), valid, invalid, ", %d unchecked" % unchecked if unchecked else "")
    return {
        "total": len(items), "valid": valid, "invalid": invalid, "unchecked": unchecked, "message": message,
        "items": [item.to_dict() for item in items],
    }


@dataclass
class Plan:
    operation: str
    target: Path
    layout: Layout
    options: Dict[str, Any]
    source_version: Optional[str] = None
    source_path: Optional[Path] = None
    harness: str = "local"
    actions: List[Action] = field(default_factory=list)
    state: Optional[Dict[str, Any]] = None
    new_state: Optional[Dict[str, Any]] = None
    base_entries: Dict[str, bytes] = field(default_factory=dict, repr=False)
    legacy: Optional[Dict[str, Any]] = None
    artifacts: List[ArtifactInfo] = field(default_factory=list)
    discovery: Optional[Dict[str, Any]] = None
    probes: List[Dict[str, Any]] = field(default_factory=list)
    findings: List[str] = field(default_factory=list)
    warnings: List[str] = field(default_factory=list)
    notes: List[str] = field(default_factory=list)
    state_changed: bool = False
    from_version: Optional[str] = None
    generated_at: Optional[str] = None
    backup_id: Optional[str] = None

    @property
    def exit_code(self) -> int:
        return 1 if self.findings else 0

    def summary(self) -> Dict[str, int]:
        counts: Dict[str, int] = {}
        for item in self.actions:
            counts[item.action] = counts.get(item.action, 0) + 1
        return dict(sorted(counts.items()))

    @property
    def mutating(self) -> List[Action]:
        return [item for item in self.actions if item.mutates]

    @property
    def has_changes(self) -> bool:
        return bool(self.mutating) or self.state_changed

    def to_dict(self, dry_run: Optional[bool] = None) -> Dict[str, Any]:
        data: Dict[str, Any] = {
            "operation": self.operation,
            "target": str(self.target),
            "source": {"path": str(self.source_path) if self.source_path else None, "version": self.source_version},
            "from_version": self.from_version,
            "layout": self.layout.to_dict(),
            "layout_name": self.layout.name,
            "harness": self.harness,
            "options": self.options,
            "state": {"present": self.state is not None, "method_version": (self.state or {}).get("method_version")},
            "legacy": self.legacy,
            "actions": [item.to_dict() for item in self.actions],
            "summary": self.summary(),
            "artifacts": artifacts_summary(self.artifacts),
            "probes": self.probes,
            "findings": list(self.findings),
            "warnings": list(self.warnings),
            "notes": list(self.notes),
            "has_changes": self.has_changes,
            "exit_code": self.exit_code,
        }
        if dry_run is not None:
            data["dry_run"] = dry_run
        if self.generated_at:
            data["generated_at"] = self.generated_at
        if self.backup_id:
            data["backup_id"] = self.backup_id
        return data


@dataclass
class Journal:
    """Record of one applied operation; ``id`` is ``None`` when the plan changed nothing."""

    id: Optional[str]
    operation: str
    path: Optional[Path] = None
    status: str = "none"
    started_at: Optional[str] = None
    completed_at: Optional[str] = None
    from_version: Optional[str] = None
    to_version: Optional[str] = None
    entries: List[Dict[str, Any]] = field(default_factory=list)
    created_dirs: List[str] = field(default_factory=list)
    removed_dirs: List[str] = field(default_factory=list)
    probes: List[Dict[str, Any]] = field(default_factory=list)

    def to_dict(self) -> Dict[str, Any]:
        return {
            "schema": JOURNAL_SCHEMA, "id": self.id, "operation": self.operation, "status": self.status,
            "started_at": self.started_at, "completed_at": self.completed_at,
            "from_version": self.from_version, "to_version": self.to_version,
            "entries": self.entries, "created_dirs": self.created_dirs, "removed_dirs": self.removed_dirs,
        }

    @classmethod
    def from_dict(cls, data: Dict[str, Any], path: Optional[Path] = None) -> "Journal":
        return cls(
            id=data.get("id"), operation=str(data.get("operation", "")), path=path, status=str(data.get("status", "")),
            started_at=data.get("started_at"), completed_at=data.get("completed_at"),
            from_version=data.get("from_version"), to_version=data.get("to_version"),
            entries=list(data.get("entries") or []), created_dirs=list(data.get("created_dirs") or []),
            removed_dirs=list(data.get("removed_dirs") or []),
        )


@dataclass
class DetectReport:
    target: str
    source_version: Optional[str]
    layout: Dict[str, str]
    layout_name: str
    installed: bool
    method_version: Optional[str]
    legacy: Optional[Dict[str, Any]]
    files: Dict[str, int]
    artifacts: Dict[str, Any]
    discovery: Dict[str, Any]
    recommendation: str
    notes: List[str] = field(default_factory=list)

    def to_dict(self) -> Dict[str, Any]:
        return {
            "target": self.target, "source_version": self.source_version, "layout": self.layout,
            "layout_name": self.layout_name, "installed": self.installed, "method_version": self.method_version,
            "legacy": self.legacy, "files": self.files, "artifacts": self.artifacts, "discovery": self.discovery,
            "recommendation": self.recommendation, "notes": self.notes,
        }


@dataclass
class Options:
    """User choices of ``adopt`` / ``upgrade``; ``None`` means 'not given' (the persisted value, then the default, applies).

    ``agents_dir``, ``instructions_dir``, ``skills_dir`` and ``context_file`` name custom locations: any of them
    makes the layout ``custom`` (the unnamed locations come from ``layout`` or the current/default layout).
    """

    layout: Optional[str] = None
    harness: Optional[str] = None
    with_hooks: Optional[bool] = None
    with_docs: Optional[bool] = None
    models: Optional[Dict[str, List[str]]] = None
    model_policy: Optional[str] = None
    reasoning_effort: Optional[Dict[str, str]] = None
    on_conflict: Optional[str] = None
    probes: List[str] = field(default_factory=list)
    link_instructions: List[str] = field(default_factory=list)
    agents_dir: Optional[str] = None
    instructions_dir: Optional[str] = None
    skills_dir: Optional[str] = None
    context_file: Optional[str] = None

    def custom_dirs(self) -> Dict[str, str]:
        """The custom locations that were given, keyed like a layout (``agents``, ``instructions``, ``skills``, ``context``)."""
        given = {
            "agents": self.agents_dir, "instructions": self.instructions_dir, "skills": self.skills_dir, "context": self.context_file,
        }
        return {key: value for key, value in given.items() if value is not None}


def parse_assignments(values: Optional[List[str]], what: str) -> Dict[str, str]:
    """``["Planner=a,b", "Executor=c"]`` -> ``{"Planner": "a,b", "Executor": "c"}`` (``WfError`` on malformed input)."""
    result: Dict[str, str] = {}
    for item in values or []:
        name, separator, value = str(item).partition("=")
        if not separator or not name.strip() or not value.strip():
            raise WfError("%s expects ROLE=VALUE, got %r" % (what, item))
        result[name.strip()] = value.strip()
    return result


def parse_models(values: Optional[List[str]]) -> Optional[Dict[str, List[str]]]:
    if not values:
        return None
    models = {}
    for role, text in parse_assignments(values, "--model").items():
        identifiers = [part.strip() for part in text.split(",") if part.strip()]
        if not identifiers:
            raise WfError("--model %s needs at least one model id" % role)
        models[role] = identifiers
    return models


def parse_efforts(values: Optional[List[str]]) -> Optional[Dict[str, str]]:
    return parse_assignments(values, "--reasoning-effort") or None


def coerce_options(value: Any) -> Options:
    """Accept an ``Options``, a mapping or an argparse namespace."""
    if isinstance(value, Options):
        return value
    if value is None:
        return Options()
    getter = value.get if isinstance(value, dict) else (lambda name, default=None: getattr(value, name, default))
    options = Options()
    for name in ("layout", "harness", "with_hooks", "with_docs", "model_policy", "on_conflict"):
        setattr(options, name, getter(name, None))
    models = getter("models", None)
    efforts = getter("reasoning_effort", None)
    options.models = parse_models(models) if isinstance(models, list) else (dict(models) if models else None)
    options.reasoning_effort = parse_efforts(efforts) if isinstance(efforts, list) else (dict(efforts) if efforts else None)
    options.probes = list(getter("probes", None) or getter("probe", None) or [])
    options.link_instructions = list(getter("link_instructions", None) or [])
    for name in ("agents_dir", "instructions_dir", "skills_dir", "context_file"):
        value = getter(name, None)
        if value is not None and not isinstance(value, str):
            raise WfError("%s must be a path, got %r" % (name, value))
        setattr(options, name, value)
    if options.harness is not None and options.harness not in HARNESSES:
        raise WfError("unknown harness %r (choose %s)" % (options.harness, ", ".join(HARNESSES)))
    if options.model_policy is not None and options.model_policy not in MODEL_POLICIES:
        raise WfError("unknown model policy %r (choose %s)" % (options.model_policy, ", ".join(MODEL_POLICIES)))
    if options.on_conflict is not None and options.on_conflict not in CONFLICT_POLICIES:
        raise WfError("unknown conflict policy %r (choose %s)" % (options.on_conflict, ", ".join(CONFLICT_POLICIES)))
    return options


def format_summary(counts: Dict[str, int]) -> str:
    return ", ".join("%s %d" % (name, counts[name]) for name in sorted(counts)) or "nothing to do"
