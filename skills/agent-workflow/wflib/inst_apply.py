"""Applying plans safely: backup and journal first, atomic writes, automatic restore on failure, and rollback."""
from __future__ import annotations

import json
import os
import stat
import subprocess
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from wflib.common import WfError, remove_file, sha256_bytes, utc_now
from wflib.inst_fs import dest_path, write_file
from wflib.inst_model import (
    BACKUP_DIR,
    BASE_FILE,
    DOCS_DIR,
    HOOKS_FILE,
    JOURNAL_SCHEMA,
    STATE_FILE,
    Action,
    Journal,
    Plan,
)
from wflib.inst_plan import guard_destination
from wflib.inst_state import build_base_zip, dumps_json, is_hex_digest

PROBE_TIMEOUT = 600
JOURNAL_NAME = "journal.json"
PRE_ROLLBACK_DIR = "pre-rollback"


# --------------------------------------------------------------------------- small helpers

def _remove_file(path: Path) -> None:
    try:
        remove_file(path)
    except PermissionError:
        os.chmod(str(path), stat.S_IWRITE)
        remove_file(path)


def _raw_sha(path: Path) -> Optional[str]:
    return sha256_bytes(path.read_bytes()) if path.is_file() else None


def new_backup_id(target: Path) -> str:
    """UTC ``yyyymmddThhmmssZ``; advanced by whole seconds until the folder name is unused (ids sort chronologically)."""
    moment = datetime.now(timezone.utc).replace(microsecond=0)
    root = target / BACKUP_DIR
    while True:
        name = moment.strftime("%Y%m%dT%H%M%SZ")
        if not (root / name).exists():
            return name
        moment += timedelta(seconds=1)


def _missing_dirs(target: Path, folder: Path) -> List[Path]:
    missing: List[Path] = []
    current = folder
    root = target.resolve()
    while current != root and not current.exists():
        missing.append(current)
        current = current.parent
    return list(reversed(missing))


def _prune_roots(plan: Plan) -> List[str]:
    layout = plan.layout
    return [layout.agents, layout.instructions, layout.skills, DOCS_DIR, HOOKS_FILE.rsplit("/", 1)[0]]


def _prune_empty(target: Path, deleted: List[str], roots: List[str], removed: List[str]) -> None:
    """Remove directories that became empty after deletions (only inside the managed folders)."""
    candidates = set()
    for rel in deleted:
        parent = rel.rsplit("/", 1)[0] if "/" in rel else ""
        while parent:
            if any(parent == root or parent.startswith(root + "/") for root in roots):
                candidates.add(parent)
            parent = parent.rsplit("/", 1)[0] if "/" in parent else ""
    for rel in sorted(candidates, key=lambda item: (-item.count("/"), item)):
        folder = target / rel
        try:
            if folder.is_dir() and not any(folder.iterdir()):
                folder.rmdir()
                removed.append(rel)
        except OSError:
            continue


# --------------------------------------------------------------------------- probes

def run_probes(plan: Plan) -> None:
    """Run the commands given with ``--probe`` (apply only) in the target folder and record the outcome."""
    results = []
    for item in plan.probes:
        command = item["command"]
        entry: Dict[str, Any] = {"command": command}
        try:
            completed = subprocess.run(
                command, shell=True, cwd=str(plan.target), stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT, timeout=PROBE_TIMEOUT,
            )
            output = completed.stdout.decode("utf-8", errors="replace").strip().splitlines()
            entry.update(status="passed" if completed.returncode == 0 else "failed", exit_code=completed.returncode,
                         tail="\n".join(output[-10:])[-1500:])
        except subprocess.TimeoutExpired:
            entry.update(status="timeout", exit_code=None, tail="no result after %d seconds" % PROBE_TIMEOUT)
        except OSError as error:
            entry.update(status="error", exit_code=None, tail=str(error))
        results.append(entry)
    plan.probes = results
    if plan.discovery is not None:
        plan.discovery["probes"] = results


# --------------------------------------------------------------------------- apply

@dataclass
class _Op:
    rel: str
    op: str  # create | replace | delete
    action: str
    kind: str
    content: Optional[bytes]
    before: Optional[bytes]
    backup: Optional[str] = None


def _entry(op: _Op) -> Dict[str, Any]:
    return {
        "path": op.rel, "op": op.op, "action": op.action, "kind": op.kind,
        "before": None if op.before is None else {"sha256": sha256_bytes(op.before), "bytes": len(op.before)},
        "after": None if op.content is None else {"sha256": sha256_bytes(op.content), "bytes": len(op.content)},
        "backup": op.backup,
    }


