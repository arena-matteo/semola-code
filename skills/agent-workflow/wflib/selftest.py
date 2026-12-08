"""``wf selftest``: unit tests plus documentation / packaging consistency checks.

Unit tests: ``skills/agent-workflow/tests`` and ``skills/change-assurance`` (``test_*.py``).
Consistency checks run only in a template checkout (``VERSION`` + ``MANIFEST.json`` next to ``skills/``):
links and referenced paths resolve, front matter is valid, JSON examples validate, documented ``wf`` commands
exist, the frozen schema 1.0 is unchanged, the manifest is fresh and no text is corrupted.
"""
from __future__ import annotations

import argparse
import importlib
import re
import sys
import unittest
from pathlib import Path
from typing import List, Optional, Tuple

from wflib import frontmatter
from wflib.common import load_json, normalized_sha256_file

SKILL = Path(__file__).resolve().parent.parent          # .../skills/agent-workflow
SKILLS = SKILL.parent                                   # .../skills
ROOT = SKILLS.parent                                    # template root (or the layout parent of skills/)

LINK_RE = re.compile(r"\[[^\]]*\]\(([^)\s]+)\)")
PATH_RE = re.compile(r"`((?:skills|agents|instructions|history)/[A-Za-z0-9_./\-]+)`")
REL_RE = re.compile(r"`((?:references|templates|hooks|harness)/[A-Za-z0-9_./\-]+)`")
WF_RE = re.compile(r"`wf ([a-z][a-z-]*)")
JSON_BLOCK_RE = re.compile(r"```json\s*\n(.*?)```", re.S)
MOJIBAKE_RE = re.compile("[\u00c2\u00c3\u00e2][\u0080-\u00bf\u0152\u0153\u0160\u0161\u0178\u017d\u017e\u0192\u02c6\u02dc\u2013\u2014\u2018-\u201e\u2020-\u2022\u2026\u2030\u2039\u203a\u20ac\u2122]")
SKIP_DIRS = {"history", ".git", "__pycache__", ".agent-workflow", "WORKFLOW_HANDOFFS"}


def is_template_root(root: Path) -> bool:
    return (root / "VERSION").is_file() and (root / "MANIFEST.json").is_file() and (root / "skills").is_dir()


def run_unit_tests(quick: bool = False, verbosity: int = 1) -> Tuple[int, int]:
    """Discover and run the project's unit tests. Returns ``(tests_run, problems)``."""
    suite = unittest.TestSuite()
    loader = unittest.TestLoader()
    for directory in (SKILL / "tests", SKILLS / "change-assurance"):
        if not directory.is_dir():
            continue
        if str(directory) not in sys.path:
            sys.path.insert(0, str(directory))
        found = loader.discover(str(directory), pattern="test_*.py", top_level_dir=str(directory))
        for group in found:
            for case in group:
                names = [getattr(t, "__module__", "") for t in _flatten(case)]
                if quick and any(name.endswith("test_legacy_parity") for name in names):
                    continue
                suite.addTest(case)
    result = unittest.TextTestRunner(verbosity=verbosity, stream=sys.stderr).run(suite)
    return result.testsRun, len(result.failures) + len(result.errors)


def _flatten(test):
    if isinstance(test, unittest.TestSuite):
        for item in test:
            yield from _flatten(item)
    else:
        yield test


def _markdown_files(root: Path) -> List[Path]:
    return sorted(p for p in root.rglob("*.md") if not (set(p.relative_to(root).parts) & SKIP_DIRS))


def _text_files(root: Path) -> List[Path]:
    return sorted(p for p in root.rglob("*") if p.is_file() and p.suffix in (".md", ".py", ".json", ".yml", ".yaml", ".txt")
                  and not (set(p.relative_to(root).parts) & SKIP_DIRS))


def _obsolete_paths(root: Path) -> set:
    try:
        known = load_json(root / "history" / "known-versions.json")
    except (OSError, ValueError):
        return set()
    return {entry["path"].rstrip("/") for entry in known.get("obsolete", [])}


