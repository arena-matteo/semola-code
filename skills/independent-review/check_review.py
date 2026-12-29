"""Independent review checker.

The work of a task is what its steps changed: the paths of their reports, plus what the active step changed so far.
It is the same with and without git, and contents are compared, not commits.

``start`` writes the skeleton of the next review round of a task; ``check`` decides, from the persisted rounds
only, whether the work was reviewed in its present form and its important findings are settled; ``close`` records,
when ``check`` passes, that the work is finished, so that later tasks may change the same files; ``pending``, before a
promotion, lists the findings deferred to an issue and not fixed yet, and the findings on which ``check`` fails, in every task.
From record version 1.1 a finding has an origin: from round 3, one caused by a correction asks a later round for an
approach change (rule 1); from round 6, an important pre-existing finding may be deferred to an issue (rule 2).
It does not see edits made outside a step, and it does not prove that the review was good or that a named person is real.
Standard library only; Python >= 3.9.

Exit codes: 0 passed (possibly with reservations), 1 failed, 2 blocked (missing, unreadable or malformed input).
"""
from __future__ import annotations

import argparse
import os
import re
import stat
import sys
from pathlib import Path, PurePosixPath, PureWindowsPath
from typing import Any, Dict, Iterable, List, Optional, Set, Tuple

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "agent-workflow"))

from wflib.common import (  # noqa: E402
    STATE_DIR, WORKFLOW_DIR, WfError, dump_json, find_project_root, load_json, normalized_sha256_bytes, parse_ts, sha256_bytes,
    task_dir, utc_now,
)
from wflib.inst_fs import is_link_like  # noqa: E402
from wflib.scf_baseline import compute_changed_paths, read_marker  # noqa: E402

RECORD_VERSION = "1.1"  # written by start and close
READ_VERSIONS = ("1.0", "1.1")
REVIEWER_KINDS = ("tool", "agent", "human")
SEVERITIES = ("important", "minor")
STATUSES = ("open", "fixed", "rejected", "accepted", "deferred")
ORIGINS = ("correction", "pre-existing")
APPROACH_FROM = 3  # rule 1: from this round a defect caused by a correction changes the approach
DEFER_FROM = 6  # rule 2: from this round an important pre-existing finding may be deferred to an issue
NEW_FIELDS = ("origin", "from")  # of a finding, since record version 1.1
COMPUTED = ("status_round", "deferral", "rule1", "rule2")  # derived, never written
SETTINGS = STATE_DIR + "/review.json"  # optional, written by the project: {"forbid_reservations": true}
REPLACED = "review-folders.json"  # optional, in the task folder, decided by a human: reviews started over in another folder
BROKEN_LINK = "broken link: what it held cannot be judged"
LINKED_FOLDER = "a link to a folder: a review may not be reached through it, put the folder itself here or remove the link"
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


INPUT_ERRORS = (Blocked, WfError, KeyError, TypeError, ValueError, AttributeError, IndexError, OSError)


def explain(error: BaseException) -> str:
    """The message of an input error, in words also when the input is malformed in a way nobody foresaw."""
    if isinstance(error, (Blocked, WfError)):
        return str(error)
    return "malformed or unreadable input (%s: %s)" % (type(error).__name__, error)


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
    folder = task_dir(root, slug)
    for part in parts:
        folder = folder / part
        need(not is_link_like(folder), "%s/%s: %s" % (slug, "/".join(parts), LINKED_FOLDER))
    return folder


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
    need(record.get("record_version") in READ_VERSIONS, "%s: unsupported record_version" % label)
    need(record.get("task_id") == slug, "%s: belongs to another task" % label)
    need(record.get("round") == number, "%s: round differs from the file name" % label)
    if record["record_version"] == "1.0":  # written under the old rules: what 1.1 added has no meaning there
        record.pop("approach_change", None)
        for item in rows(record, "findings", label):
            for key in NEW_FIELDS:
                item.pop(key, None)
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
        need(item["status"] != "deferred" or record["record_version"] != "1.0", "%s: %s: deferred needs record version 1.1" % (label, item["id"]))
        if record["record_version"] != "1.0":
            origin = item.get("origin")
            need(origin in ORIGINS or (origin is None and number < APPROACH_FROM),
                 "%s: %s: origin must be %s" % (label, item["id"], " or ".join(ORIGINS)))
    change = record.get("approach_change")
    need(change is None or (isinstance(change, dict) and text(change.get("summary")) and "approved_by" in change
                            and (change["approved_by"] is None or text(change["approved_by"]))
                            and isinstance(change.get("findings"), list) and bool(change["findings"])
                            and all(text(name) for name in change["findings"])),
         "%s: approach_change needs a summary, approved_by (a name, or null) and the findings it answers" % label)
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
    records = [load_round(path, number, slug) for number, path in enumerate(numbered(folder, "review"), 1)]
    for earlier, record in zip(records, records[1:]):
        need(record["record_version"] != "1.0" or earlier["record_version"] == "1.0",
             "review.r%d.json: record version 1.0 after a round of 1.1" % record["round"])
    closings = numbered(folder, "close")
    last_round = closed_work(folder, slug)[1]
    need(last_round <= len(records), "close.r%d.json closed round %d, but only %d round(s) are present: a round was lost" % (
        len(closings), last_round, len(records)))
    return records


