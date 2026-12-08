"""Source template, install state, base archive and legacy-version knowledge (standard library only)."""
from __future__ import annotations

import io
import json
import zipfile
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from wflib.common import (
    WfError,
    normalized_sha256_bytes,
    sha256_bytes,
)
from wflib.inst_fs import dest_path, is_link_like, read_limited, safe_rel
from wflib.inst_model import BASE_FILE, DOCS_DIR, HARNESSES, HOOKS_FILE, STATE_FILE, STATE_SCHEMA, Options
from wflib.layout import (
    CANDIDATE_DIRS,
    CATEGORIES,
    CONTEXT_NAME,
    GITHUB,
    Layout,
    custom_layout,
    get_layout,
    installed_path,
    render_bytes,
    template_path,
)
from wflib.manifest import (
    INSTALL_ROLES,
    KNOWN_VERSIONS_PATH,
    MANIFEST_NAME,
    is_text_path,
    load_manifest,
    read_version,
)

MAX_ARCHIVE_ENTRY = 20 * 1024 * 1024
EXACT_RATIO = 0.8
# Marker file (relative to the category directory) that proves a legacy install of that category.
LEGACY_MARKERS = {
    "skills": "agent-workflow/SKILL.md",
    "agents": "executor.agent.md",
    "instructions": "create-prompt.instructions.md",
}
_HEX = frozenset("0123456789abcdef")


def is_hex_digest(value: Any) -> bool:
    return isinstance(value, str) and len(value) == 64 and set(value) <= _HEX


def normalized_sha(data: bytes) -> str:
    return normalized_sha256_bytes(data)


# --------------------------------------------------------------------------- source template

class Source:
    """A template checkout (``MANIFEST.json`` + ``VERSION`` + the method folders) used as installation source."""

    def __init__(self, root: Path, manifest: Dict[str, Any], known: Dict[str, Any]) -> None:
        self.root = root
        self.manifest = manifest
        self.version: str = manifest["method_version"]
        self.known = known
        self.entries: Dict[str, Dict[str, Any]] = {entry["path"]: entry for entry in manifest["files"]}
        self._archives: Dict[str, Optional[zipfile.ZipFile]] = {}

    def installable(self) -> List[Dict[str, Any]]:
        return [self.entries[path] for path in sorted(self.entries) if self.entries[path].get("install") and self.entries[path]["role"] in INSTALL_ROLES]

    def docs(self) -> List[Dict[str, Any]]:
        return [self.entries[path] for path in sorted(self.entries) if self.entries[path]["role"] == "doc"]

    def obsolete(self) -> List[Dict[str, Any]]:
        return [dict(entry) for entry in self.manifest.get("obsolete", [])]

    def read(self, rel: str) -> bytes:
        """Bytes of a manifest file; ``WfError`` when it is not listed or differs from the manifest (stale manifest)."""
        entry = self.entries.get(rel)
        if entry is None:
            raise WfError("%s is not listed in %s" % (rel, MANIFEST_NAME))
        data = dest_path(self.root, rel).read_bytes()
        digest = sha256_bytes(data) if entry.get("binary") or not is_text_path(rel) else normalized_sha(data)
        if digest != entry["sha256"]:
            raise WfError(
                "%s differs from %s (stale manifest); run `wf manifest --write` in the template first" % (rel, MANIFEST_NAME))
        return data

    # known (legacy) versions
    def known_versions(self) -> Dict[str, Dict[str, Any]]:
        versions = self.known.get("versions") if isinstance(self.known, dict) else None
        return versions if isinstance(versions, dict) else {}

    def known_files(self, version: str) -> Dict[str, str]:
        files = (self.known_versions().get(version) or {}).get("files")
        if not isinstance(files, dict):
            return {}
        return {path: digest for path, digest in files.items() if isinstance(path, str) and is_hex_digest(digest)}

    def signatures(self) -> List[Dict[str, Any]]:
        signatures = self.known.get("signatures") if isinstance(self.known, dict) else None
        return [item for item in signatures if isinstance(item, dict)] if isinstance(signatures, list) else []

    def _archive(self, version: str) -> Optional[zipfile.ZipFile]:
        if version not in self._archives:
            archive = None
            name = (self.known_versions().get(version) or {}).get("archive")
            if isinstance(name, str) and name and "/" not in name and "\\" not in name and name not in (".", ".."):
                path = self.root / "history" / name
                if path.is_file() and not is_link_like(path):
                    try:
                        archive = zipfile.ZipFile(str(path))
                    except (OSError, zipfile.BadZipFile):
                        archive = None
            self._archives[version] = archive
        return self._archives[version]

    def legacy_content(self, version: str, template_rel: str) -> Optional[bytes]:
        """Pristine bytes of a file of an old version (from its archive), verified against the known hash."""
        archive = self._archive(version)
        expected = self.known_files(version).get(template_rel)
        if archive is None or expected is None:
            return None
        try:
            info = archive.getinfo(template_rel)
            if info.file_size > MAX_ARCHIVE_ENTRY:
                return None
            data = archive.read(info)
        except (KeyError, OSError, zipfile.BadZipFile, RuntimeError):
            return None
        return data if normalized_sha(data) == expected else None

    def close(self) -> None:
        for archive in self._archives.values():
            if archive is not None:
                archive.close()
        self._archives.clear()


