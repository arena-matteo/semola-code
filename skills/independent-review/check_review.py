"""Independent review checker.

The work of a task is what its steps changed: the paths of their reports, plus what the active step changed so far.
It is the same with and without git, and contents are compared, not commits.

``start`` writes the skeleton of the next review round of a task; ``check`` decides, from the persisted rounds
only, whether the work was reviewed in its present form and its important findings are settled; ``close`` records,
when ``check`` passes, that the work is finished, so that later tasks may change the same files.
It does not see edits made outside a step, and it does not prove that the review was good or that a named person is real.
Standard library only; Python >= 3.9.

Exit codes: 0 passed (possibly with reservations), 1 failed, 2 blocked (missing, unreadable or malformed input).
"""
from __future__ import annotations

import argparse
import os
import re
import sys
from pathlib import Path, PurePosixPath, PureWindowsPath
from typing import Any, Dict, Iterable, List, Optional, Set, Tuple

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "agent-workflow"))

from wflib.common import (  # noqa: E402
    STATE_DIR, WORKFLOW_DIR, WfError, dump_json, find_project_root, load_json, normalized_sha256_bytes, parse_ts, sha256_bytes,
    task_dir, utc_now,
)
from wflib.scf_baseline import compute_changed_paths, read_marker  # noqa: E402

RECORD_VERSION = "1.0"
REVIEWER_KINDS = ("tool", "agent", "human")
SEVERITIES = ("important", "minor")
STATUSES = ("open", "fixed", "rejected", "accepted")
PLACEHOLDER = "<FILL"
FOLDER = "folder"
HOOK_FILES = (STATE_DIR + "/hook-state.json", STATE_DIR + "/hook.log")  # rewritten whenever a guard hook runs


class Blocked(Exception):
    """Input that cannot be judged: exit code 2, never a failed review."""


# --------------------------------------------------------------------------- reading

def text(value: Any) -> bool:
    return isinstance(value, str) and bool(value.strip()) and PLACEHOLDER not in value


def need(condition: bool, message: str) -> None:
    if not condition:
        raise Blocked(message)


def project_path(value: Any, label: str) -> str:
    """A path inside the project in one form (``./a//b`` is ``a/b``); every other name is taken as it is."""
    need(isinstance(value, str) and value != "", "%s: invalid path %r" % (label, value))
    parts = PurePosixPath(value).parts
    need(bool(parts) and not value.startswith("/") and ".." not in parts and not (os.name == "nt" and PureWindowsPath(value).drive),
         "%s: path outside the project: %s" % (label, value))
    return "/".join(parts)


def digest(root: Path, rel: str) -> Optional[str]:
    """SHA-256 of a file, None when nothing is there. Line endings of text are folded: a checkout may change them."""
    path = root / rel
    if path.is_symlink():
        return sha256_bytes(b"link:" + os.fsencode(os.readlink(str(path))))
    if path.is_dir():
        return FOLDER
    if not path.exists():
        return None
    data = path.read_bytes()
    return sha256_bytes(data) if b"\0" in data[:8192] else normalized_sha256_bytes(data)


def review_dir(root: Path, slug: str, relative: str) -> Path:
    parts = PurePosixPath(relative).parts
    need(bool(parts) and not relative.startswith("/") and ".." not in parts and "\\" not in relative and ":" not in relative,
         "--dir must be a folder inside the task folder: %s" % relative)
    return task_dir(root, slug).joinpath(*parts)


def numbered(folder: Path, kind: str) -> List[Path]:
    """``<kind>.r1.json``, ``<kind>.r2.json``... in order; a gap means that a file was removed."""
    found = {}
    for path in folder.glob(kind + ".r*.json") if folder.is_dir() else ():
        match = re.fullmatch(re.escape(kind) + r"\.r([1-9]\d*)\.json", path.name)
        need(match is not None, "%s: the name must be %s.r<N>.json" % (path.name, kind))
        found[int(match.group(1))] = path  # type: ignore[union-attr]
    need(sorted(found) == list(range(1, len(found) + 1)), "the files %s.r<N>.json are not numbered 1..N without gaps" % kind)
    return [found[number] for number in sorted(found)]