def closed_work(folder: Path, slug: str) -> Tuple[Set[str], int]:
    """Names of the reports whose work was finished at the last closing, and the last round of that moment."""
    names: Set[str] = set()
    last_round = 0
    for path in numbered(folder, "close"):
        record = load_json(path)
        need(isinstance(record, dict) and record.get("record_version") in READ_VERSIONS and record.get("task_id") == slug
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


def deferral_problems(item: Dict[str, Any], origin: Optional[str], number: int) -> List[str]:
    """Why a finding with status ``deferred`` in round ``number`` is not a valid deferral (rule 2); empty when it is.

    The only definition of a valid deferral: the check, the closing and the promotion gate all use it.
    """
    found = []
    if number < DEFER_FROM:
        found.append("is deferred before round %d (rule 2)" % DEFER_FROM)
    if item["severity"] != "important":
        found.append("is deferred: only an important finding is deferred, a minor one stays open as a note")
    elif origin != "pre-existing":
        found.append("is deferred: a finding caused by a correction cannot be deferred")
    for key, missing in (("issue", "is deferred without an issue"), ("reason", "is deferred without a reason"),
                         ("decided_by", "is deferred without naming who decided")):
        if not text(item.get(key)):
            found.append(missing)
    return found


def approach_requests(records: List[Dict[str, Any]], name: str) -> List[int]:
    """The rounds where a finding caused by a correction asks for a new approach (rule 1), whatever becomes of it later.

    A round of 1.1, from round 3, where the finding is important and it appears, is raised from minor, or is open while no
    earlier request is still running. A request runs as long as the finding stays open: reopened, it asks again. A round that
    does not name the finding leaves it as it was.
    """
    asked: List[int] = []
    before: Dict[str, Any] = {}
    running = False
    for record in records:
        item = next((item for item in record.get("findings", []) if item["id"] == name), before)  # not named: as it was
        if not item:
            continue
        is_open = item["status"] == "open"
        if item["severity"] == "important" and record["round"] >= APPROACH_FROM and record["record_version"] != "1.0":
            if before.get("severity") != "important" or (is_open and not running):
                asked.append(record["round"])
                running = True
        running = running and is_open
        before = item
    return asked


def last_status(records: List[Dict[str, Any]]) -> Dict[str, Dict[str, Any]]:
    """Every finding as the last round that names it left it, with the facts of its whole history.

    The rules of the rounds are judged here, once, from the history and never from the last status alone:
    ``status_round`` (the last round that names it),
    ``deferral`` (``issue`` and ``decided_by`` of a valid deferral that no fix with a check has closed since),
    ``rule1`` (the rounds where it asks for an approach change) and ``rule2`` (why its deferral breaks rule 2). The verdict, the closing and
    the promotion gate only read these facts.
    """
    findings: Dict[str, Dict[str, Any]] = {}
    for record in records:
        for item in record.get("findings", []):
            earlier = findings.get(item["id"]) or {}
            need(not earlier or earlier["summary"] == item["summary"],
                 "%s already names another finding (%s): use a new id, or keep its summary" % (item["id"], earlier.get("summary")))
            if earlier and earlier["severity"] == "important" and item["severity"] != "important":
                need(text(item.get("reason")), "%s: lowered to minor without a reason" % item["id"])
            need(not earlier or earlier.get("origin") is None or item.get("origin") in (None, earlier["origin"]),
                 "%s: the origin cannot change (it was %s)" % (item["id"], earlier.get("origin")))
            origin = item.get("origin") or earlier.get("origin")
            fixed_now = item["status"] == "fixed" and text(item.get("check"))
            deferral = earlier.get("deferral")
            if fixed_now:
                deferral = None
            elif item["status"] == "deferred" and not deferral_problems(item, origin, record["round"]):
                deferral = {"issue": item["issue"], "decided_by": item["decided_by"]}
            findings[item["id"]] = dict(
                item, origin=origin, status_round=record["round"], deferral=deferral)
    for name, item in findings.items():
        if item["origin"] == "correction":
            need(item.get("from") in findings and item.get("from") != name,
                 "%s: caused by a correction, but from names no finding of this review" % name)
        item["rule1"] = approach_requests(records, name) if item["origin"] == "correction" else []
        # Rule 2: a deferral is judged on the last status; one that was valid is settled only by a fix with a check.
        if item["status"] == "deferred":
            item["rule2"] = deferral_problems(item, item["origin"], item["status_round"])
        elif item["deferral"] is not None and item["status"] in ("rejected", "accepted"):
            item["rule2"] = ["was deferred: only a fix settles it (now %s)" % item["status"]]
        else:
            item["rule2"] = []
    return findings


def outstanding_deferrals(findings: Dict[str, Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Findings with a valid deferral that no fix with a check has closed: the one list the check, the closing and the gate show."""
    return [dict(item["deferral"], id=name, summary=item["summary"], status=item["status"], severity=item["severity"])
            for name, item in findings.items() if item["deferral"] is not None]


class Judgement:
    """What the findings of a review are worth. The check and the promotion gate use this one judgement."""

    def __init__(self) -> None:
        self.problems: List[Tuple[str, str]] = []  # id of the finding, and the problem in words
        self.reservations: List[str] = []
        self.deferred: List[str] = []
        self.notes: List[str] = []


def forbidden_reservation(message: str) -> str:
    return "%s: this project forbids reservations (%s)" % (message, SETTINGS)


def judge(records: List[Dict[str, Any]], forbidden: bool, closed_round: int) -> Judgement:
    """The findings at the last round. ``forbidden``: no acceptance after ``closed_round``, the last round of a closing."""
    found = Judgement()
    findings = last_status(records)
    for name, item in findings.items():
        for asked in item["rule1"]:
            if not any(name in (record.get("approach_change") or {}).get("findings", []) for record in records if record["round"] > asked):
                found.problems.append((name, "round %d found %s (%s), caused by a correction: a later round must record approach_change, a "
                                             "different implementation that removes the cause (rule 1)" % (asked, name, item["summary"])))
    for record in records:
        change = record.get("approach_change")
        if change is not None:
            found.notes.append("approach changed in round %d: %s%s" % (
                record["round"], change["summary"], ", approved by %s" % change["approved_by"] if change["approved_by"] else ""))
    for name, item in findings.items():
        status, title = item["status"], "%s (%s)" % (name, item["summary"])
        if status == "deferred" or item["rule2"]:
            found.problems.extend((name, "%s %s" % (title, reason)) for reason in item["rule2"])
        elif status == "fixed" and not text(item.get("check")):
            found.problems.append((name, "%s is fixed without naming the check that proves it" % title))
        elif status in ("rejected", "accepted") and not text(item.get("reason")):
            found.problems.append((name, "%s is %s without a reason" % (title, status)))
        elif item["severity"] != "important":
            if status in ("open", "accepted"):
                found.notes.append("minor, %s: %s" % (status, title))
        elif status == "open":
            found.problems.append((name, "%s is important and open" % title))
        elif status == "accepted":
            if not text(item.get("accepted_by")):
                found.problems.append((name, "%s is important and accepted without naming who accepted it" % title))
            else:
                message = "%s is important and accepted by %s" % (title, item["accepted_by"])
                if forbidden and item["status_round"] > closed_round:
                    found.problems.append((name, forbidden_reservation(message)))
                else:
                    found.reservations.append(message)
    for item in outstanding_deferrals(findings):
        state = "" if item["status"] == "deferred" else " (now %s, %s)" % (item["status"], item["severity"])
        found.deferred.append("%s (%s): %s, decided by %s%s" % (item["id"], item["summary"], item["issue"], item["decided_by"], state))
    return found


def forbids_reservations(root: Path) -> bool:
    """The setting of the project; without the file nothing is forbidden. A file that cannot be understood is never ignored."""
    path = root / SETTINGS
    try:
        os.lstat(str(path))
    except (FileNotFoundError, NotADirectoryError):
        return False
    except OSError as error:
        raise Blocked("%s: %s" % (SETTINGS, explain(error))) from error
    try:
        setting = load_json(path)
    except INPUT_ERRORS as error:
        raise Blocked("%s: %s" % (SETTINGS, explain(error))) from error
    need(isinstance(setting, dict) and set(setting) == {"forbid_reservations"} and isinstance(setting["forbid_reservations"], bool),
         '%s: it must be {"forbid_reservations": true} or false' % SETTINGS)
    return setting["forbid_reservations"]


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
        "findings": [{key: value for key, value in item.items() if key not in COMPUTED}
                     for item in last_status(records).values() if item["status"] == "open"],
        "acceptance": None,
    }
    folder.mkdir(parents=True, exist_ok=True)
    destination = folder / ("review.r%d.json" % number)
    dump_json(destination, record)
    return destination


def check(root: Path, slug: str, folder: Path) -> Dict[str, List[str]]:
    result: Dict[str, List[str]] = {"problems": [], "reservations": [], "deferred": [], "notes": []}
    problems, reservations, notes = result["problems"], result["reservations"], result["notes"]
    forbidden = forbids_reservations(root)

    def reserve(message: str, open_work: bool) -> None:
        """A reservation that a review could avoid: a problem where the project forbids it, unless a closing covers it."""
        if forbidden and open_work:
            problems.append(forbidden_reservation(message))
        else:
            reservations.append(message)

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
                reserve("%s was not reviewed in its last form, accepted by %s" % (path, by), path in current)
    judged = current or finished
    if judged and all(path in excluded for path in judged):
        if person is None:
            problems.append("every changed path is excluded: nothing was reviewed and no named person accepted it")
        else:
            reservations.append("every changed path is excluded: nothing was reviewed, accepted by %s" % person)

    found = judge(records, forbidden, last_round)
    problems.extend(problem for _, problem in found.problems)
    reservations.extend(found.reservations)
    notes.extend(found.notes)
    result["deferred"].extend(found.deferred)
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
    deferred = [{key: item[key] for key in ("id", "summary", "issue")} for item in outstanding_deferrals(last_status(records))]
    dump_json(destination, {
        "record_version": RECORD_VERSION, "task_id": slug, "closed_at": utc_now(), "last_round": len(records), "reports": sorted(reports),
        "deferred": deferred})
    return destination


def is_folder(path: Path) -> bool:
    """``Path.is_dir`` with its errors: which of them it hides depends on the version of Python."""
    return stat.S_ISDIR(os.stat(str(path)).st_mode)


def is_round(name: str, evidence: bool) -> bool:
    """A round or a closing, also with a wrong number: that one cannot be judged, so it must not be skipped.

    In ``evidence/`` of the task ``wf check`` writes ``review.result.r1.json`` for the criterion ``result`` of a step ``review``.
    """
    return (re.match(r"(review|close)\.r.*\.json$", name) is not None
            and not (evidence and re.fullmatch(r"(review|close)\.r.*\.r[1-9]\d*\.json", name) is not None))


def review_folders(task: Path) -> Tuple[List[Path], List[str]]:
    """The folders of a task that hold rounds or closings, at any depth and whatever their name, and what cannot be judged.

    No link is followed: a link to a folder, or a broken one, cannot be judged.
    """
    found: List[Path] = []
    unreadable: List[str] = []

    def visit(folder: Path) -> None:
        where = folder.relative_to(task.parent).as_posix()
        try:
            names = sorted(os.listdir(str(folder)))
        except OSError as error:
            unreadable.append("%s: %s" % (where, explain(error)))
            return
        if any(is_round(name, folder == task / "evidence") for name in names):
            found.append(folder)
        for name in names:
            path, label = folder / name, "%s/%s" % (where, name)
            try:
                link = is_link_like(path)
                if link and not os.path.exists(str(path)):
                    unreadable.append("%s: %s" % (label, BROKEN_LINK))
                elif is_folder(path):
                    if link:
                        unreadable.append("%s: %s" % (label, LINKED_FOLDER))
                    else:
                        visit(path)
            except OSError as error:  # this entry alone: the others are still read
                unreadable.append("%s: %s" % (label, explain(error)))

    visit(task)
    return found, unreadable


def replaced_folders(task: Path, reviews: List[Path]) -> Dict[Path, Dict[str, Any]]:
    """The reviews started over in another folder, as a human declared them; when one item does not hold, none counts."""
    path = task / REPLACED
    if not os.path.lexists(str(path)):
        return {}
    try:
        declared = load_json(path)
    except INPUT_ERRORS as error:
        raise Blocked("%s: %s" % (REPLACED, explain(error))) from error
    need(isinstance(declared, dict) and set(declared) == {"replaced"} and isinstance(declared["replaced"], list)
         and all(isinstance(item, dict) for item in declared["replaced"]), '%s: expected {"replaced": [...]}, a list of objects' % REPLACED)
    replaced: Dict[Path, Dict[str, Any]] = {}
    for item in declared["replaced"]:
        need(set(item) == {"folder", "by", "reason", "decided_by"} and all(text(value) for value in item.values()),
             "%s: each item needs folder, by, reason and decided_by, and nothing else" % REPLACED)
        folder, by = (task / project_path(item[key], REPLACED) for key in ("folder", "by"))
        need(folder not in replaced, "%s: %s is replaced twice" % (REPLACED, item["folder"]))
        for name, place in ((item["folder"], folder), (item["by"], by)):
            need(place in reviews, "%s: %s holds no review: correct or remove the item" % (REPLACED, name))
        replaced[folder] = dict(item, by=by)
    for folder, item in replaced.items():
        by, passed = item["by"], {folder}
        while by in replaced and by not in passed:
            passed.add(by)
            by = replaced[by]["by"]
        need(by not in passed, "%s: %s is replaced in a circle" % (REPLACED, folder.relative_to(task).as_posix()))
        name = item["by"].relative_to(task).as_posix()
        try:
            records = load_rounds(item["by"], task.name)
        except INPUT_ERRORS as error:
            raise Blocked("%s: %s holds no completed review: %s" % (REPLACED, name, explain(error))) from error
        need(bool(records), "%s: %s holds no completed review" % (REPLACED, name))
    return replaced


class Gate:
    """What stands between the work and its promotion, for one task or for every task."""

    def __init__(self, forbidden: bool) -> None:
        self.forbidden = forbidden
        self.deferred: List[str] = []
        self.problems: List[str] = []
        self.unreadable: List[str] = []  # what cannot be judged: it does not hide the findings of the others
        self.notes: List[str] = []

    def judge(self, task: Path, folder: Path) -> Judgement:
        return judge(load_rounds(folder, task.name), self.forbidden, closed_work(folder, task.name)[1])

    def read(self, task: Path) -> None:
        reviews, unreadable = review_folders(task)
        self.unreadable.extend(unreadable)
        try:
            replaced = replaced_folders(task, reviews)
        except INPUT_ERRORS as error:
            self.unreadable.append("%s: %s" % (task.name, explain(error)))
            replaced = {}
        for folder in reviews:
            path = folder.relative_to(task.parent).as_posix()
            if folder in replaced:
                item = replaced[folder]
                try:
                    left = self.left(task, folder)
                except INPUT_ERRORS as error:
                    self.unreadable.append("%s: %s (it is replaced, but what it left must be readable: restore the file, or delete the last "
                                           "round if it was never completed; if it was the only one, remove its item from %s too)" % (
                                               path, explain(error), REPLACED))
                    continue
                self.notes.append("%s is replaced by %s, decided by %s: %s%s" % (
                    path, item["by"].relative_to(task.parent).as_posix(), item["decided_by"], item["reason"], left))
                continue
            where = task.name if folder == task / "review" else path + "/." if folder == task else path
            try:
                found = self.judge(task, folder)
            except INPUT_ERRORS as error:
                self.unreadable.append("%s: %s (if it is a copy, rename the file)" % (where, explain(error)))
                continue
            self.deferred.extend("%s: %s" % (where, item) for item in found.deferred)
            self.problems.extend("%s: %s" % (where, problem) for _, problem in found.problems)

    def left(self, task: Path, folder: Path) -> str:
        """The findings that a replaced folder left unsettled: named, not judged."""
        records = load_rounds(folder, task.name)
        names = {name for name, _ in self.judge(task, folder).problems}
        names.update(item["id"] for item in outstanding_deferrals(last_status(records)))
        return " (left there: %s)" % ", ".join(sorted(names)) if names else ""


def pending(root: Path, slug: Optional[str]) -> Gate:
    """The promotion gate, over every review folder of one task or of every task."""
    base = root / WORKFLOW_DIR
    need(base.is_dir(), "no %s folder in %s: is it the project?" % (WORKFLOW_DIR, root))
    try:
        gate = Gate(forbids_reservations(root))
    except Blocked as error:
        gate = Gate(False)
        gate.unreadable.append(explain(error))
    for task in [task_dir(root, slug)] if slug else sorted(base.iterdir()):
        try:
            if task.is_symlink() and not task.exists():
                gate.unreadable.append("%s: %s" % (task.name, BROKEN_LINK))
            elif is_folder(task):
                gate.read(task)
        except OSError as error:
            gate.unreadable.append("%s: %s" % (task.name, explain(error)))
    return gate


def render_gate(gate: Gate) -> str:
    counts = [words % len(items) for words, items in (("%d deferred finding(s)", gate.deferred), ("%d problem(s)", gate.problems)) if items]
    lines = [] if gate.unreadable and not counts else ["PENDING: " + (", ".join(counts) or "none")]
    lines.extend("  " + item for item in gate.deferred + gate.problems)
    lines.extend("  NOTE: " + item for item in gate.notes)
    return "\n".join(lines)


def render(result: Dict[str, List[str]]) -> str:
    verdict = "FAIL" if result["problems"] else "PASS_WITH_RESERVATIONS" if result["reservations"] else "PASS"
    lines = ["REVIEW: " + verdict]
    for key, label in (("problems", "PROBLEM"), ("reservations", "RESERVATION"), ("deferred", "DEFERRED"), ("notes", "NOTE")):
        lines.extend("  %s: %s" % (label, item) for item in result[key])
    return "\n".join(lines)


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Record and check the independent review of a task.")
    parser.add_argument("command", choices=("start", "check", "close", "pending"),
                        help="start: write the next round's skeleton; check: give the verdict; close: check, then record that the work "
                             "is finished; pending: list the deferred and the unsettled findings of every task (before a promotion)")
    parser.add_argument("slug", nargs="?", help="task folder under WORKFLOW_HANDOFFS (pending: optional, default every task)")
    parser.add_argument("--root", type=Path, help="project root (default: found from the current folder)")
    parser.add_argument("--dir", default="review", help="folder of the rounds inside the task folder (default: review)")
    parser.add_argument("--from-revision", type=int, default=1, help="start: first plan revision whose work is reviewed (default: 1)")
    args = parser.parse_args(argv)
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(errors="backslashreplace")
    try:
        root = (args.root or find_project_root()).resolve()
        if args.command == "pending":
            need(args.slug is None or task_dir(root, args.slug).is_dir(), "task folder not found: %s" % args.slug)
            gate = pending(root, args.slug)
            shown = render_gate(gate)
            if shown:
                print(shown)
            if gate.unreadable:
                print("REVIEW: BLOCKED\n" + "\n".join("  %s" % item for item in gate.unreadable), file=sys.stderr)
                return 2
            return 1 if gate.deferred or gate.problems else 0
        need(args.slug is not None, "the command %s needs the task" % args.command)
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
    except INPUT_ERRORS as error:
        print("REVIEW: BLOCKED\n  %s" % explain(error), file=sys.stderr)
        return 2
    print(render(result))
    if args.command == "close" and not result["problems"]:
        print("Created %s" % closing.relative_to(root).as_posix() if closing else "Nothing new to close")
    return 1 if result["problems"] else 0


if __name__ == "__main__":
    raise SystemExit(main())
