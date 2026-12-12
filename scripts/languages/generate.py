#!/usr/bin/env python3
"""Generates src/lib/languages/registry.json from GitHub Linguist (m1-language-registry, THINK 1-2).

Usage:
  generate.py [--from DIR] [--out FILE] [--no-node-check]

Downloads lib/linguist/{languages,heuristics,popular}.yml at the pinned Linguist commit (or reads
them from DIR) and writes the registry: every language of type programming, markup, data and
prose, the heuristics for ambiguous extensions with each Ruby pattern translated to JavaScript
(rubyregex.py; an unknown construct stops the run), and the popular languages. Then, unless
--no-node-check, every translated pattern is compiled by Node as the app will compile it.

Development only: reading YAML needs PyYAML (`import yaml`), which is not a project dependency;
the output is committed. Linguist is MIT licensed (docs/DEPENDENCIES.md).
"""

from __future__ import annotations

import json
import re
import shutil
import subprocess
import sys
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import rubyregex  # noqa: E402

REPO = "github-linguist/linguist"
TAG = "v9.8.2"
COMMIT = "ebda35ed17a8c60935e25f0a9845507b1417e479"
FILES = ("languages.yml", "heuristics.yml", "popular.yml")
TYPES = ("programming", "markup", "data", "prose")
OUT = HERE.parent.parent / "src" / "lib" / "languages" / "registry.json"


class GenerateError(ValueError):
    pass


PATTERN_ITEMS = [0]  # Linguist patterns read (a list counts each item)


def language_id(name: str) -> str:
    """The name lowercased, `+` as `p` and `#` as `sharp`, other characters as `-`: C++ -> cpp,
    C# -> csharp, Dockerfile -> dockerfile, Objective-C -> objective-c (VS Code's style). Linguist's
    first alias is not used: for some languages it is another name (Dockerfile -> Containerfile,
    HTML -> xhtml, Text -> fundamental)."""
    text = name.lower().replace("+", "p").replace("#", "sharp")
    return re.sub(r"[^a-z0-9]+", "-", text).strip("-")


def build_languages(languages: dict) -> tuple[list[dict], dict[str, str]]:
    """The registry's languages (sorted by name) and the name -> id map."""
    out: list[dict] = []
    ids: dict[str, str] = {}
    seen: dict[str, str] = {}
    for name in sorted(languages, key=str.lower):
        spec = languages[name]
        if spec.get("type") not in TYPES:
            continue
        lid = language_id(name)
        if lid in seen:
            raise GenerateError(f"id {lid!r} of {name!r} is also the id of {seen[lid]!r}")
        seen[lid] = name
        ids[name] = lid
        extensions = list(spec.get("extensions") or [])
        entry = {
            "id": lid,
            "name": name,
            "type": spec["type"],
            "extensions": extensions,
            "filenames": list(spec.get("filenames") or []),
            "interpreters": list(spec.get("interpreters") or []),
            "loader": spec.get("codemirror_mode"),
            "mime": spec.get("codemirror_mime_type"),
            "saveExtension": extensions[0] if extensions else None,
        }
        if spec.get("group"):
            entry["group"] = spec["group"]
        out.append(entry)
    for entry in out:
        if "group" in entry:
            entry["group"] = ids.get(entry["group"], None)
            if entry["group"] is None:
                del entry["group"]
    return out, ids


def pattern_of(value, where: str) -> dict:
    """A Linguist pattern (a string, or a list joined with '|') as {source, flags}."""
    items = value if isinstance(value, list) else [value]
    if not items or not all(isinstance(item, str) for item in items):
        raise GenerateError(f"pattern of {where} is not a string or a list of strings")
    PATTERN_ITEMS[0] += len(items)
    try:
        return rubyregex.translate_union(items)
    except rubyregex.Untranslatable as e:
        raise GenerateError(f"{where}: {e}") from None


def condition(rule: dict, where: str, named: dict) -> dict | None:
    """The test of one rule (or of one `and` item): pattern, negativePattern, named, and."""
    if "and" in rule:
        return {"and": [condition(item, where, named) for item in rule["and"]]}
    if "pattern" in rule:
        return {"pattern": pattern_of(rule["pattern"], where)}
    if "negative_pattern" in rule:
        return {"negativePattern": pattern_of(rule["negative_pattern"], where)}
    if "named_pattern" in rule:
        name = rule["named_pattern"]
        if name not in named:
            raise GenerateError(f"{where}: unknown named pattern {name!r}")
        return {"named": name}
    return None


def build_heuristics(heuristics: dict, ids: dict[str, str]) -> tuple[list[dict], dict]:
    named = {
        name: pattern_of(value, f"named pattern {name}")
        for name, value in sorted((heuristics.get("named_patterns") or {}).items())
    }
    out = []
    for n, entry in enumerate(heuristics.get("disambiguations") or []):
        exts = [e.lower() for e in entry["extensions"]]
        rules = []
        for rule in entry["rules"]:
            names = rule["language"] if isinstance(rule["language"], list) else [rule["language"]]
            where = f"disambiguation {n} ({', '.join(exts)}) -> {', '.join(names)}"
            langs = []
            for name in names:
                if name not in ids:
                    raise GenerateError(f"{where}: language {name!r} is not in the registry")
                langs.append(ids[name])
            test = condition(rule, where, named)
            rules.append({"languages": langs, **({"test": test} if test else {})})
        out.append({"extensions": exts, "rules": rules})
    return out, named