def rows(record: Dict[str, Any], key: str, label: str) -> List[Dict[str, Any]]:
    value = record.get(key, [])
    need(isinstance(value, list) and all(isinstance(item, dict) for item in value), "%s: %s must be a list of objects" % (label, key))
    return value


def load_round(path: Path, number: int, slug: str) -> Dict[str, Any]:
    record = load_json(path)
    label = path.name
    need(isinstance(record, dict), "%s: not a JSON object" % label)
    need(record.get("record_version") == RECORD_VERSION, "%s: unsupported record_version" % label)
    need(record.get("task_id") == slug, "%s: belongs to another task" % label)
    need(record.get("round") == number, "%s: round differs from the file name" % label)
    try:
        parse_ts(record.get("created_at"))
    except ValueError as error:
        raise Blocked("%s: created_at: %s" % (label, error)) from error
    plan = record.get("plan")
    need(isinstance(plan, dict), "%s: plan is missing" % label)
    project_path(plan.get("path"), label)
    need(isinstance(plan.get("from_revision"), int) and plan["from_revision"] >= 1, "%s: plan.from_revision must be a number from 1" % label)
    reviewer = record.get("reviewer")
    need(isinstance(reviewer, dict) and reviewer.get("kind") in REVIEWER_KINDS and text(reviewer.get("name")),
         "%s: reviewer needs a kind (%s) and a name" % (label, ", ".join(REVIEWER_KINDS)))
    need(text(record.get("compared")), "%s: compared must say what was read (for example the two commits)" % label)
    limits = record.get("limits", [])
    need(isinstance(limits, list) and all(text(item) for item in limits), "%s: limits must be a list of texts" % label)
    seen = set()
    for key in ("files", "excluded"):
        for item in rows(record, key, label):
            item["path"] = project_path(item.get("path"), label)
            need(item["path"] not in seen, "%s: %s is listed twice" % (label, item["path"]))
            seen.add(item["path"])
            if key == "excluded":
                need(text(item.get("reason")), "%s: %s is excluded without a reason" % (label, item["path"]))
                continue
            need("sha256" in item and (item["sha256"] is None or re.fullmatch(r"[0-9a-f]{64}", str(item["sha256"])) is not None),
                 "%s: %s needs a sha256 (null for a deleted file)" % (label, item["path"]))
            need(isinstance(item.get("reviewed", True), bool), "%s: %s: reviewed must be true or false" % (label, item["path"]))
    ids = set()
    for item in rows(record, "findings", label):
        need(text(item.get("id")) and item["id"] not in ids, "%s: each finding needs its own id" % label)
        ids.add(item["id"])
        need(item.get("severity") in SEVERITIES, "%s: %s: severity must be %s" % (label, item["id"], " or ".join(SEVERITIES)))
        need(item.get("status") in STATUSES, "%s: %s: status must be one of %s" % (label, item["id"], ", ".join(STATUSES)))
        need(text(item.get("summary")), "%s: %s has no summary" % (label, item["id"]))
    return record


# --------------------------------------------------------------------------- what had to be reviewed

def plan_revision(root: Path, report: Dict[str, Any], name: str) -> int:
    reference = report["payload"]["plan_ref"]
    for artifact in report["artifacts"]:
        if artifact["id"] == reference:
            return int(load_json(root / project_path(artifact["path"], name))["revision"])
    raise Blocked("%s: plan_ref names no artifact" % name)


def approved_plans(root: Path, slug: str) -> List[Tuple[int, Path]]:
    found = sorted((load_json(path)["revision"], path) for path in task_dir(root, slug).glob("plan.r*.approved.json"))
    need(bool(found), "task %s has no approved plan" % slug)
    return found


