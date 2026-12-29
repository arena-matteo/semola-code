"""Planning of adopt, upgrade and uninstall: every decision is made here and nothing is written."""
from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Set, Tuple

from wflib.common import STATE_DIR, WORKFLOW_DIR, WfError, sha256_bytes
from wflib.discovery import discover, render_context, render_report
from wflib.inst_blocks import has_block, merge3, remove_block, upsert_block
from wflib.inst_fs import dest_path, is_link_like, safe_rel
from wflib.inst_model import (
    BACKUP_DIR,
    BASE_FILE,
    BLOCK_BEGIN,
    BLOCK_END,
    DISCOVERY_FILE,
    DOCS_DIR,
    GITIGNORE_BEGIN,
    GITIGNORE_END,
    GITIGNORE_LINE,
    HOOKS_FILE,
    REPORT_FILE,
    STATE_FILE,
    UPGRADE_REPORT_FILE,
    Action,
    Options,
    Plan,
    coerce_options,
)
from wflib.inst_scan import scan_artifacts
from wflib.inst_state import (
    BaseStore,
    LEGACY_MARKERS,
    LegacyIndex,
    Source,
    check_target,
    detect_legacy,
    dumps_json,
    hinted_layout,
    load_source,
    load_state,
    normalized_sha,
    owned_categories,
    requested_layout,
    state_layout,
)
from wflib.layout import CANDIDATE_DIRS, CATEGORIES, GITHUB, Layout, installed_path, render_bytes, template_path

PROTECTED_TOP = (".git", WORKFLOW_DIR)


# --------------------------------------------------------------------------- optional collaborators

SECOND_COPY = "an earlier install of the method was found"  # `wf adopt --apply` refuses a plan with this finding


def load_agent_renderer() -> Tuple[Optional[Callable[..., str]], str]:
    """``render_agent`` of the optional ``render_agents`` module and a problem text when it is unavailable."""
    try:
        from wflib import render_agents  # type: ignore[attr-defined]
    except ImportError:
        return None, "render_agents module unavailable: agents are installed unchanged"
    except Exception as error:
        return None, "render_agents could not be loaded (%s: %s): agents are installed unchanged" % (type(error).__name__, error)
    function = getattr(render_agents, "render_agent", None)
    if not callable(function):
        return None, "render_agents has no render_agent(): agents are installed unchanged"
    return function, ""


def load_hooks_writer() -> Tuple[Optional[Callable[[str], str]], str]:
    """``hooks_config_text`` of the optional ``hooks_cmd`` module and a problem text when it is unavailable."""
    try:
        from wflib import hooks_cmd  # type: ignore[attr-defined]
    except ImportError:
        return None, "hooks module unavailable"
    except Exception as error:
        return None, "hooks module could not be loaded (%s: %s)" % (type(error).__name__, error)
    function = getattr(hooks_cmd, "hooks_config_text", None)
    if not callable(function):
        return None, "hooks module unavailable (no hooks_config_text)"
    return function, ""


# --------------------------------------------------------------------------- helpers

def guard_destination(rel: str) -> str:
    """Normalised destination that is never ``.git`` or ``WORKFLOW_HANDOFFS`` (nor the backup store)."""
    rel = safe_rel(rel)
    top = rel.split("/")[0]
    if top.lower() in (name.lower() for name in PROTECTED_TOP):
        raise WfError("refusing to touch %s: %s is never modified by the install engine" % (rel, top))
    if rel == BACKUP_DIR or rel.startswith(BACKUP_DIR + "/"):
        raise WfError("refusing to touch %s: backups are only written by the engine itself" % rel)
    return rel


def kind_of(rel: str, layout: Layout) -> str:
    if rel.startswith(DOCS_DIR + "/"):
        return "doc"
    if rel == HOOKS_FILE:
        return "hook"
    if rel.startswith(STATE_DIR + "/"):
        return "state"
    for category, name in (("agents", "agent"), ("instructions", "instruction"), ("skills", "skill")):
        if rel.startswith(layout.dir_of(category) + "/"):
            return name
    return "file"


@dataclass
class BaseInfo:
    kind: str  # "state" | "legacy" | "unknown"
    sha: Optional[str] = None
    content: Optional[bytes] = None
    label: str = ""


def _link_lines(layout: Layout) -> List[str]:
    return [
        "This project uses the agent-workflow method: read `%s` first, then follow `%s/agent-workflow/SKILL.md`." % (
            layout.context, layout.skills),
        "Task artifacts live in `%s/<task-slug>/`; plans need explicit human approval before execution." % WORKFLOW_DIR,
    ]