def build(languages: dict, heuristics: dict, popular: list) -> dict:
    langs, ids = build_languages(languages)
    disambiguations, named = build_heuristics(heuristics, ids)
    return {
        "source": {
            "repository": f"https://github.com/{REPO}",
            "tag": TAG,
            "commit": COMMIT,
            "license": "MIT",
            "files": [f"lib/linguist/{f}" for f in FILES],
            "generator": "scripts/languages/generate.py",
        },
        "languages": langs,
        "popular": [ids[name] for name in popular if name in ids],
        "namedPatterns": named,
        "heuristics": disambiguations,
    }


def patterns(registry: dict) -> list[dict]:
    """Every translated pattern of the registry."""
    found = list(registry["namedPatterns"].values())

    def walk(test):
        if not test:
            return
        if "and" in test:
            for item in test["and"]:
                walk(item)
        for key in ("pattern", "negativePattern"):
            if key in test:
                found.append(test[key])

    for entry in registry["heuristics"]:
        for rule in entry["rules"]:
            walk(rule.get("test"))
    return found


def node_check(registry: dict) -> None:
    """Every pattern compiles in Node as `new RegExp(source, flags)`."""
    node = shutil.which("node")
    if not node:
        raise GenerateError("node not found (use --no-node-check to skip the compile check)")
    script = (
        "let bad=0;const p=JSON.parse(require('fs').readFileSync(0,'utf8'));"
        "for(const r of p){try{new RegExp(r.source,r.flags)}catch(e){bad++;console.log(r.source,e.message)}}"
        "process.exit(bad?1:0)"
    )
    done = subprocess.run(
        [node, "-e", script], input=json.dumps(patterns(registry)), text=True, capture_output=True
    )
    if done.returncode != 0:
        raise GenerateError("patterns that do not compile in JavaScript:\n" + done.stdout)


def fetch(name: str) -> str:
    url = f"https://raw.githubusercontent.com/{REPO}/{COMMIT}/lib/linguist/{name}"
    with urllib.request.urlopen(url, timeout=60) as response:  # noqa: S310 (fixed https URL)
        return response.read().decode("utf-8")


def counts(registry: dict) -> str:
    langs = registry["languages"]
    by_ext: dict[str, int] = {}
    for lang in langs:
        for ext in lang["extensions"]:
            by_ext[ext.lower()] = by_ext.get(ext.lower(), 0) + 1
    ambiguous = {e for e, n in by_ext.items() if n > 1}
    covered = {e for h in registry["heuristics"] for e in h["extensions"]}
    return (
        f"{len(langs)} languages, {len(by_ext)} extensions ({len(ambiguous)} ambiguous, "
        f"{len(ambiguous & covered)} with heuristics), "
        f"{sum(len(lang['filenames']) for lang in langs)} filenames, "
        f"{sum(1 for lang in langs if lang['interpreters'])} with interpreters, "
        f"{len(registry['heuristics'])} disambiguations, {PATTERN_ITEMS[0]} Linguist patterns "
        f"translated into {len(patterns(registry))} JavaScript ones, 0 dropped"
    )


def main(argv: list[str]) -> int:
    args = argv[1:]
    source = out = None
    check = True
    while args:
        a = args.pop(0)
        if a == "--from" and args:
            source = Path(args.pop(0))
        elif a == "--out" and args:
            out = Path(args.pop(0))
        elif a == "--no-node-check":
            check = False
        else:
            print(__doc__, file=sys.stderr)
            return 2
    try:
        import yaml  # development only
    except ImportError:
        print("generate.py needs PyYAML (pip install pyyaml) to read Linguist's files", file=sys.stderr)
        return 2
    texts = {f: (source / f).read_text("utf-8") if source else fetch(f) for f in FILES}
    try:
        registry = build(
            yaml.safe_load(texts["languages.yml"]),
            yaml.safe_load(texts["heuristics.yml"]),
            yaml.safe_load(texts["popular.yml"]),
        )
        if check:
            node_check(registry)
    except GenerateError as e:
        print(f"generate.py: {e}", file=sys.stderr)
        return 1
    target = out or OUT
    target.write_text(json.dumps(registry, ensure_ascii=False, indent=2) + "\n", "utf-8")
    prettier = HERE.parent.parent / "node_modules" / ".bin" / "prettier"
    if prettier.exists():  # the project's style, so `npm run format:check` passes
        subprocess.run([str(prettier), "--write", "--log-level", "warn", str(target)], check=True)
    print(f"{target}: {counts(registry)}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