def _write_journal(journal: Journal) -> None:
    assert journal.path is not None
    write_file(journal.path / JOURNAL_NAME, dumps_json(journal.to_dict()))


def _collect_ops(plan: Plan, backup_id: str, now: str) -> List[_Op]:
    target = plan.target
    ops: List[_Op] = []
    seen = set()
    for action in plan.actions:
        if not action.mutates:
            continue
        rel = guard_destination(action.dest)
        if rel in seen:
            raise WfError("the plan writes %s twice; refusing to continue" % rel)
        seen.add(rel)
        ops.append(_make_op(target, rel, action))
    if plan.state_changed and plan.new_state is not None:
        for rel, content, kind in (
            (BASE_FILE, build_base_zip(plan.base_entries), "state"),
            (STATE_FILE, _state_bytes(plan, backup_id, now), "state"),
        ):
            dest = dest_path(target, rel)
            before = dest.read_bytes() if dest.is_file() else None
            ops.append(_Op(rel, "create" if before is None else "replace", "state-write", kind, content, before))
    for op in ops:
        if op.before is not None:
            op.backup = "files/" + op.rel
    return ops


def _make_op(target: Path, rel: str, action: Action) -> _Op:
    dest = dest_path(target, rel)
    exists = dest.exists()
    if exists and not dest.is_file():
        raise WfError("%s is not a regular file; refusing to touch it" % rel)
    current = dest.read_bytes() if exists else None
    if action.deletes:
        if current is None or sha256_bytes(current) != action.old_raw_sha:
            raise WfError("%s changed since the plan was computed; run the command again" % rel)
        return _Op(rel, "delete", action.action, action.kind, None, current)
    if action.old_raw_sha is None:
        if current is not None:
            raise WfError("%s appeared since the plan was computed; run the command again" % rel)
        return _Op(rel, "create", action.action, action.kind, action.content, None)
    if current is None or sha256_bytes(current) != action.old_raw_sha:
        raise WfError("%s changed since the plan was computed; run the command again" % rel)
    return _Op(rel, "replace", action.action, action.kind, action.content, current)


def _state_bytes(plan: Plan, backup_id: str, now: str) -> bytes:
    assert plan.new_state is not None
    core = plan.new_state
    previous = plan.state or {}
    history = list(previous.get("history") or [])
    history.append({"at": now, "from": plan.from_version, "to": core["method_version"], "backup": backup_id, "operation": plan.operation})
    state = {
        "schema": core["schema"], "method_version": core["method_version"], "layout": core["layout"], "harness": core["harness"],
        "options": core["options"], "installed_at": previous.get("installed_at") or now, "updated_at": now,
        "files": core["files"], "blocks": core["blocks"], "history": history,
    }
    return dumps_json(state)


def apply_plan(plan: Plan) -> Journal:
    """Perform ``plan``: backups and a journal are written before anything changes; any failure restores the old state."""
    target = plan.target
    if not plan.has_changes:
        return Journal(id=None, operation=plan.operation, status="none", from_version=plan.from_version)
    now = utc_now()
    plan.generated_at = now
    if plan.probes:
        run_probes(plan)
    backup_id = new_backup_id(target)
    plan.backup_id = backup_id
    for action in plan.actions:
        if action.generator is not None:
            action.content = action.generator(plan)
    ops = _collect_ops(plan, backup_id, now)
    backup_dir = dest_path(target, BACKUP_DIR + "/" + backup_id)
    backup_dir.mkdir(parents=True)
    created: List[str] = []
    for op in ops:
        if op.op != "delete":
            for folder in _missing_dirs(target, dest_path(target, op.rel).parent):
                rel_dir = folder.relative_to(target.resolve()).as_posix()
                if rel_dir not in created:
                    created.append(rel_dir)
    journal = Journal(
        id=backup_id, operation=plan.operation, path=backup_dir, status="started", started_at=now,
        from_version=plan.from_version, to_version=plan.source_version,
        entries=[_entry(op) for op in ops], created_dirs=created, probes=plan.probes,
    )
    _write_journal(journal)
    try:
        for op in ops:
            if op.before is not None:
                saved = backup_dir / "files" / Path(*op.rel.split("/"))
                saved.parent.mkdir(parents=True, exist_ok=True)
                write_file(saved, op.before)
        deleted: List[str] = []
        for op in ops:
            dest = dest_path(target, op.rel)
            if op.op == "delete":
                _remove_file(dest)
                deleted.append(op.rel)
            else:
                dest.parent.mkdir(parents=True, exist_ok=True)
                write_file(dest, op.content or b"")
        _prune_empty(target, deleted, _prune_roots(plan), journal.removed_dirs)
        journal.status = "complete"
        journal.completed_at = utc_now()
        _write_journal(journal)
    except BaseException as error:
        failure = str(error)
        try:
            _restore(target, journal, force=True, steps=None)
            journal.status = "failed"
            journal.completed_at = utc_now()
            _write_journal(journal)
        except BaseException as restore_error:  # keep the journal for a manual `wf rollback --force`
            raise WfError(
                "applying the plan failed (%s) and the automatic restore failed too (%s); run `wf rollback --id %s --force --apply`" % (
                    failure, restore_error, backup_id)) from error
        if isinstance(error, (KeyboardInterrupt, SystemExit)):
            raise
        raise WfError("applying the plan failed (%s); every change was rolled back (backup %s)" % (failure, backup_id)) from error
    return journal


