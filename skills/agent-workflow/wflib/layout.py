"""Install layouts and path-token rendering (standard library only, Python >= 3.9).

The template keeps its agents, instructions and skills at the repository root. A target project may keep
them elsewhere (for example below ``.github``). Installed text files are *rendered*: path tokens are
rewritten from the template layout to the target layout. Rendering is forward only (template -> layout),
idempotent and keeps every newline byte (CRLF and LF alike).

This module must stay free of literal path tokens (a category directory directly followed by a slash and a
name, or the bare context file name): installed copies of this file are rendered like any other text file.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, replace
from typing import Dict, List, Optional, Tuple

CATEGORIES: Tuple[str, ...] = ("agents", "instructions", "skills")
CONTEXT_NAME = "project-context" + ".md"
TEXT_RENDER_EXTENSIONS: Tuple[str, ...] = (".md", ".py", ".json", ".yml", ".yaml", ".txt")
RESERVED_TOP_LEVEL: Tuple[str, ...] = (".git", ".agent-workflow", "workflow_handoffs")

# Directories probed (in this order) when a legacy install has no state file.
CANDIDATE_DIRS: Dict[str, Tuple[str, ...]] = {
    "agents": ("agents", ".github/agents", ".claude/agents"),
    "instructions": ("instructions", ".github/instructions", ".claude/instructions"),
    "skills": ("skills", ".github/skills", ".claude/skills"),
}

# A path token is a category directory name that starts a path and is followed by a name character.
_TOKEN_RE = re.compile(r"(?<![A-Za-z0-9_./\\-])(skills|agents|instructions)/(?=[A-Za-z0-9_.*<{-])")
_CONTEXT_RE = re.compile(r"(?<![A-Za-z0-9_./\\-])project-context\.md(?![A-Za-z0-9_-]|\.[A-Za-z0-9])")
_BAD_COMPONENT_RE = re.compile(r'[<>:"|?*\x00-\x1f]')
_DRIVE_RE = re.compile(r"^[A-Za-z]:")


def clean_rel(value: object, what: str = "path") -> str:
    """Normalise a relative POSIX path (``\\`` accepted); ``ValueError`` when it is not a safe relative path."""
    if not isinstance(value, str) or not value.strip():
        raise ValueError("%s must be a non-empty relative path" % what)
    text = value.strip().replace("\\", "/")
    if text.startswith("/") or _DRIVE_RE.match(text):
        raise ValueError("%s must be relative to the project root: %r" % (what, value))
    parts: List[str] = []
    for part in text.split("/"):
        if part in ("", "."):
            continue
        if part == "..":
            raise ValueError("%s must not contain '..': %r" % (what, value))
        if _BAD_COMPONENT_RE.search(part) or part.endswith((".", " ")):
            raise ValueError("%s contains characters that are not allowed in a path: %r" % (what, value))
        parts.append(part)
    if not parts:
        raise ValueError("%s must be a non-empty relative path" % what)
    return "/".join(parts)


def _render(text: str, dirs: Dict[str, str], context: str) -> str:
    text = _TOKEN_RE.sub(lambda match: dirs[match.group(1)] + "/", text)
    if context != CONTEXT_NAME:
        text = _CONTEXT_RE.sub(lambda match: context, text)
    return text


@dataclass(frozen=True)
class Layout:
    """Where an install keeps its agents, instructions, skills and project context (POSIX, relative)."""

    agents: str = "agents"
    instructions: str = "instructions"
    skills: str = "skills"
    context: str = CONTEXT_NAME

    def __post_init__(self) -> None:
        for category in CATEGORIES:
            object.__setattr__(self, category, clean_rel(getattr(self, category), "layout." + category))
        object.__setattr__(self, "context", clean_rel(self.context, "layout.context"))
        self._validate()

    def _validate(self) -> None:
        dirs = self.dirs()
        for category, directory in dirs.items():
            if directory.split("/")[0].lower() in RESERVED_TOP_LEVEL:
                raise ValueError("layout.%s must not live inside %s" % (category, directory.split("/")[0]))
            if directory != category and directory.split("/")[0] in CATEGORIES:
                raise ValueError("layout.%s %r would be rewritten twice; pick another directory" % (category, directory))
        names = list(dirs.items())
        for index, (first_name, first) in enumerate(names):
            for second_name, second in names[index + 1:]:
                if first == second or first.startswith(second + "/") or second.startswith(first + "/"):
                    raise ValueError("layout.%s and layout.%s overlap (%s, %s)" % (first_name, second_name, first, second))
        for category, directory in dirs.items():
            if self.context == directory or self.context.startswith(directory + "/"):
                raise ValueError("layout.context %r must be outside layout.%s" % (self.context, category))
        if self.context.split("/")[0].lower() in RESERVED_TOP_LEVEL:
            raise ValueError("layout.context must not live inside %s" % self.context.split("/")[0])
        probe = " ".join(category + "/x" for category in CATEGORIES) + " " + CONTEXT_NAME
        once = _render(probe, dirs, self.context)
        if _render(once, dirs, self.context) != once:
            raise ValueError("layout %s is not stable under rendering" % (self.to_dict(),))

    def dirs(self) -> Dict[str, str]:
        return {category: getattr(self, category) for category in CATEGORIES}

    def dir_of(self, category: str) -> str:
        if category not in CATEGORIES:
            raise ValueError("unknown layout category %r" % (category,))
        return getattr(self, category)

    @property
    def name(self) -> str:
        for preset_name, preset in PRESETS.items():
            if preset == self:
                return preset_name
        return "custom"

    @property
    def is_identity(self) -> bool:
        return self == TEMPLATE

    def to_dict(self) -> Dict[str, str]:
        return {"agents": self.agents, "instructions": self.instructions, "skills": self.skills, "context": self.context}

    @classmethod
    def from_dict(cls, data: object) -> "Layout":
        if not isinstance(data, dict):
            raise ValueError("layout must be an object with agents, instructions, skills and context")
        missing = [key for key in (*CATEGORIES, "context") if key not in data]
        if missing:
            raise ValueError("layout lacks: " + ", ".join(missing))
        return cls(data["agents"], data["instructions"], data["skills"], data["context"])


TEMPLATE = Layout()
GITHUB = Layout(".github/agents", ".github/instructions", ".github/skills", ".github/" + CONTEXT_NAME)
PRESETS: Dict[str, Layout] = {"template": TEMPLATE, "github": GITHUB}


def get_layout(name: str) -> Layout:
    try:
        return PRESETS[name]
    except KeyError:
        raise ValueError("unknown layout %r (choose %s)" % (name, ", ".join(PRESETS))) from None


def custom_layout(
    base: Layout,
    agents: Optional[str] = None,
    instructions: Optional[str] = None,
    skills: Optional[str] = None,
    context: Optional[str] = None,
) -> Layout:
    """``base`` with the given locations replaced (``None`` keeps the base value); ``ValueError`` when invalid.

    This is how any AI tool's conventions are targeted: the result is a layout named ``custom`` unless it happens
    to equal a preset.
    """
    values = {"agents": agents, "instructions": instructions, "skills": skills, "context": context}
    changes = {key: value for key, value in values.items() if value is not None}
    return replace(base, **changes) if changes else base


def installed_path(template_rel: str, layout: Layout) -> str:
    """Where a template-relative path lives in an install that uses ``layout``."""
    rel = clean_rel(template_rel)
    for category in CATEGORIES:
        prefix = category + "/"
        if rel.startswith(prefix):
            return layout.dir_of(category) + "/" + rel[len(prefix):]
    if rel == CONTEXT_NAME:
        return layout.context
    return rel


def template_path(installed_rel: str, layout: Layout) -> Optional[str]:
    """Template-relative path of an installed file, or ``None`` when ``layout`` does not own that path."""
    try:
        rel = clean_rel(installed_rel)
    except ValueError:
        return None
    for category in CATEGORIES:
        base = layout.dir_of(category)
        if rel.startswith(base + "/"):
            return category + "/" + rel[len(base) + 1:]
    if rel == layout.context:
        return CONTEXT_NAME
    return None


def render_text(text: str, layout: Layout) -> str:
    """Rewrite path tokens from the template layout to ``layout`` (forward only, idempotent, newline-exact)."""
    if layout.is_identity:
        return text
    return _render(text, layout.dirs(), layout.context)


def render_variants(raw_text: str, layout: Layout) -> List[str]:
    """``[raw, rendered]`` (one entry when identical): legacy files may have been copied unrendered."""
    rendered = render_text(raw_text, layout)
    return [raw_text] if rendered == raw_text else [raw_text, rendered]


def is_renderable(rel: str) -> bool:
    return rel.lower().endswith(TEXT_RENDER_EXTENSIONS)


def render_bytes(rel: str, data: bytes, layout: Layout) -> bytes:
    """Render file content; anything that is not UTF-8 text with a rendered extension is returned untouched."""
    if layout.is_identity or not is_renderable(rel):
        return data
    try:
        text = data.decode("utf-8")
    except UnicodeDecodeError:
        return data
    rendered = render_text(text, layout)
    return data if rendered == text else rendered.encode("utf-8")


__all__ = [
    "CANDIDATE_DIRS", "CATEGORIES", "CONTEXT_NAME", "GITHUB", "Layout", "PRESETS", "TEMPLATE",
    "TEXT_RENDER_EXTENSIONS", "clean_rel", "custom_layout", "get_layout", "installed_path", "is_renderable",
    "render_bytes", "render_text", "render_variants", "template_path",
]