def steps_work(root: Path, slug: str, from_revision: int) -> Tuple[Dict[str, List[str]], List[str]]:
    """Paths changed by each reported step, and by the active one.

    Whatever the outcome of a step, its edits stay in the project: reports of every status count.
    """
    reports = {}
    for path in sorted(task_dir(root, slug).glob("report.*.json")):
        report = load_json(path)
        if plan_revision(root, report, path.name) >= from_revision:
            reports[path.name] = own_work(project_path(item, path.name) for item in report["payload"]["changed_paths"])
    marker = read_marker(root, slug)
    active = [] if marker is None else own_work(project_path(item, "active step") for item in compute_changed_paths(root, marker))
    return reports, active


def own_work(paths: Iterable[str]) -> List[str]:
    """Without the records of the method, the state of its hooks and Python bytecode."""
    return sorted({
        path for path in paths
        if not path.startswith(WORKFLOW_DIR + "/") and path not in HOOK_FILES and "__pycache__" not in path.split("/")})


# --------------------------------------------------------------------------- what the rounds say

def load_rounds(folder: Path, slug: str) -> List[Dict[str, Any]]:
    return [load_round(path, number, slug) for number, path in enumerate(numbered(folder, "review"), 1)]


def closed_work(folder: Path, slug: str) -> Tuple[Set[str], int]:
    """Names of the reports whose work was finished at the last closing, and the last round of that moment."""
    names: Set[str] = set()
    last_round = 0
    for path in numbered(folder, "close"):
        record = load_json(path)
        need(isinstance(record, dict) and record.get("record_version") == RECORD_VERSION and record.get("task_id") == slug
             and isinstance(record.get("last_round"), int) and isinstance(record.get("reports"), list) and all(text(item) for item in record["reports"]), "%s: malformed" % path.name)
        names.update(record["reports"])
        last_round = record["last_round"]
    return names, last_round


def split_work(root: Path, slug: str, folder: Path, from_revision: int) -> Tuple[List[str], List[str]]:
    """Paths to compare with their present content, and paths whose work is finished."""
    reports, active = steps_work(root, slug, from_revision)
    closed = closed_work(folder, slug)[0]
    current = set(active).union(*(paths for name, paths in reports.items() if name not in closed))
    finished = set().union(*(paths for name, paths in reports.items() if name in closed)) - current
    return sorted(current), sorted(finished)


def replay(records: List[Dict[str, Any]]) -> Tuple[Dict[str, Dict[str, Any]], Dict[str, str]]:
    """Reviewed files (with the acceptance of their round) and excluded paths: the last round that names a path wins."""
    files: Dict[str, Dict[str, Any]] = {}
    excluded: Dict[str, str] = {}
    for record in records:
        for item in record.get("files", []):
            files[item["path"]] = dict(item, acceptance=record.get("acceptance"))
            excluded.pop(item["path"], None)
        for item in record.get("excluded", []):
            excluded[item["path"]] = item["reason"]
            files.pop(item["path"], None)
    return files, excluded


def last_status(records: List[Dict[str, Any]]) -> Dict[str, Dict[str, Any]]:
    """Every finding as the last round that names it left it."""
    findings: Dict[str, Dict[str, Any]] = {}
    for record in records:
        for item in record.get("findings", []):
            earlier = findings.get(item["id"])
            need(earlier is None or earlier["summary"] == item["summary"],
                 "%s already names another finding (%s): use a new id, or keep its summary" % (item["id"], (earlier or {}).get("summary")))
            if earlier is not None and earlier["severity"] == "important" and item["severity"] != "important":
                need(text(item.get("reason")), "%s: lowered to minor without a reason" % item["id"])
            findings[item["id"]] = item
    return findings


def accepted_by(acceptance: Any) -> Optional[str]:
    if isinstance(acceptance, dict) and text(acceptance.get("accepted_by")) and text(acceptance.get("statement")):
        return acceptance["accepted_by"]
    return None


# --------------------------------------------------------------------------- commands

def first_revision(root: Path, slug: str, records: List[Dict[str, Any]], asked: int) -> int:
    since = min([record["plan"]["from_revision"] for record in records] or [asked])
    need(1 <= since <= approved_plans(root, slug)[-1][0], "from_revision: the task has no approved plan revision %d" % since)
    return since