# --------------------------------------------------------------------------- rollback

@dataclass
class RollbackReport:
    backup_id: Optional[str]
    operation: Optional[str] = None
    changes: List[Dict[str, str]] = field(default_factory=list)
    refused: List[Dict[str, str]] = field(default_factory=list)
    applied: bool = False
    forced: bool = False

    @property
    def ok(self) -> bool:
        return not self.refused

    @property
    def exit_code(self) -> int:
        return 0 if self.ok else 2

    def to_dict(self) -> Dict[str, Any]:
        return {
            "backup_id": self.backup_id, "operation": self.operation, "changes": self.changes, "refused": self.refused,
            "applied": self.applied, "forced": self.forced, "ok": self.ok, "exit_code": self.exit_code,
        }


def list_backups(target: Any) -> List[str]:
    root = Path(target).resolve() / BACKUP_DIR
    if not root.is_dir():
        return []
    return sorted(item.name for item in root.iterdir() if item.is_dir() and (item / JOURNAL_NAME).is_file())


def load_journal(target: Path, backup_id: str) -> Journal:
    if not backup_id or "/" in backup_id or "\\" in backup_id or backup_id in (".", ".."):
        raise WfError("invalid backup id %r" % (backup_id,))
    folder = dest_path(target, BACKUP_DIR + "/" + backup_id)
    path = folder / JOURNAL_NAME
    if not path.is_file():
        raise WfError("backup %s has no journal" % backup_id)
    try:
        data = json.loads(path.read_text(encoding="utf-8-sig"))
    except (OSError, ValueError) as error:
        raise WfError("journal of backup %s is not readable: %s" % (backup_id, error)) from error
    if not isinstance(data, dict) or data.get("schema") != JOURNAL_SCHEMA or data.get("id") != backup_id:
        raise WfError("journal of backup %s is invalid or from another tool version" % backup_id)
    journal = Journal.from_dict(data, folder)
    for entry in journal.entries:
        _validate_entry(entry)
    for rel in journal.created_dirs + journal.removed_dirs:
        guard_destination(rel)
    return journal


def _validate_entry(entry: Any) -> None:
    if not isinstance(entry, dict):
        raise WfError("journal entry is not an object")
    rel = guard_destination(entry.get("path"))  # type: ignore[arg-type]
    if entry.get("op") not in ("create", "replace", "delete"):
        raise WfError("journal entry %s has an unknown operation" % rel)
    for side in ("before", "after"):
        info = entry.get(side)
        if info is not None and not (isinstance(info, dict) and is_hex_digest(info.get("sha256"))):
            raise WfError("journal entry %s has an invalid %s digest" % (rel, side))
    if entry["op"] in ("replace", "delete") and not entry.get("before"):
        raise WfError("journal entry %s lacks its original digest" % rel)
    if entry["op"] in ("create", "replace") and not entry.get("after"):
        raise WfError("journal entry %s lacks its resulting digest" % rel)
    backup = entry.get("backup")
    if backup is not None and backup != "files/" + rel:
        raise WfError("journal entry %s points to an unexpected backup path" % rel)


def _plan_restore(target: Path, journal: Journal, force: bool) -> Tuple[List[Tuple[str, Dict[str, Any], bool]], List[Dict[str, str]]]:
    steps: List[Tuple[str, Dict[str, Any], bool]] = []
    refused: List[Dict[str, str]] = []
    for entry in reversed(journal.entries):
        rel, op = entry["path"], entry["op"]
        dest = dest_path(target, rel)
        if dest.exists() and not dest.is_file():
            refused.append({"path": rel, "reason": "it is not a regular file any more"})
            continue
        current = _raw_sha(dest)
        before = (entry.get("before") or {}).get("sha256")
        after = (entry.get("after") or {}).get("sha256")
        if op == "create":
            if current is None:
                steps.append(("skip", entry, False))
            elif current == after:
                steps.append(("delete", entry, False))
            else:
                _changed(steps, refused, entry, "delete", force)
        elif op == "replace":
            if current == before:
                steps.append(("skip", entry, False))
            elif current is None or current == after:
                steps.append(("restore", entry, False))
            else:
                _changed(steps, refused, entry, "restore", force)
        else:
            if current == before:
                steps.append(("skip", entry, False))
            elif current is None:
                steps.append(("restore", entry, False))
            else:
                _changed(steps, refused, entry, "restore", force)
    return steps, refused