def is_template_root(path: Path) -> bool:
    return (path / MANIFEST_NAME).is_file() and (path / "VERSION").is_file() and (path / "skills").is_dir()


def default_source() -> Optional[Path]:
    """Nearest ancestor of this skill that holds ``MANIFEST.json``, ``VERSION`` and the skills folder."""
    skill_dir = Path(__file__).resolve().parent.parent
    for candidate in [skill_dir] + list(skill_dir.parents):
        if is_template_root(candidate):
            return candidate
    return None


def _clean_known(data: Any) -> Dict[str, Any]:
    if not isinstance(data, dict):
        raise WfError("%s must be a JSON object" % KNOWN_VERSIONS_PATH)
    return data


def load_source(path: Any = None) -> Source:
    root = Path(path).resolve() if path is not None else default_source()
    if root is None:
        raise WfError("no template folder found next to this tool: pass --source DIR (a folder with MANIFEST.json, VERSION and the skills folder)")
    if not root.is_dir() or not is_template_root(root):
        raise WfError("%s is not a template checkout (needs MANIFEST.json, VERSION and the skills folder); pass --source DIR" % root)
    manifest = load_manifest(root)
    version = read_version(root)
    if manifest["method_version"] != version:
        raise WfError("%s is stale: method_version %s but VERSION is %s; run `wf manifest --write` in the template" % (
            MANIFEST_NAME, manifest["method_version"], version))
    known: Dict[str, Any] = {}
    known_path = root / KNOWN_VERSIONS_PATH
    if known_path.is_file():
        try:
            known = _clean_known(json.loads(known_path.read_text(encoding="utf-8-sig")))
        except (OSError, ValueError) as error:
            raise WfError("%s is not readable JSON: %s" % (KNOWN_VERSIONS_PATH, error)) from error
    return Source(root, manifest, known)


def check_target(source: Source, target: Path) -> None:
    """Refuse to install a template into itself (or into a folder inside it)."""
    source_root, target_root = source.root.resolve(), target.resolve()
    if target_root == source_root or source_root in target_root.parents:
        raise WfError("the target %s is the template itself or inside it (%s); choose the project folder as --target" % (target_root, source_root))


# --------------------------------------------------------------------------- install state

def state_file(target: Path) -> Path:
    return dest_path(target, STATE_FILE)


def is_managed_path(rel: str, layout: Layout) -> bool:
    """Paths the engine may install: the layout directories, the docs folder and the hooks file (never the context)."""
    if rel == layout.context:
        return False
    if rel.startswith(DOCS_DIR + "/") or rel == HOOKS_FILE:
        return True
    return template_path(rel, layout) is not None