def _decode(data: bytes) -> Optional[str]:
    try:
        return data.decode("utf-8")
    except UnicodeDecodeError:
        return None


def _ignored_lines(text: str) -> Set[str]:
    return {line.strip() for line in text.splitlines() if line.strip() and not line.strip().startswith("#")}


COVERING_IGNORES = frozenset({
    GITIGNORE_LINE, GITIGNORE_LINE.rstrip("/"), "/" + GITIGNORE_LINE, "/" + GITIGNORE_LINE.rstrip("/"),
    STATE_DIR, STATE_DIR + "/", "/" + STATE_DIR, "/" + STATE_DIR + "/",
})


class _Planner:
    def __init__(self, operation: str, source: Source, target: Path, options: Options) -> None:
        self.operation = operation
        self.source = source
        self.target = target
        self.opts = options
        self.state = load_state(target)
        self.legacy: Optional[Dict[str, Any]] = None
        self.owned_cat = {category: False for category in CATEGORIES}
        self.actions: List[Action] = []
        self.warnings: List[str] = []
        self.notes: List[str] = []
        self.findings: List[str] = []
        self.records: Dict[str, Dict[str, Any]] = {}
        self.base_entries: Dict[str, bytes] = {}
        self.removed: Set[str] = set()
        self.blocks: Set[str] = set()
        self.base_store = BaseStore(target)
        self.index: Optional[LegacyIndex] = None
        self.layout = GITHUB
        self.harness = "local"
        self.with_hooks = False
        self.with_docs = False
        self.models: Dict[str, List[str]] = {}
        self.efforts: Dict[str, str] = {}
        self.policy: Optional[str] = None
        self.discovery: Optional[Dict[str, Any]] = None
        self.agent_renderer: Optional[Callable[..., str]] = None

    # ------------------------------------------------------------------ setup
    def _resolve(self) -> None:
        opts = self.opts
        if self.state is not None:
            self.layout = state_layout(self.state)
            requested = requested_layout(opts, self.layout)
            if requested is not None and requested != self.layout:
                raise WfError(
                    "this install uses the %s layout; moving it to the %s layout is not supported (uninstall first, or edit %s by hand)" % (
                        self.layout.name, requested.name, STATE_FILE))
        else:
            requested = hinted_layout(self.target, self.source, opts)
            self.legacy = detect_legacy(self.target, self.source, layout_hint=requested)
            found = bool(self.legacy["found"])
            if self.operation == "upgrade":
                if not found:
                    raise WfError(
                        "nothing to upgrade: %s does not exist and no earlier install of the method was found; use `wf adopt`" % STATE_FILE)
                self.layout = requested or Layout.from_dict(self.legacy["layout"])
            elif requested is not None:
                self.layout = requested
                self._warn_about_another_copy()
            elif found:
                self.layout = Layout.from_dict(self.legacy["layout"])
                self._warn_about_another_copy()
                self.notes.append(
                    "an earlier install was detected (%s, %s layout); `wf upgrade` also handles customized files" % (
                        self.legacy["label"], self.layout.name))
            else:
                self.layout = GITHUB
            if self.operation == "upgrade":
                self.owned_cat = owned_categories(self.legacy)
        saved = (self.state or {}).get("options") or {}
        self.harness = opts.harness or (self.state or {}).get("harness") or "local"
        self.with_hooks = bool(opts.with_hooks if opts.with_hooks is not None else saved.get("with_hooks", False))
        self.with_docs = bool(opts.with_docs if opts.with_docs is not None else saved.get("with_docs", False))
        self.models = dict(opts.models if opts.models is not None else (saved.get("models") or {}))
        self.efforts = dict(opts.reasoning_effort if opts.reasoning_effort is not None else (saved.get("reasoning_effort") or {}))
        self.policy = opts.model_policy or saved.get("model_policy") or ("preferred" if self.models else None)
        self.index = LegacyIndex(self.source, self.layout)

    def _method_files(self, category: str, place: str) -> List[str]:
        """The files with a name of the method, of any version, that a folder holds."""
        names = {name for version in self.source.known_versions() for name in self.source.known_files(version)} | set(self.source.entries)
        return [name[len(category) + 1:] for name in sorted(names)
                if name.startswith(category + "/") and (self.target / place / name[len(category) + 1:]).is_file()]

    def _other_places(self, category: str) -> List[str]:
        """The usual folders with files of the method that are not those of the adopted folder.

        They are recognised by names, whatever the version or the changes. A project may have its own ``executor.agent.md``:
        next to the main file of the agents, or of the instructions, another name is needed. A folder whose files all lead to
        the adopted one, by links at any level, is not another copy; one different file is enough to be one, also when the main
        file is a link.
        """
        def real(place: str, name: str) -> str:
            return os.path.realpath(str(self.target / place / name))

        adopted = self.layout.dir_of(category)
        found = []
        for place in CANDIDATE_DIRS[category]:
            if not (self.target / place / LEGACY_MARKERS[category]).is_file():
                continue
            files = self._method_files(category, place)
            if (category == "skills" or len(files) > 1) and any(real(place, name) != real(adopted, name) for name in files):
                found.append(place)
        return found

    def _warn_about_another_copy(self) -> None:
        """Adopting in other folders than an earlier install leaves two copies of the method: say so before ``--apply``.

        The skills are certainly of the method: ``--apply`` refuses. Agents and instructions are recognised by common
        names, and may be of the project: a warning.
        """
        elsewhere = {category: self._other_places(category) for category in CATEGORIES}
        places = "; ".join("%s in %s" % (category, " and ".join(found)) for category, found in elsewhere.items() if found)
        if not places:
            return
        writes = "This adoption writes to " + ", ".join(self.layout.dir_of(category) for category in CATEGORIES)
        if elsewhere.get("skills"):
            self.findings.append("%s: %s. %s and would leave two copies. Before a `wf upgrade`, read what to name in it: "
                                 "\"An earlier copy in other folders\" in ADOPTION_GUIDE.md" % (
                                     SECOND_COPY, places, writes))
        else:
            self.warnings.append("files that look like the method are also in other folders (%s). %s and does not touch them: if they are an earlier "
                                 "copy, see \"An earlier copy in other folders\" in ADOPTION_GUIDE.md" % (places, writes))

    def _effective_options(self) -> Dict[str, Any]:
        return {
            "with_hooks": self.with_hooks, "with_docs": self.with_docs, "models": self.models,
            "model_policy": self.policy, "reasoning_effort": self.efforts,
        }

    # ------------------------------------------------------------------ per-file decisions
    def _is_owned(self, rel: str, category: Optional[str]) -> bool:
        if self.state is not None:
            return rel in self.state["files"]
        return self.operation == "upgrade" and category is not None and self.owned_cat.get(category, False)

    def _base(self, rel: str, template_rel: Optional[str], existing: bytes, category: Optional[str]) -> BaseInfo:
        recorded = self.state["files"].get(rel) if self.state is not None else None
        if recorded is not None:
            content = self.base_store.get(rel)
            if content is not None and normalized_sha(content) != recorded["sha256"]:
                content = None
            return BaseInfo("state", recorded["sha256"], content, "the last install (%s)" % self.state.get("method_version"))  # type: ignore[union-attr]
        if template_rel is None or self.index is None:
            return BaseInfo("unknown")
        digest = normalized_sha(existing)
        match = self.index.pristine_match(template_rel, digest)
        if match is not None:
            return BaseInfo("legacy", digest, match[1], "legacy %s" % match[0])
        legacy = self.legacy or {}
        if self.operation == "upgrade" and legacy.get("exact") and category and self.owned_cat.get(category):
            version = legacy["version"]
            if template_rel in self.source.known_files(version):
                content = self.index.base_for(version, template_rel, existing)
                sha = normalized_sha(content) if content is not None else self.source.known_files(version)[template_rel]
                return BaseInfo("legacy", sha, content, "legacy %s" % version)
        return BaseInfo("unknown")

    def _conflict(self, rel: str, data: bytes, kind: str, reason: str) -> Action:
        new_rel = rel + ".new"
        dest = dest_path(self.target, new_rel)
        if dest.exists() and not dest.is_file():
            raise WfError("%s exists but is not a regular file; move it away first" % new_rel)
        content: Optional[bytes] = data
        old_raw: Optional[str] = None
        if dest.is_file():
            current = dest.read_bytes()
            if current == data:
                content = None
            else:
                old_raw = sha256_bytes(current)
        return Action("conflict-new", rel, kind, "%s; new version in %s" % (reason, new_rel), content=content,
                      write_path=new_rel, old_raw_sha=old_raw)

    def _sidecar_pending(self, rel: str, new_sha: str) -> bool:
        """True when ``<rel>.new`` still holds the current template version: an earlier conflict was never resolved."""
        sidecar = dest_path(self.target, rel + ".new")
        return sidecar.is_file() and normalized_sha(sidecar.read_bytes()) == new_sha

    def _resolve_difference(self, rel: str, template_rel: Optional[str], existing: bytes, data: bytes, kind: str,
                            category: Optional[str]) -> Action:
        old_sha, new_sha = normalized_sha(existing), normalized_sha(data)
        raw_old = sha256_bytes(existing)
        policy = self.opts.on_conflict
        owned = self._is_owned(rel, category)
        base = self._base(rel, template_rel, existing, category)
        if base.kind != "unknown":
            if old_sha == base.sha:
                return Action("replace", rel, kind, "pristine %s; the template changed" % base.label, content=data, old_raw_sha=raw_old)
            pending = base.sha == new_sha and self._sidecar_pending(rel, new_sha)
            if base.sha == new_sha and not pending:
                return Action("keep", rel, kind, "customized; the template is unchanged since %s" % base.label)
            why = "an earlier conflict is still open (the .new file was not removed)" if pending else (
                "modified locally and changed in the template since %s" % base.label)
            if policy == "replace":
                return Action("replace-modified", rel, kind, "%s; replaced on request (--on-conflict replace), backup kept" % why,
                              content=data, old_raw_sha=raw_old)
            if policy == "merge":
                if pending or base.content is None:
                    merged, reason = None, "the base content is not available" if not pending else "the earlier base was already advanced"
                else:
                    merged, reason = merge3(base.content, existing, data)
                if merged is not None:
                    return Action("merge", rel, kind, "local changes merged with the new template (base: %s)" % base.label,
                                  content=merged, old_raw_sha=raw_old)
                return self._conflict(rel, data, kind, "%s; merge not possible (%s)" % (why, reason))
            return self._conflict(rel, data, kind, why)
        if owned:
            if policy in ("keep", "merge"):
                return self._conflict(rel, data, kind, "unknown base (differs from every known version) and --on-conflict %s" % policy)
            return Action("legacy-replace", rel, kind, "unknown base (differs from every known version); the old file is backed up",
                          content=data, old_raw_sha=raw_old)
        if policy == "replace":
            return Action("replace-modified", rel, kind, "foreign file replaced on request (--on-conflict replace), backup kept",
                          content=data, old_raw_sha=raw_old)
        return self._conflict(rel, data, kind, "foreign file at a managed path is never overwritten")

    def _record(self, rel: str, template_rel: Optional[str], data: bytes, source_sha: Optional[str]) -> None:
        """Remember what the template shipped for ``rel`` (the base of the next upgrade), whatever happened to the file."""
        self.records[rel] = {"source": template_rel, "sha256": normalized_sha(data), "template_sha256": source_sha}
        self.base_entries[rel] = data

    def _plan_file(self, rel: str, template_rel: Optional[str], data: bytes, kind: str, source_sha: Optional[str],
                   category: Optional[str]) -> None:
        rel = guard_destination(rel)
        self._check_parents(rel)
        dest = dest_path(self.target, rel)
        if dest.exists() and not dest.is_file():
            raise WfError("%s exists but is not a regular file; move it away first" % rel)
        if not dest.exists():
            action = Action("add", rel, kind, "new file", content=data)
        else:
            existing = dest.read_bytes()
            if normalized_sha(existing) == normalized_sha(data):
                action = Action("noop", rel, kind, "already up to date")
            else:
                action = self._resolve_difference(rel, template_rel, existing, data, kind, category)
        self.actions.append(action)
        self._record(rel, template_rel, data, source_sha)

    # ------------------------------------------------------------------ file sets
    def _render_agent(self, rel: str, data: bytes, options: Dict[str, Any]) -> bytes:
        if self.agent_renderer is None:
            return data
        text = _decode(data)
        if text is None:
            self.warnings.append("%s is not UTF-8: installed without agent rendering" % rel)
            return data
        try:
            rendered = self.agent_renderer(text, self.harness, dict(options))
        except Exception as error:
            raise WfError("render_agents failed for %s: %s: %s" % (rel, type(error).__name__, error)) from error
        if not isinstance(rendered, str):
            raise WfError("render_agents returned %s for %s instead of text" % (type(rendered).__name__, rel))
        return rendered.encode("utf-8")

    def _plan_template_files(self) -> Set[str]:
        self.agent_renderer, problem = load_agent_renderer()
        wants_agent_options = self.harness != "local" or bool(self.models or self.efforts)
        if self.agent_renderer is None and problem and (wants_agent_options or self.with_hooks):
            self.warnings.append(problem)
        if self.with_hooks and self.harness == "local":
            self.notes.append("agent-scoped hooks need --harness copilot: only the repo-level hooks file is written")
        options = {
            "skills_dir": self.layout.skills, "with_hooks": self.with_hooks and self.harness != "local", "models": self.models,
            "model_policy": self.policy, "reasoning_effort": self.efforts,
        }
        planned: Set[str] = set()
        for entry in self.source.installable():
            template_rel = entry["path"]
            data = render_bytes(template_rel, self.source.read(template_rel), self.layout)
            if entry["role"] == "agent":
                data = self._render_agent(template_rel, data, options)
            rel = installed_path(template_rel, self.layout)
            category = template_rel.split("/", 1)[0]
            self._plan_file(rel, template_rel, data, entry["role"], entry["sha256"], category)
            planned.add(rel)
        if self.with_docs:
            for entry in self.source.docs():
                template_rel = entry["path"]
                data = render_bytes(template_rel, self.source.read(template_rel), self.layout)
                rel = DOCS_DIR + "/" + template_rel
                self._plan_file(rel, template_rel, data, "doc", entry["sha256"], None)
                planned.add(rel)
        if self.with_hooks:
            writer, problem = load_hooks_writer()
            if writer is None:
                self.warnings.append("--with-hooks: %s; no hooks file written" % problem)
            else:
                try:
                    text = writer(self.layout.skills)
                except Exception as error:
                    raise WfError("hooks_config_text failed: %s: %s" % (type(error).__name__, error)) from error
                self._plan_file(HOOKS_FILE, None, text.encode("utf-8"), "hook", None, None)
                planned.add(HOOKS_FILE)
        return planned

    # ------------------------------------------------------------------ obsolete files
    def _obsolete_files(self, installed_base: str) -> List[str]:
        base = dest_path(self.target, installed_base)
        if base.is_file():
            return [installed_base]
        found: List[str] = []
        if base.is_dir():
            for current, dirnames, filenames in os.walk(str(base), followlinks=False):
                dirnames[:] = sorted(name for name in dirnames if not is_link_like(os.path.join(current, name)))
                for filename in sorted(filenames):
                    full = Path(current) / filename
                    if not is_link_like(full):
                        found.append(full.relative_to(self.target).as_posix())
        return found

    def _plan_obsolete(self, current: Set[str]) -> None:
        legacy_found = bool(self.legacy and self.legacy.get("found"))
        skills_prior = self.state is not None or bool(((self.legacy or {}).get("categories") or {}).get("skills", {}).get("found"))
        any_prior = self.state is not None or legacy_found
        for entry in self.source.obsolete():
            template_rel = entry["path"]
            since = entry.get("since")
            reason = str(entry.get("reason") or "")
            note = "obsolete since %s%s" % (since, ": " + reason if reason else "")
            if entry.get("kind", "skill") == "doc":
                if any_prior and (self.target / template_rel).is_file():
                    self.actions.append(Action("keep-obsolete", guard_destination(template_rel), "doc", note + " (report only, never removed)"))
                continue
            if not skills_prior:
                continue
            installed_base = guard_destination(installed_path(template_rel, self.layout))
            for rel in self._obsolete_files(installed_base):
                if rel in current:
                    continue
                self._plan_obsolete_file(rel, note)

    def _plan_obsolete_file(self, rel: str, note: str) -> None:
        data = dest_path(self.target, rel).read_bytes()
        digest = normalized_sha(data)
        recorded = self.state["files"].get(rel) if self.state is not None else None
        known, pristine = True, True
        exact = bool((self.legacy or {}).get("exact"))
        if recorded is not None:
            pristine = digest == recorded["sha256"]
        else:
            template_rel = template_path(rel, self.layout)
            if template_rel is not None and self.index is not None and self.index.pristine_match(template_rel, digest) is not None:
                pristine = True
            elif exact and template_rel is not None and any(template_rel in self.source.known_files(version) for version in self.index.versions()):  # type: ignore[union-attr]
                pristine = False  # a known file of the detected version with other content: modified by the user
            else:
                known = False  # unknown file or unknown version: removed with a backup
        kind = kind_of(rel, self.layout)
        if known and not pristine:
            self.actions.append(Action("keep-obsolete", rel, kind, note + "; modified locally, kept"))
            return
        suffix = "" if known else " (not a known file; backup kept)"
        self.actions.append(Action("remove-obsolete", rel, kind, note + suffix, old_raw_sha=sha256_bytes(data)))
        self.removed.add(rel)

    # ------------------------------------------------------------------ context, reports, blocks
    def _plan_context(self) -> None:
        context = guard_destination(self.layout.context)
        self._check_parents(context)
        dest = dest_path(self.target, context)
        if dest.exists() and not dest.is_file():
            raise WfError("%s exists but is not a regular file; choose another --context-file or move it away" % context)
        if dest.exists():
            self.actions.append(Action("context-skip", context, "context", "exists; the project context is never overwritten"))
            return
        layout = self.layout

        def build(discovery: Optional[Dict[str, Any]]) -> bytes:
            return render_context(discovery or {}, layout).replace("\r\n", "\n").encode("utf-8")

        self.actions.append(Action("context-create", context, "context", "draft written once from the discovery",
                                   content=build(self.discovery), generator=lambda plan: build(plan.discovery)))

    def _check_parents(self, rel: str) -> None:
        """A path whose parent folder is really a file cannot be written: say so before anything is planned."""
        parts = rel.split("/")[:-1]
        for count in range(1, len(parts) + 1):
            folder = dest_path(self.target, "/".join(parts[:count]))
            if folder.exists() and not folder.is_dir():
                raise WfError("%s is a file, not a folder: cannot install %s below it (check the --*-dir options)" % ("/".join(parts[:count]), rel))

    def _plan_discovery_file(self) -> None:
        dest = dest_path(self.target, DISCOVERY_FILE)
        if dest.exists():
            self.actions.append(Action("noop", DISCOVERY_FILE, "report", "written once at the first adoption"))
        else:
            self.actions.append(Action("add", DISCOVERY_FILE, "report", "discovery facts of the first adoption", content=b"",
                                       generator=lambda plan: dumps_json(plan.discovery or {})))

    def _plan_report(self, state_changed: bool) -> None:
        """The human-readable report of this operation, written only when the operation changes something."""
        rel = REPORT_FILE if self.operation == "adopt" else UPGRADE_REPORT_FILE
        dest = dest_path(self.target, rel)
        if dest.exists() and not dest.is_file():
            raise WfError("%s exists but is not a regular file; move it away first" % rel)
        if not (state_changed or any(item.mutates for item in self.actions)):
            if dest.exists():
                self.actions.append(Action("noop", rel, "report", "nothing changed: the last report stays"))
            return

        def build(plan: Plan) -> bytes:
            return render_report(plan.to_dict(), plan.discovery).encode("utf-8")

        if dest.exists():
            self.actions.append(Action("report-update", rel, "report", "report of this %s (the previous one stays in the backup)" % self.operation,
                                       content=b"", generator=build, old_raw_sha=sha256_bytes(dest.read_bytes())))
        else:
            self.actions.append(Action("add", rel, "report", "%s report" % ("adoption" if self.operation == "adopt" else "upgrade"),
                                       content=b"", generator=build))

    def _drop_managed_from_protected(self) -> None:
        """A folder the method installs into is not a protected project path, whatever ``.gitignore`` says."""
        if not self.discovery:
            return
        managed = [self.layout.agents, self.layout.instructions, self.layout.skills, self.layout.context, STATE_DIR]
        self.discovery["protected_paths"] = [
            item for item in self.discovery.get("protected_paths", [])
            if not any(path == item.rstrip("/") or path.startswith(item.rstrip("/") + "/") for path in managed)
        ]

    def _target_rel(self, value: str) -> str:
        path = Path(value)
        if path.is_absolute():
            try:
                return path.resolve().relative_to(self.target).as_posix()
            except ValueError:
                raise WfError("--link-instructions %s is outside the target folder" % value) from None
        return safe_rel(value.replace("\\", "/"), "--link-instructions path")

    def _plan_link_block(self, rel: str) -> None:
        rel = guard_destination(rel)
        if rel.startswith(STATE_DIR + "/") or rel in self.records:
            raise WfError("--link-instructions cannot target %s: it is a file managed by the method" % rel)
        dest = dest_path(self.target, rel)
        if not dest.is_file():
            self.warnings.append("--link-instructions %s: the file does not exist; nothing was created" % rel)
            return
        data = dest.read_bytes()
        text = _decode(data)
        if text is None:
            self.warnings.append("--link-instructions %s: not UTF-8 text; link it by hand" % rel)
            return
        try:
            updated = upsert_block(text, BLOCK_BEGIN, BLOCK_END, _link_lines(self.layout))
        except WfError as error:
            self.warnings.append("%s: %s" % (rel, error))
            return
        self.blocks.add(rel)
        if updated == text:
            self.actions.append(Action("noop", rel, "block", "managed block is up to date"))
        else:
            reason = "refresh the managed pointer block" if has_block(text, BLOCK_BEGIN, BLOCK_END) else "append a managed pointer block (rest of the file untouched)"
            self.actions.append(Action("block-update", rel, "block", reason, content=updated.encode("utf-8"), old_raw_sha=sha256_bytes(data)))

    def _plan_gitignore(self) -> None:
        dest = dest_path(self.target, ".gitignore")
        if not dest.is_file():
            return
        data = dest.read_bytes()
        text = _decode(data)
        if text is None:
            return
        if has_block(text, GITIGNORE_BEGIN, GITIGNORE_END):
            updated = upsert_block(text, GITIGNORE_BEGIN, GITIGNORE_END, [GITIGNORE_LINE])
            self.blocks.add(".gitignore")
            if updated == text:
                self.actions.append(Action("noop", ".gitignore", "block", "managed block is up to date"))
            else:
                self.actions.append(Action("block-update", ".gitignore", "block", "refresh the managed block", content=updated.encode("utf-8"),
                                           old_raw_sha=sha256_bytes(data)))
            return
        if _ignored_lines(text) & COVERING_IGNORES:
            self.actions.append(Action("noop", ".gitignore", "block", "the backups are already ignored"))
            return
        updated = upsert_block(text, GITIGNORE_BEGIN, GITIGNORE_END, [GITIGNORE_LINE])
        self.blocks.add(".gitignore")
        self.actions.append(Action("block-update", ".gitignore", "block", "ignore %s (managed block)" % GITIGNORE_LINE,
                                   content=updated.encode("utf-8"), old_raw_sha=sha256_bytes(data)))

    def _plan_blocks(self) -> None:
        wanted = [self._target_rel(item) for item in self.opts.link_instructions]
        persisted = [item for item in (self.state or {}).get("blocks", []) if isinstance(item, str) and item != ".gitignore"]
        for rel in sorted(set(wanted) | set(persisted)):
            if rel in persisted and rel not in wanted and not (self.target / rel).is_file():
                self.warnings.append("%s no longer exists: its managed block cannot be refreshed" % rel)
                self.blocks.add(rel)
                continue
            self._plan_link_block(rel)
        self._plan_gitignore()

    # ------------------------------------------------------------------ state
    def _carry_over(self) -> None:
        if self.state is None:
            return
        manifest_sources = set(self.source.entries)
        for rel, record in self.state["files"].items():
            if rel in self.records or rel in self.removed:
                continue
            self.records[rel] = record
            content = self.base_store.get(rel)
            if content is not None and normalized_sha(content) == record["sha256"]:
                self.base_entries[rel] = content
            source = record.get("source")
            if source and source not in manifest_sources:
                self.notes.append("%s is no longer part of the template; it stays installed (and managed)" % rel)

    def _state_core(self) -> Dict[str, Any]:
        return {
            "schema": 1,
            "method_version": self.source.version,
            "layout": self.layout.to_dict(),
            "harness": self.harness,
            "options": self._effective_options(),
            "files": {rel: self.records[rel] for rel in sorted(self.records)},
            "blocks": sorted(self.blocks),
        }

    def _state_changed(self, core: Dict[str, Any]) -> bool:
        if self.state is None:
            return True
        old = {key: self.state.get(key) for key in core}
        old["options"] = {key: (self.state.get("options") or {}).get(key) for key in core["options"]}
        if old != core:
            return True
        return not self.base_store.available or any(self.base_store.get(rel) is None for rel in self.records if rel in self.base_entries)

    # ------------------------------------------------------------------ run
    def run(self) -> Plan:
        try:
            return self._run()
        finally:
            self.base_store.close()
            self.source.close()

    def _run(self) -> Plan:
        self._resolve()
        first_adoption = self.operation == "adopt" and self.state is None
        if first_adoption:
            self.discovery = discover(self.target)
            self._drop_managed_from_protected()
            self.warnings.extend(item for item in self.discovery.get("warnings", []) if item not in self.warnings)
        current = self._plan_template_files()
        self._plan_obsolete(current)
        if first_adoption:
            self._plan_context()
            self._plan_discovery_file()
        self._plan_blocks()
        self._carry_over()
        core = self._state_core()
        changed = self._state_changed(core)
        self._plan_report(changed)
        if changed:
            reason = "record the install (install.json) and its base archive (base.zip)"
            self.actions.append(Action("state-write", STATE_FILE, "state", reason))
        artifacts = scan_artifacts(self.target)
        for action in self.actions:
            if action.action == "conflict-new":
                self.findings.append("conflict: %s was kept; review %s" % (action.path, action.dest))
        invalid = [item for item in artifacts if item.valid is False]
        if invalid:
            self.findings.append("%d in-flight artifact(s) do not validate (legacy/invalid); they are left untouched: %s" % (
                len(invalid), ", ".join(item.path for item in invalid[:3]) + (" ..." if len(invalid) > 3 else "")))
        probes = [{"command": command, "status": "not-run"} for command in self.opts.probes] if self.operation == "adopt" else []
        plan = Plan(
            operation=self.operation, target=self.target, layout=self.layout, options=self._effective_options(),
            source_version=self.source.version, source_path=self.source.root, harness=self.harness,
            actions=self.actions, state=self.state, new_state=core, base_entries=self.base_entries,
            legacy=self.legacy, artifacts=artifacts, discovery=self.discovery, probes=probes,
            findings=self.findings, warnings=self.warnings, notes=self.notes, state_changed=changed,
            from_version=(self.state or {}).get("method_version") or ((self.legacy or {}).get("label") if self.legacy and self.legacy.get("found") else None),
        )
        return plan