def check_links_and_paths(root: Path) -> List[str]:
    problems: List[str] = []
    obsolete = _obsolete_paths(root)
    for path in _markdown_files(root):
        rel = path.relative_to(root).as_posix()
        text = path.read_text(encoding="utf-8-sig")
        for match in LINK_RE.finditer(text):
            target = match.group(1)
            if target.startswith(("http://", "https://", "mailto:", "#")):
                continue
            file_part = target.split("#")[0]
            if file_part and not (path.parent / file_part).resolve().exists():
                problems.append(f"{rel}: broken link {target}")
        for match in PATH_RE.finditer(text):
            candidate = match.group(1).rstrip("/")
            if any(ch in candidate for ch in "<*{") or candidate in obsolete or any(candidate.startswith(o + "/") for o in obsolete):
                continue
            if not (root / candidate).exists():
                problems.append(f"{rel}: referenced path does not exist: {candidate}")
        if rel.startswith("skills/agent-workflow/") or rel.startswith("agents/"):
            for match in REL_RE.finditer(text):
                candidate = match.group(1)
                if any(ch in candidate for ch in "<*{"):
                    continue
                if not ((SKILL / candidate).exists() or (root / candidate).exists()):
                    problems.append(f"{rel}: referenced path does not exist: {candidate}")
    return sorted(set(problems))


def check_front_matter(root: Path) -> List[str]:
    problems: List[str] = []
    for directory in sorted((root / "skills").iterdir()):
        if not directory.is_dir() or directory.name in SKIP_DIRS:
            continue
        skill = directory / "SKILL.md"
        if not skill.is_file():
            problems.append(f"skills/{directory.name}: no SKILL.md")
            continue
        front, _ = frontmatter.split(skill.read_text(encoding="utf-8-sig"))
        if front is None:
            problems.append(f"skills/{directory.name}/SKILL.md: no front matter")
            continue
        if frontmatter.get_value(front, "name") != directory.name:
            problems.append(f"skills/{directory.name}/SKILL.md: front matter name differs from the folder name")
        if not frontmatter.get_value(front, "description"):
            problems.append(f"skills/{directory.name}/SKILL.md: missing description")
    for agent in sorted((root / "agents").glob("*.agent.md")):
        front, _ = frontmatter.split(agent.read_text(encoding="utf-8-sig"))
        if front is None or not frontmatter.get_value(front, "name") or not frontmatter.get_value(front, "description"):
            problems.append(f"agents/{agent.name}: needs name and description in the front matter")
    for instruction in sorted((root / "instructions").glob("*.instructions.md")):
        front, _ = frontmatter.split(instruction.read_text(encoding="utf-8-sig"))
        if front is None or not (frontmatter.get_value(front, "description") or frontmatter.get_value(front, "applyTo")):
            problems.append(f"instructions/{instruction.name}: needs description or applyTo")
        elif frontmatter.get_value(front, "applyTo") in ("**", "**/*", "*"):
            problems.append(f"instructions/{instruction.name}: applyTo '**' makes it always-on; scope it or drop applyTo")
    return problems


def check_json_examples(root: Path) -> List[str]:
    try:
        import jsonschema
        from jsonschema import Draft202012Validator
        import validate_handoff as vh
    except ImportError:
        return []
    problems: List[str] = []
    schema = vh.load_schema("2.0")
    defs = schema["$defs"]
    facts_schema = {"$defs": defs, "type": "array", "items": schema["properties"]["context"]["properties"]["facts"]["items"]}
    steps_schema = {"$defs": defs, "type": "array", "items": defs["plan"]["properties"]["steps"]["items"]}
    for path in _markdown_files(root):
        rel = path.relative_to(root).as_posix()
        text = path.read_text(encoding="utf-8-sig")
        for match in JSON_BLOCK_RE.finditer(text):
            before = text[max(0, match.start() - 200):match.start()]
            if "BAD" in before or "illustrative" in before.lower():
                continue
            try:
                import json
                doc = json.loads(match.group(1))
            except ValueError:
                continue
            if isinstance(doc, dict) and "schema_version" in doc:
                errors = vh.validate_handoff(doc, vh.schema_for(doc))
                if errors:
                    problems.append(f"{rel}: JSON envelope example is invalid: {errors[0]}")
            elif isinstance(doc, dict) and isinstance(doc.get("facts"), list):
                for error in Draft202012Validator(facts_schema).iter_errors(doc["facts"]):
                    problems.append(f"{rel}: facts example violates the schema: {error.message[:80]}")
                    break
            elif isinstance(doc, dict) and isinstance(doc.get("steps"), list) and "pattern_id" not in doc:
                for error in Draft202012Validator(steps_schema).iter_errors(doc["steps"]):
                    problems.append(f"{rel}: steps example violates the schema: {error.message[:80]}")
                    break
    return problems