def validate_state(data: Any) -> Dict[str, Any]:
    if not isinstance(data, dict):
        raise WfError("%s must be a JSON object" % STATE_FILE)
    if data.get("schema") != STATE_SCHEMA:
        raise WfError("%s has an unsupported schema %r (this tool understands %d)" % (STATE_FILE, data.get("schema"), STATE_SCHEMA))
    try:
        layout = Layout.from_dict(data.get("layout"))
    except ValueError as error:
        raise WfError("%s: invalid layout: %s" % (STATE_FILE, error)) from error
    files = data.get("files")
    if not isinstance(files, dict):
        raise WfError("%s: 'files' must be an object" % STATE_FILE)
    for path, info in files.items():
        rel = safe_rel(path, "%s file path" % STATE_FILE)
        if not is_managed_path(rel, layout):
            raise WfError("%s lists %s, which is outside the managed folders; refusing to trust it" % (STATE_FILE, rel))
        if not isinstance(info, dict) or not is_hex_digest(info.get("sha256")):
            raise WfError("%s: files[%r] needs a sha256 digest" % (STATE_FILE, path))
    data.setdefault("harness", "local")
    if data["harness"] not in HARNESSES:
        raise WfError("%s: unknown harness %r" % (STATE_FILE, data["harness"]))
    if not isinstance(data.setdefault("options", {}), dict):
        raise WfError("%s: 'options' must be an object" % STATE_FILE)
    if not isinstance(data.setdefault("history", []), list):
        raise WfError("%s: 'history' must be a list" % STATE_FILE)
    if not isinstance(data.setdefault("blocks", []), list):
        raise WfError("%s: 'blocks' must be a list" % STATE_FILE)
    return data


def load_state(target: Any) -> Optional[Dict[str, Any]]:
    """The validated ``.agent-workflow/install.json`` of ``target`` or ``None``; ``WfError`` when it is unreadable."""
    path = state_file(Path(target).resolve())
    if not path.is_file():
        return None
    try:
        data = json.loads(path.read_text(encoding="utf-8-sig"))
    except (OSError, ValueError) as error:
        raise WfError("%s is not readable JSON: %s" % (STATE_FILE, error)) from error
    return validate_state(data)


def state_layout(state: Dict[str, Any]) -> Layout:
    return Layout.from_dict(state["layout"])


def dumps_json(data: Any) -> bytes:
    return (json.dumps(data, indent=2, ensure_ascii=False) + "\n").encode("utf-8")


# --------------------------------------------------------------------------- base archive