def start(root: Path, slug: str, folder: Path, from_revision: int) -> Path:
    records = load_rounds(folder, slug)
    since = first_revision(root, slug, records, from_revision)
    marker = read_marker(root, slug)
    plan = approved_plans(root, slug)[-1][1].relative_to(root).as_posix() if marker is None else marker["plan_path"]
    work = split_work(root, slug, folder, since)[0]

    files, excluded = replay(records)
    present = {path: digest(root, path) for path in work if path not in excluded}
    def settled(path: str) -> bool:
        item = files.get(path)
        return item is not None and item["sha256"] == present[path] and (
            item.get("reviewed", True) or accepted_by(item["acceptance"]) is not None)

    listed = [path for path, found in present.items() if found != FOLDER and not settled(path)]
    number = len(records) + 1
    record = {
        "record_version": RECORD_VERSION, "task_id": slug, "round": number, "created_at": utc_now(),
        "plan": {"path": plan, "from_revision": since},
        "reviewer": {"kind": "<FILL: tool, agent or human>", "name": "<FILL: who or what reviewed>"},
        "compared": "<FILL: what was read, for example the files listed below, whole>",
        "limits": [],
        "files": [{"path": path, "sha256": present[path]} for path in listed],
        "excluded": [
            {"path": path, "reason": "<FILL: a folder (submodule?) cannot be digested>"} for path, found in present.items() if found == FOLDER],
        "findings": [item for item in last_status(records).values() if item["status"] == "open"],
        "acceptance": None,
    }
    folder.mkdir(parents=True, exist_ok=True)
    destination = folder / ("review.r%d.json" % number)
    dump_json(destination, record)
    return destination


def check(root: Path, slug: str, folder: Path) -> Dict[str, List[str]]:
    result: Dict[str, List[str]] = {"problems": [], "reservations": [], "notes": []}
    problems, reservations, notes = result["problems"], result["reservations"], result["notes"]
    records = load_rounds(folder, slug)
    if not records:
        problems.append("no review is recorded in %s" % folder.relative_to(root).as_posix())
        return result
    files, excluded = replay(records)
    for record in records:
        notes.extend("limit of round %d: %s" % (record["round"], item) for item in record.get("limits", []))

    since = first_revision(root, slug, records, 1)
    if since > 1:
        notes.append("only the work since plan revision %d was required" % since)
    current, finished = split_work(root, slug, folder, since)
    if finished:
        notes.append("%d path(s) belong to closed work: later changes to them are not considered" % len(finished))
    reports = steps_work(root, slug, since)[0]
    active = read_marker(root, slug) is not None
    closed, last_round = closed_work(folder, slug)
    if len(records) <= last_round and (active or set(reports) - closed):
        problems.append("the task has new steps since its closing and no round was recorded for them")
    person = accepted_by(records[-1].get("acceptance"))
    if not current and not finished:
        if not reports and not active:
            problems.append("there is no work to review: no step report was found")
        elif person is None:
            problems.append("there is no work to review: no step changed a path and no named person accepted it")
        else:
            reservations.append("there is no work to review: no step changed a path, accepted by %s" % person)
    for path in current + finished:
        item = files.get(path)
        if item is None:
            if path in excluded:
                notes.append("not reviewed: %s (%s)" % (path, excluded[path]))
            else:
                problems.append("%s was changed by the task and not reviewed" % path)
        elif path in current and digest(root, path) != item["sha256"]:
            problems.append("%s changed after its last review" % path)
        elif item.get("reviewed", True) is False:
            by = accepted_by(item["acceptance"])
            if by is None:
                problems.append("%s was not reviewed in its last form and no named person accepted it" % path)
            else:
                reservations.append("%s was not reviewed in its last form, accepted by %s" % (path, by))
    judged = current or finished
    if judged and all(path in excluded for path in judged):
        if person is None:
            problems.append("every changed path is excluded: nothing was reviewed and no named person accepted it")
        else:
            reservations.append("every changed path is excluded: nothing was reviewed, accepted by %s" % person)

    for name, item in last_status(records).items():
        status, title = item["status"], "%s (%s)" % (name, item["summary"])
        if status == "fixed" and not text(item.get("check")):
            problems.append("%s is fixed without naming the check that proves it" % title)
        elif status in ("rejected", "accepted") and not text(item.get("reason")):
            problems.append("%s is %s without a reason" % (title, status))
        elif item["severity"] != "important":
            if status in ("open", "accepted"):
                notes.append("minor, %s: %s" % (status, title))
        elif status == "open":
            problems.append("%s is important and open" % title)
        elif status == "accepted":
            if text(item.get("accepted_by")):
                reservations.append("%s is important and accepted by %s" % (title, item["accepted_by"]))
            else:
                problems.append("%s is important and accepted without naming who accepted it" % title)
    return result