def _changed(steps: List[Tuple[str, Dict[str, Any], bool]], refused: List[Dict[str, str]], entry: Dict[str, Any], verb: str, force: bool) -> None:
    if force:
        steps.append((verb, entry, True))
    else:
        refused.append({"path": entry["path"], "reason": "changed since the operation (use --force to overwrite; the current content is saved first)"})


def _verify_backups(journal: Journal, steps: List[Tuple[str, Dict[str, Any], bool]]) -> None:
    assert journal.path is not None
    for verb, entry, _forced in steps:
        if verb != "restore":
            continue
        saved = journal.path / Path(*entry["backup"].split("/")) if entry.get("backup") else None
        if saved is None or not saved.is_file() or sha256_bytes(saved.read_bytes()) != entry["before"]["sha256"]:
            raise WfError("the backup copy of %s is missing or damaged; cannot restore it" % entry["path"])


def _restore(target: Path, journal: Journal, force: bool, steps: Optional[List[Tuple[str, Dict[str, Any], bool]]]) -> List[Dict[str, str]]:
    assert journal.path is not None
    if steps is None:
        steps, refused = _plan_restore(target, journal, force)
        if refused:
            raise WfError("cannot restore: " + "; ".join("%s (%s)" % (item["path"], item["reason"]) for item in refused))
    _verify_backups(journal, steps)
    done: List[Dict[str, str]] = []
    for rel in journal.removed_dirs:
        folder = dest_path(target, rel)
        if not folder.exists():
            folder.mkdir(parents=True)
    for verb, entry, forced in steps:
        rel = entry["path"]
        dest = dest_path(target, rel)
        if forced and dest.is_file():
            saved = journal.path / PRE_ROLLBACK_DIR / Path(*rel.split("/"))
            saved.parent.mkdir(parents=True, exist_ok=True)
            write_file(saved, dest.read_bytes())
        if verb == "delete":
            _remove_file(dest)
            done.append({"path": rel, "action": "delete", "reason": "created by the operation"})
        elif verb == "restore":
            dest.parent.mkdir(parents=True, exist_ok=True)
            write_file(dest, (journal.path / Path(*entry["backup"].split("/"))).read_bytes())
            done.append({"path": rel, "action": "restore", "reason": "original content from the backup"})
        else:
            done.append({"path": rel, "action": "skip", "reason": "already in the original state"})
    for rel in sorted(journal.created_dirs, key=lambda item: (-item.count("/"), item)):
        folder = dest_path(target, rel)
        try:
            if folder.is_dir() and not any(folder.iterdir()):
                folder.rmdir()
        except OSError:
            continue
    return done


def rollback(target: Any, backup_id: Optional[str] = None, apply: bool = False, force: bool = False) -> RollbackReport:
    """Restore the state before a recorded operation (dry-run unless ``apply``); refuses when files changed since."""
    root = Path(target).resolve()
    if not root.is_dir():
        raise WfError("target folder not found: %s" % target)
    identifiers = list_backups(root)
    if backup_id is None:
        for candidate in reversed(identifiers):
            journal = load_journal(root, candidate)
            if journal.status != "rolled-back":
                backup_id = candidate
                break
        if backup_id is None:
            raise WfError("nothing to roll back: no unreverted backup under %s" % BACKUP_DIR)
    journal = load_journal(root, backup_id)
    if journal.status == "rolled-back":
        raise WfError("backup %s was already rolled back" % backup_id)
    steps, refused = _plan_restore(root, journal, force)
    report = RollbackReport(backup_id=backup_id, operation=journal.operation, forced=force)
    report.refused = refused
    report.changes = [
        {"path": entry["path"], "action": verb, "reason": "changed since the operation: current content saved first" if forced else ""}
        for verb, entry, forced in steps
    ]
    if refused:
        return report
    _verify_backups(journal, steps)
    if apply:
        report.changes = _restore(root, journal, force, steps)
        journal.status = "rolled-back"
        data = journal.to_dict()
        data["rolled_back_at"] = utc_now()
        write_file(journal.path / JOURNAL_NAME, dumps_json(data))  # type: ignore[operator]
        report.applied = True
    return report