def build_base_zip(entries: Dict[str, bytes]) -> bytes:
    """Deterministic archive of the shipped (rendered) content, keyed by installed path."""
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        for name in sorted(entries):
            info = zipfile.ZipInfo(name, date_time=(1980, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = 0o644 << 16
            archive.writestr(info, entries[name])
    return buffer.getvalue()


class BaseStore:
    """Read access to ``.agent-workflow/base.zip`` (the content shipped by the previous install)."""

    def __init__(self, target: Path) -> None:
        self._archive: Optional[zipfile.ZipFile] = None
        try:
            path = dest_path(target, BASE_FILE)
        except WfError:
            return
        if path.is_file():
            try:
                self._archive = zipfile.ZipFile(str(path))
            except (OSError, zipfile.BadZipFile):
                self._archive = None

    @property
    def available(self) -> bool:
        return self._archive is not None

    def get(self, rel: str) -> Optional[bytes]:
        if self._archive is None:
            return None
        try:
            info = self._archive.getinfo(rel)
            if info.file_size > MAX_ARCHIVE_ENTRY:
                return None
            return self._archive.read(info)
        except (KeyError, OSError, zipfile.BadZipFile, RuntimeError):
            return None

    def names(self) -> List[str]:
        return sorted(self._archive.namelist()) if self._archive is not None else []

    def close(self) -> None:
        if self._archive is not None:
            self._archive.close()
            self._archive = None


# --------------------------------------------------------------------------- legacy knowledge

def _common_lines(first: bytes, second: bytes) -> int:
    return len(set(normalized_text_lines(first)) & set(normalized_text_lines(second)))


def normalized_text_lines(data: bytes) -> List[str]:
    return data.replace(b"\r\n", b"\n").replace(b"\r", b"\n").decode("utf-8", errors="replace").split("\n")


class LegacyIndex:
    """Matches installed files against the pristine files of known older versions (raw or layout-rendered)."""

    def __init__(self, source: Source, layout: Layout) -> None:
        self.source = source
        self.layout = layout

    def versions(self) -> List[str]:
        return sorted(self.source.known_versions(), reverse=True)

    def pristine_match(self, template_rel: str, digest: str, only: Optional[str] = None) -> Optional[Tuple[str, Optional[bytes]]]:
        """``(version, pristine bytes)`` when ``digest`` is the hash of the raw or the rendered known file."""
        for version in ([only] if only else self.versions()):
            expected = self.source.known_files(version).get(template_rel)
            if expected is None:
                continue
            content = self.source.legacy_content(version, template_rel)
            if digest == expected:
                return version, content
            if content is not None and not self.layout.is_identity:
                rendered = render_bytes(template_rel, content, self.layout)
                if normalized_sha(rendered) == digest:
                    return version, rendered
        return None

    def base_for(self, version: str, template_rel: str, installed: bytes) -> Optional[bytes]:
        """Known-version content closest to a modified installed file (raw copy or layout-rendered copy)."""
        content = self.source.legacy_content(version, template_rel)
        if content is None:
            return None
        rendered = render_bytes(template_rel, content, self.layout)
        if rendered == content:
            return content
        return rendered if _common_lines(installed, rendered) >= _common_lines(installed, content) else content


def _marker_hits(target: Path, category: str) -> List[str]:
    hits = []
    for candidate in CANDIDATE_DIRS[category]:
        marker = target / (candidate + "/" + LEGACY_MARKERS[category])
        if marker.is_file() and not is_link_like(marker):
            hits.append(candidate)
    return hits


def _detect_layout(target: Path, found: Dict[str, Optional[str]]) -> Layout:
    parents = [value.rsplit("/", 1)[0] if "/" in value else "" for value in found.values() if value]
    default_parent = parents[0] if parents else ""

    def pick(category: str) -> str:
        if found.get(category):
            return found[category]  # type: ignore[return-value]
        return (default_parent + "/" if default_parent else "") + category

    github_ctx = ".github/" + CONTEXT_NAME
    if (target / github_ctx).is_file():
        context = github_ctx
    elif (target / CONTEXT_NAME).is_file():
        context = CONTEXT_NAME
    else:
        context = github_ctx if default_parent == ".github" else CONTEXT_NAME
    return Layout(pick("agents"), pick("instructions"), pick("skills"), context)


def _signature_matches(signature: Dict[str, Any], target: Path, layout: Layout) -> bool:
    conditions = signature.get("all_of")
    if not isinstance(conditions, list) or not conditions:
        return False
    for condition in conditions:
        if not isinstance(condition, dict):
            return False
        if "exists" in condition:
            if not (target / installed_path(str(condition["exists"]), layout)).exists():
                return False
        elif "missing" in condition:
            if (target / installed_path(str(condition["missing"]), layout)).exists():
                return False
        elif "contains" in condition:
            spec = condition["contains"]
            if not isinstance(spec, dict):
                return False
            text = read_limited(target / installed_path(str(spec.get("path", "")), layout), 1024 * 1024)
            if str(spec.get("text", "")) not in text:
                return False
        else:
            return False
    return True


def detect_legacy(target: Path, source: Source, layout_hint: Optional[Layout] = None) -> Dict[str, Any]:
    """Look for an install of the method that has no state file (any version, template/.github/.claude layouts).

    With ``layout_hint`` only the directories of that layout are probed.
    """
    found: Dict[str, Optional[str]] = {}
    warnings: List[str] = []
    for category in CATEGORIES:
        if layout_hint is not None:
            directory = layout_hint.dir_of(category)
            marker = target / (directory + "/" + LEGACY_MARKERS[category])
            found[category] = directory if marker.is_file() and not is_link_like(marker) else None
            continue
        hits = _marker_hits(target, category)
        found[category] = hits[0] if hits else None
        if len(hits) > 1:
            warnings.append("%s found in several places (%s); using %s" % (category, ", ".join(hits), hits[0]))
    categories = {category: {"dir": found[category], "found": found[category] is not None} for category in CATEGORIES}
    if not any(found.values()):
        return {"found": False, "categories": categories, "layout": None, "layout_name": None, "version": None, "label": None,
                "exact": False, "pristine": 0, "modified": 0, "missing": 0, "total": 0, "warnings": warnings}
    layout = layout_hint or _detect_layout(target, found)
    index = LegacyIndex(source, layout)
    best: Optional[Dict[str, Any]] = None
    for version in index.versions():
        files = {path: digest for path, digest in source.known_files(version).items() if path.split("/", 1)[0] in CATEGORIES}
        pristine = modified = missing = 0
        for template_rel in sorted(files):
            installed = target / installed_path(template_rel, layout)
            if not installed.is_file():
                missing += 1
                continue
            digest = normalized_sha(installed.read_bytes())
            match = index.pristine_match(template_rel, digest, only=version)
            if match is not None:
                pristine += 1
            else:
                modified += 1
        total = len(files)
        ratio = pristine / total if total else 0.0
        candidate = {"version": version, "pristine": pristine, "modified": modified, "missing": missing, "total": total, "ratio": ratio}
        if best is None or ratio > best["ratio"]:
            best = candidate
    result = {
        "found": True, "categories": categories, "layout": layout.to_dict(), "layout_name": layout.name, "version": None,
        "label": "unknown", "exact": False, "pristine": 0, "modified": 0, "missing": 0, "total": 0, "warnings": warnings,
    }
    if best is not None:
        for key in ("pristine", "modified", "missing", "total"):
            result[key] = best[key]
        if best["ratio"] >= EXACT_RATIO:
            result.update(version=best["version"], label=best["version"], exact=True)
    if not result["exact"]:
        for signature in source.signatures():
            if _signature_matches(signature, target, layout):
                label = str(signature.get("label") or signature.get("version") or "unknown")
                result.update(version=signature.get("version"), label=label + " (approx.)")
                break
    return result


def owned_categories(legacy: Optional[Dict[str, Any]]) -> Dict[str, bool]:
    categories = (legacy or {}).get("categories") or {}
    return {category: bool((categories.get(category) or {}).get("found")) for category in CATEGORIES}


# --------------------------------------------------------------------------- requested layout

_OPTION_NAMES = {
    "layout.agents": "--agents-dir", "layout.instructions": "--instructions-dir",
    "layout.skills": "--skills-dir", "layout.context": "--context-file",
}


def requested_layout(options: Options, fallback: Optional[Layout] = None) -> Optional[Layout]:
    """The layout asked for with ``--layout`` and/or the custom location options; ``None`` when none was given.

    Custom locations replace only what was named: the rest comes from the ``--layout`` preset, else from
    ``fallback`` (for example the layout of an earlier install), else from the default (``github``) layout.
    """
    preset: Optional[Layout] = None
    if options.layout:
        try:
            preset = get_layout(options.layout)
        except ValueError as error:
            raise WfError(str(error)) from error
    custom = options.custom_dirs()
    if not custom:
        return preset
    try:
        return custom_layout(preset or fallback or GITHUB, **custom)
    except ValueError as error:
        text = str(error)
        for name, option in _OPTION_NAMES.items():
            text = text.replace(name, option)
        raise WfError("invalid custom layout: %s" % text) from error


def hinted_layout(target: Path, source: Source, options: Options) -> Optional[Layout]:
    """``requested_layout`` for a project without state file: custom locations start from an earlier install if one is found."""
    if not options.custom_dirs():
        return requested_layout(options)
    probe = detect_legacy(target, source)
    return requested_layout(options, Layout.from_dict(probe["layout"]) if probe["found"] else None)