def close(root: Path, slug: str, folder: Path, result: Dict[str, List[str]]) -> Optional[Path]:
    """Records that the work reported so far is finished; None when there is nothing to close."""
    if result["problems"]:
        return None
    need(read_marker(root, slug) is None, "a step is active: write its report and finish it before closing the review")
    records = load_rounds(folder, slug)
    reports = steps_work(root, slug, first_revision(root, slug, records, 1))[0]
    if not set(reports) - closed_work(folder, slug)[0]:
        return None
    destination = folder / ("close.r%d.json" % (len(numbered(folder, "close")) + 1))
    dump_json(destination, {
        "record_version": RECORD_VERSION, "task_id": slug, "closed_at": utc_now(), "last_round": len(records), "reports": sorted(reports)})
    return destination


def render(result: Dict[str, List[str]]) -> str:
    verdict = "FAIL" if result["problems"] else "PASS_WITH_RESERVATIONS" if result["reservations"] else "PASS"
    lines = ["REVIEW: " + verdict]
    for key, label in (("problems", "PROBLEM"), ("reservations", "RESERVATION"), ("notes", "NOTE")):
        lines.extend("  %s: %s" % (label, item) for item in result[key])
    return "\n".join(lines)


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Record and check the independent review of a task.")
    parser.add_argument("command", choices=("start", "check", "close"),
                        help="start: write the next round's skeleton; check: give the verdict; close: check, then record that the work is finished")
    parser.add_argument("slug", help="task folder under WORKFLOW_HANDOFFS")
    parser.add_argument("--root", type=Path, help="project root (default: found from the current folder)")
    parser.add_argument("--dir", default="review", help="folder of the rounds inside the task folder (default: review)")
    parser.add_argument("--from-revision", type=int, default=1, help="start: first plan revision whose work is reviewed (default: 1)")
    args = parser.parse_args(argv)
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(errors="backslashreplace")
    try:
        root = (args.root or find_project_root()).resolve()
        folder = review_dir(root, args.slug, args.dir)
        need(task_dir(root, args.slug).is_dir(), "task folder not found: %s" % args.slug)
        if args.command == "start":
            used = sorted(last_status(load_rounds(folder, args.slug)))
            print("Created %s" % start(root, args.slug, folder, args.from_revision).relative_to(root).as_posix())
            if used:
                print("Finding ids in use: %s" % ", ".join(used))
            return 0
        result = check(root, args.slug, folder)
        closing = close(root, args.slug, folder, result) if args.command == "close" else None
    except (Blocked, WfError) as error:
        print("REVIEW: BLOCKED\n  %s" % error, file=sys.stderr)
        return 2
    except (KeyError, TypeError, ValueError, AttributeError, IndexError, OSError) as error:
        print("REVIEW: BLOCKED\n  malformed or unreadable input (%s: %s)" % (type(error).__name__, error), file=sys.stderr)
        return 2
    print(render(result))
    if args.command == "close" and not result["problems"]:
        print("Created %s" % closing.relative_to(root).as_posix() if closing else "Nothing new to close")
    return 1 if result["problems"] else 0


if __name__ == "__main__":
    raise SystemExit(main())