def _open_source(source: Any) -> Source:
    return source if isinstance(source, Source) else load_source(source)


def _open_target(target: Any) -> Path:
    path = Path(target).resolve()
    if not path.is_dir():
        raise WfError("target folder not found: %s" % target)
    return path


def plan_adopt(source: Any, target: Any, options: Any = None) -> Plan:
    """Plan the adoption of the method in ``target`` (also safe to repeat: a second run plans only ``noop`` actions)."""
    src, root = _open_source(source), _open_target(target)
    check_target(src, root)
    return _Planner("adopt", src, root, coerce_options(options)).run()


def plan_upgrade(source: Any, target: Any, options: Any = None) -> Plan:
    """Plan the upgrade of an installed (or legacy) method in ``target`` to ``source``."""
    src, root = _open_source(source), _open_target(target)
    check_target(src, root)
    return _Planner("upgrade", src, root, coerce_options(options)).run()


# --------------------------------------------------------------------------- uninstall

def plan_uninstall(target: Any) -> Plan:
    """Plan the removal of every unmodified managed file and block; modified files, data and backups stay."""
    root = _open_target(target)
    state = load_state(root)
    if state is None:
        raise WfError("not installed by agent-workflow: %s does not exist (nothing to uninstall)" % STATE_FILE)
    layout = state_layout(state)
    plan = Plan(operation="uninstall", target=root, layout=layout, options=dict(state.get("options") or {}),
                source_version=None, harness=state.get("harness", "local"), state=state, from_version=state.get("method_version"))
    for rel in sorted(state["files"]):
        record = state["files"][rel]
        guard_destination(rel)
        dest = dest_path(root, rel)
        kind = kind_of(rel, layout)
        if not dest.exists():
            plan.actions.append(Action("noop", rel, kind, "already missing"))
        elif not dest.is_file():
            plan.actions.append(Action("keep-modified", rel, kind, "not a regular file: kept"))
        else:
            data = dest.read_bytes()
            if normalized_sha(data) == record["sha256"]:
                plan.actions.append(Action("remove", rel, kind, "unmodified managed file", old_raw_sha=sha256_bytes(data)))
            else:
                plan.actions.append(Action("keep-modified", rel, kind, "modified since the install: kept (delete it by hand if unwanted)"))
    for rel in sorted(item for item in state.get("blocks", []) if isinstance(item, str)):
        rel = guard_destination(rel)
        dest = dest_path(root, rel)
        if not dest.is_file():
            continue
        data = dest.read_bytes()
        text = _decode(data)
        begin, end = (GITIGNORE_BEGIN, GITIGNORE_END) if rel == ".gitignore" else (BLOCK_BEGIN, BLOCK_END)
        if text is None or not has_block(text, begin, end):
            continue
        updated, _ = remove_block(text, begin, end)
        plan.actions.append(Action("block-remove", rel, "block", "remove the managed block (rest of the file untouched)",
                                   content=updated.encode("utf-8"), old_raw_sha=sha256_bytes(data)))
    for rel in (BASE_FILE, STATE_FILE):
        dest = dest_path(root, rel)
        if dest.is_file():
            plan.actions.append(Action("remove", rel, "state", "install state", old_raw_sha=sha256_bytes(dest.read_bytes())))
    plan.artifacts = scan_artifacts(root)
    kept = [item.path for item in plan.actions if item.action == "keep-modified"]
    if kept:
        plan.notes.append("%d modified file(s) were kept; backups, project context and %s are never removed" % (len(kept), WORKFLOW_DIR))
    return plan
