#!/usr/bin/env python3
"""Runs the app's language detection on GitHub Linguist's samples (m1-language-registry, THINK 5).

Usage:
  samples_check.py SAMPLES_DIR [--out FILE]

SAMPLES_DIR is Linguist's samples/ folder at the registry's commit (a sparse checkout, not part
of this repository): samples/<Language name>/<file> and samples/<Language name>/filenames/<name>.
Each file is detected by src/lib/languages/detect.ts, run as it is by Node (type stripping), and
compared with the folder's language. The report gives the agreement per detection step and lists
the disagreements; Linguist settles some of them with its statistical classifier, which the app
does not have, so this is a measure, not a pass/fail check. Local only, not run in CI.
"""

from __future__ import annotations

import json
import shutil
import subprocess
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent.parent
DETECT = ROOT / "src" / "lib" / "languages" / "detect.ts"
REGISTRY = ROOT / "src" / "lib" / "languages" / "registry.json"

RUNNER = r"""
const fs = require("fs");
const { pathToFileURL } = require("url");
const [detectPath, registryPath] = process.argv.slice(1);
import(pathToFileURL(detectPath).href).then(({ createDetector }) => {
  const detector = createDetector(JSON.parse(fs.readFileSync(registryPath, "utf8")));
  const files = JSON.parse(fs.readFileSync(0, "utf8"));
  const out = files.map(([path, name]) => {
    const text = fs.readFileSync(path).toString("utf8");
    const t0 = process.hrtime.bigint();
    const d = detector.detect({ path: name, text });
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    return [d.language.id, d.by, d.candidates.length, ms];
  });
  process.stdout.write(JSON.stringify(out));
});
"""


def samples(root: Path) -> list[tuple[str, Path, str]]:
    """(language name, file, name given to detection) for every sample."""
    out = []
    for lang_dir in sorted(p for p in root.iterdir() if p.is_dir()):
        for f in sorted(lang_dir.rglob("*")):
            if f.is_file():
                out.append((lang_dir.name, f, f.name))
    return out


def main(argv: list[str]) -> int:
    args = argv[1:]
    out_file = None
    if "--out" in args:
        i = args.index("--out")
        out_file = Path(args[i + 1])
        del args[i : i + 2]
    if len(args) != 1 or not Path(args[0]).is_dir():
        print(__doc__, file=sys.stderr)
        return 2
    node = shutil.which("node")
    if not node:
        print("node not found", file=sys.stderr)
        return 2
    registry = json.loads(REGISTRY.read_text("utf-8"))
    by_name = {lang["name"]: lang["id"] for lang in registry["languages"]}
    files = samples(Path(args[0]))
    done = subprocess.run(
        [node, "--no-warnings", "-e", RUNNER, str(DETECT), str(REGISTRY)],
        input=json.dumps([[str(f), name] for _, f, name in files]),
        text=True,
        capture_output=True,
        check=True,
    )
    results = json.loads(done.stdout)

    lines = [
        f"Linguist samples check: registry {registry['source']['tag']} "
        f"({registry['source']['commit']}), {len(files)} samples",
    ]
    skipped = Counter()
    per_by = Counter()
    agree_by = Counter()
    ambiguous = agree_ambiguous = 0
    misses = []
    slowest = []
    for (lang_name, f, name), (got, by, ncand, ms) in zip(files, results):
        want = by_name.get(lang_name)
        if want is None:
            skipped[lang_name] += 1  # a language type the registry leaves out (nothing)
            continue
        per_by[by] += 1
        slowest.append((ms, f"{lang_name}/{name}"))
        if ncand > 1:
            ambiguous += 1
        if got == want:
            agree_by[by] += 1
            if ncand > 1:
                agree_ambiguous += 1
        else:
            misses.append(f"  {lang_name}/{f.relative_to(Path(args[0]) / lang_name)}: got {got} by {by}")
    checked = sum(per_by.values())
    agreed = sum(agree_by.values())
    lines.append(f"checked {checked}, agreed {agreed} ({100 * agreed / checked:.1f}%)")
    lines.append(
        f"names with several candidates: {ambiguous}, agreed {agree_ambiguous} "
        f"({100 * agree_ambiguous / max(ambiguous, 1):.1f}%)"
    )
    lines.append("per step (agreed / detected):")
    for by, n in per_by.most_common():
        lines.append(f"  {by}: {agree_by[by]} / {n}")
    if skipped:
        lines.append(f"skipped (folder named by Linguist's fs_name, not a language name): {dict(skipped)}")
    slowest.sort(reverse=True)
    lines.append("slowest detections (ms): " + ", ".join(f"{name} {ms:.1f}" for ms, name in slowest[:5]))
    lines.append(f"disagreements ({len(misses)}):")
    lines.extend(misses)
    report = "\n".join(lines) + "\n"
    if out_file:
        out_file.write_text(report, "utf-8")
    print("\n".join(lines[:12]))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