def check_documented_commands(root: Path) -> List[str]:
    try:
        wf = importlib.import_module("wf")
        parser, _ = wf.build_parser()
    except Exception as error:  # noqa: BLE001
        return [f"cannot load the CLI to compare documented commands: {error}"]
    import argparse as _argparse
    registered = set()
    for action in parser._actions:
        if isinstance(action, _argparse._SubParsersAction):
            registered |= set(action.choices)
    problems: List[str] = []
    for path in _markdown_files(root):
        rel = path.relative_to(root).as_posix()
        if rel == "CHANGELOG.md":
            continue
        for match in WF_RE.finditer(path.read_text(encoding="utf-8-sig")):
            if match.group(1) not in registered:
                problems.append(f"{rel}: documented command `wf {match.group(1)}` is not registered")
    return sorted(set(problems))


def check_frozen_schema(root: Path) -> List[str]:
    try:
        known = load_json(root / "history" / "known-versions.json")
        expected = known["versions"]["1.5.2"]["files"]
    except (OSError, ValueError, KeyError):
        return ["history/known-versions.json is missing or unreadable"]
    problems = []
    for rel in ("skills/agent-workflow/handoff.schema.json", "skills/agent-workflow/handoff.example.json"):
        if normalized_sha256_file(root / rel) != expected.get(rel):
            problems.append(f"{rel} changed: schema 1.0 and its example are frozen (new fields belong to schema 2.0)")
    return problems


def check_manifest(root: Path) -> List[str]:
    try:
        manifest = importlib.import_module("wflib.manifest")
    except ImportError:
        return []
    check = getattr(manifest, "check_manifest", None)
    return list(check(root)) if check else []


def check_text_integrity(root: Path) -> List[str]:
    problems = []
    for path in _text_files(root):
        try:
            text = path.read_text(encoding="utf-8")
        except UnicodeDecodeError:
            problems.append(f"{path.relative_to(root).as_posix()}: not valid UTF-8")
            continue
        if MOJIBAKE_RE.search(text):
            problems.append(f"{path.relative_to(root).as_posix()}: contains mojibake (UTF-8 text decoded as cp1252)")
    return problems


def run_consistency_checks(root: Path) -> List[str]:
    problems: List[str] = []
    for check in (check_links_and_paths, check_front_matter, check_json_examples, check_documented_commands,
                  check_frozen_schema, check_manifest, check_text_integrity):
        problems.extend(check(root))
    return problems


def run_selftest(args: argparse.Namespace) -> int:
    failed = 0
    if not args.no_tests:
        run, problems = run_unit_tests(quick=args.quick)
        print(f"unit tests: {run} run, {problems} problem(s)")
        failed += problems
    if not args.no_docs:
        if is_template_root(ROOT):
            found = run_consistency_checks(ROOT)
            for line in found:
                print("PROBLEM: " + line)
            print(f"consistency checks: {len(found)} problem(s)")
            failed += len(found)
        else:
            print("consistency checks: skipped (not a template checkout: VERSION/MANIFEST.json not found)")
    print("selftest: " + ("FAILED" if failed else "OK"))
    return 1 if failed else 0


def register(subparsers) -> None:
    parser = subparsers.add_parser("selftest", help="run the unit tests and the documentation consistency checks")
    parser.add_argument("--quick", action="store_true", help="skip the slow legacy-parity tests")
    parser.add_argument("--no-tests", action="store_true", help="only the consistency checks")
    parser.add_argument("--no-docs", action="store_true", help="only the unit tests")
    parser.set_defaults(func=run_selftest)
