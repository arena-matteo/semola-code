"""Install engine command line: manifest, detect, adopt, upgrade, rollback, uninstall, adopt-task and doctor.

Every command is a dry-run unless ``--apply`` is given, every command supports ``--json`` and the exit codes
are 0 (ok), 1 (findings: unresolved conflicts, invalid legacy artifacts, doctor problems) and 2 (blocked/usage).
The importable API (``plan_adopt``, ``plan_upgrade``, ``apply_plan``, ``rollback`` ...) is re-exported here.
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional

from wflib.common import EXIT_BLOCKED, EXIT_FAIL, EXIT_OK, WfError
from wflib.inst_apply import RollbackReport, apply_plan, list_backups, rollback
from wflib.inst_detect import detect
from wflib.inst_doctor import run_doctor
from wflib.inst_model import (
    REPORT_FILE,
    UPGRADE_REPORT_FILE,
    Action,
    ArtifactInfo,
    DetectReport,
    Journal,
    Options,
    Plan,
    artifacts_summary,
    coerce_options,
)
from wflib.inst_plan import SECOND_COPY, plan_adopt, plan_uninstall, plan_upgrade
from wflib.inst_scan import scan_artifacts
from wflib.inst_state import load_source, load_state
from wflib.inst_task import adopt_task
from wflib.layout import PRESETS
from wflib.manifest import build_manifest, check_manifest, dumps_manifest, write_manifest

doctor = run_doctor

__all__ = [
    "Action", "ArtifactInfo", "DetectReport", "Journal", "Options", "Plan", "RollbackReport", "adopt_task", "apply_plan",
    "artifacts_summary", "build_manifest", "check_manifest", "coerce_options", "detect", "doctor", "list_backups",
    "load_state", "plan_adopt", "plan_uninstall", "plan_upgrade", "register", "rollback", "run_doctor", "scan_artifacts",
]


# --------------------------------------------------------------------------- output helpers

def _emit(data: Any) -> None:
    print(json.dumps(data, indent=2, ensure_ascii=False))


def _target(args: argparse.Namespace) -> Path:
    return Path(args.target).resolve() if getattr(args, "target", None) else Path.cwd().resolve()


def _flatten(values: Optional[List[Any]]) -> List[str]:
    flat: List[str] = []
    for item in values or []:
        flat.extend(item if isinstance(item, list) else [item])
    return flat


def _guarded(handler: Callable[[argparse.Namespace], int]) -> Callable[[argparse.Namespace], int]:
    """Blocked conditions become exit code 2; with ``--json`` the reason is also printed as a JSON object."""

    def run(args: argparse.Namespace) -> int:
        try:
            return int(handler(args))
        except WfError as error:
            if getattr(args, "json", False):
                _emit({"ok": False, "blocked": True, "error": str(error), "exit_code": EXIT_BLOCKED})
                print("BLOCKED: %s" % error, file=sys.stderr)
                return EXIT_BLOCKED
            raise

    return run


def _print_plan(plan: Plan, dry_run: bool, journal: Optional[Journal], refused: bool = False) -> None:
    mode = "refused, nothing applied" if refused else "dry-run" if dry_run else "applied"
    print("agent-workflow %s (%s)" % (plan.operation, mode))
    print("  target:   %s" % plan.target)
    if plan.source_version:
        print("  template: %s (%s)" % (plan.source_version, plan.source_path))
    if plan.state is not None:
        print("  current:  method %s (install.json)" % plan.state.get("method_version"))
    elif plan.legacy and plan.legacy.get("found"):
        print("  current:  earlier install without state file: %s, %d pristine / %d modified / %d missing of %d known files" % (
            plan.legacy["label"], plan.legacy["pristine"], plan.legacy["modified"], plan.legacy["missing"], plan.legacy["total"]))
    layout = plan.layout
    print("  layout:   %s (agents %s, instructions %s, skills %s, context %s)" % (
        layout.name, layout.agents, layout.instructions, layout.skills, layout.context))
    print("  harness:  %s" % plan.harness)
    unchanged = 0
    for action in plan.actions:
        if action.action == "noop":
            unchanged += 1
            continue
        target_note = " -> %s" % action.write_path if action.write_path else ""
        print("  %-17s %s%s  [%s] %s" % (action.action, action.path, target_note, action.kind, action.reason))
    if unchanged:
        print("  (%d item(s) already up to date)" % unchanged)
    summary = plan.summary()
    print("summary: " + (", ".join("%s %d" % (name, count) for name, count in summary.items()) or "nothing to do"))
    print(artifacts_summary(plan.artifacts)["message"])
    for item in plan.probes:
        extra = " (exit %s)" % item["exit_code"] if item.get("exit_code") is not None else ""
        print("probe: %s -> %s%s" % (item["command"], item.get("status"), extra))
    for text in plan.notes:
        print("note: %s" % text)
    for text in plan.warnings:
        print("WARNING: %s" % text)
    for text in plan.findings:
        print("FINDING: %s" % text)
    if journal is not None and journal.id:
        print("backup: %s/%s (undo with `wf rollback --apply`)" % (".agent-workflow/backup", journal.id))
        for action in plan.actions:
            if action.kind == "report" and action.path in (REPORT_FILE, UPGRADE_REPORT_FILE) and action.mutates:
                print("report: %s" % action.path)
    if refused:
        print("REFUSED: nothing was written; the finding above says why and what to read.")
    elif dry_run:
        print("DRY-RUN: nothing was written. Add --apply to perform these actions." if plan.has_changes else "DRY-RUN: nothing to do.")


def _plan_json(plan: Plan, dry_run: bool, journal: Optional[Journal], refused: bool = False) -> Dict[str, Any]:
    data = plan.to_dict(dry_run=dry_run)
    data["ok"] = True
    if refused:
        data["refused"] = True
    if journal is not None:
        data["applied"] = {"backup_id": journal.id, "status": journal.status, "entries": len(journal.entries)}
    return data


def _finish(plan: Plan, args: argparse.Namespace, journal: Optional[Journal], refused: bool = False) -> int:
    dry_run = refused or not getattr(args, "apply", False)  # a refused --apply changed nothing: report it as a dry-run
    if args.json:
        _emit(_plan_json(plan, dry_run, journal, refused))
    else:
        _print_plan(plan, dry_run, journal, refused)
    return EXIT_FAIL if plan.findings else EXIT_OK


# --------------------------------------------------------------------------- commands

def _manifest_root(value: Optional[str]) -> Path:
    if value:
        return Path(value).resolve()
    skill_dir = Path(__file__).resolve().parent.parent
    for candidate in [skill_dir] + list(skill_dir.parents):
        if (candidate / "VERSION").is_file() and (candidate / "skills").is_dir():
            return candidate
    raise WfError("no template folder found next to this tool: pass --source DIR")


@_guarded
def run_manifest(args: argparse.Namespace) -> int:
    root = _manifest_root(args.source)
    if args.check:
        problems = check_manifest(root)
        if args.json:
            _emit({"ok": not problems, "problems": problems, "source": str(root), "exit_code": EXIT_FAIL if problems else EXIT_OK})
        elif problems:
            print("MANIFEST.json is not current (%d problem(s)):" % len(problems))
            for item in problems:
                print("  " + item)
        else:
            print("MANIFEST.json is current")
        return EXIT_FAIL if problems else EXIT_OK
    if args.write:
        path = write_manifest(root)
        count = len(build_manifest(root)["files"])
        if args.json:
            _emit({"ok": True, "path": str(path), "files": count})
        else:
            print("wrote %s (%d files)" % (path, count))
        return EXIT_OK
    sys.stdout.write(dumps_manifest(build_manifest(root)))
    return EXIT_OK


@_guarded
def run_detect(args: argparse.Namespace) -> int:
    report = detect(_target(args), args.source, _options(args))
    if args.json:
        _emit(dict(report.to_dict(), ok=True))
        return EXIT_OK
    print("agent-workflow detect")
    print("  target:         %s" % report.target)
    print("  template:       %s" % report.source_version)
    if report.installed:
        print("  installed:      yes, method %s, %s layout" % (report.method_version, report.layout_name))
        counts = report.files
        print("  files:          %d managed: %d pristine, %d modified, %d missing" % (
            counts.get("managed", 0), counts.get("pristine", 0), counts.get("modified", 0), counts.get("missing", 0)))
    elif report.legacy and report.legacy.get("found"):
        legacy = report.legacy
        print("  installed:      earlier install without state file: %s (%s layout%s)" % (
            legacy["label"], legacy["layout_name"], "" if legacy["exact"] else ", approximate"))
        print("  files:          %d pristine, %d modified, %d missing of %d known" % (
            legacy["pristine"], legacy["modified"], legacy["missing"], legacy["total"]))
    else:
        print("  installed:      no")
    print("  " + report.artifacts["message"])
    stacks = [stack["id"] for stack in report.discovery.get("stacks", [])]
    print("  stacks:         %s" % (", ".join(stacks) or "none recognised"))
    census = report.discovery.get("census") or {}
    kinds = ["%s %d" % (kind.replace("_", "/"), group["files"]) for kind, group in census.items() if group.get("files")]
    if kinds and not stacks:
        print("  file kinds:     %s" % ", ".join(kinds))
    if report.discovery.get("ai_files"):
        print("  AI files:       %s" % ", ".join(report.discovery["ai_files"][:6]))
    for note in report.notes:
        print("  note: %s" % note)
    print("recommendation: %s" % report.recommendation)
    return EXIT_OK


def _options(args: argparse.Namespace) -> Options:
    return coerce_options({
        "layout": getattr(args, "layout", None),
        "harness": getattr(args, "harness", None),
        "with_hooks": getattr(args, "with_hooks", None),
        "with_docs": getattr(args, "with_docs", None),
        "models": _flatten(getattr(args, "model", None)),
        "model_policy": getattr(args, "model_policy", None),
        "reasoning_effort": _flatten(getattr(args, "reasoning_effort", None)),
        "on_conflict": getattr(args, "on_conflict", None),
        "probes": _flatten(getattr(args, "probe", None)),
        "link_instructions": _flatten(getattr(args, "link_instructions", None)),
        "agents_dir": getattr(args, "agents_dir", None),
        "instructions_dir": getattr(args, "instructions_dir", None),
        "skills_dir": getattr(args, "skills_dir", None),
        "context_file": getattr(args, "context_file", None),
    })


def _run_install(args: argparse.Namespace, operation: str) -> int:
    source = load_source(args.source)
    planner = plan_adopt if operation == "adopt" else plan_upgrade
    plan = planner(source, _target(args), _options(args))
    refused = bool(args.apply) and operation == "adopt" and any(text.startswith(SECOND_COPY) for text in plan.findings)
    journal = apply_plan(plan) if args.apply and not refused else None  # the finding says why: exit 1, nothing changed
    return _finish(plan, args, journal, refused)


@_guarded
def run_adopt(args: argparse.Namespace) -> int:
    return _run_install(args, "adopt")


@_guarded
def run_upgrade(args: argparse.Namespace) -> int:
    return _run_install(args, "upgrade")


@_guarded
def run_uninstall(args: argparse.Namespace) -> int:
    plan = plan_uninstall(_target(args))
    journal = apply_plan(plan) if args.apply else None
    return _finish(plan, args, journal)


@_guarded
def run_rollback(args: argparse.Namespace) -> int:
    report = rollback(_target(args), args.id, apply=args.apply, force=args.force)
    if args.json:
        _emit(dict(report.to_dict(), dry_run=not args.apply))
    else:
        print("agent-workflow rollback (%s) of backup %s (%s)" % ("applied" if report.applied else "dry-run", report.backup_id, report.operation))
        for item in report.changes:
            print("  %-8s %s %s" % (item["action"], item["path"], item.get("reason", "")))
        for item in report.refused:
            print("  REFUSED  %s: %s" % (item["path"], item["reason"]))
        if report.refused:
            print("BLOCKED: files changed since the operation; nothing was restored")
        elif not args.apply:
            print("DRY-RUN: nothing was changed. Add --apply to restore.")
    return report.exit_code


@_guarded
def run_adopt_task(args: argparse.Namespace) -> int:
    result = adopt_task(_target(args), args.slug, base=args.base, note=args.note, paths=_flatten(args.paths))
    if args.json:
        _emit(dict(result, ok=True))
    else:
        print("evidence pack created for task %s:" % result["slug"])
        for rel in result["files"]:
            print("  " + rel)
        print("key files: %d, commits since base: %d, changed files: %d" % (result["key_files"], result["commits"], result["changed_files"]))
        if not result["git"]:
            print("%s: recorded a snapshot of the %d most recently modified files instead" % (result["history"], result["snapshot_files"]))
    return EXIT_OK


@_guarded
def run_doctor_command(args: argparse.Namespace) -> int:
    report = run_doctor(_target(args), selftest=args.selftest)
    if args.json:
        _emit(report)
    else:
        marks = {"ok": "ok     ", "warn": "WARN   ", "problem": "PROBLEM"}
        for item in report["checks"]:
            print("[%s] %s: %s" % (marks.get(item["status"], item["status"]), item["id"], item["message"]))
            for detail in item.get("details", []):
                print("          - %s" % detail)
        print("doctor: %d problem(s), %d warning(s)" % (report["problems"], report["warnings"]))
    return report["exit_code"]


# --------------------------------------------------------------------------- registration

def _add_common(parser: argparse.ArgumentParser, source: bool = True, target: bool = True) -> None:
    if target:
        parser.add_argument("--target", metavar="DIR", help="project folder (default: the current folder)")
    if source:
        parser.add_argument("--source", metavar="DIR", help="template folder (default: the template this tool belongs to)")
    parser.add_argument("--json", action="store_true", help="print the result as JSON")


def _add_layout_options(parser: argparse.ArgumentParser, layout_help: str) -> None:
    parser.add_argument("--layout", choices=sorted(PRESETS), help=layout_help)
    group = parser.add_argument_group(
        "custom layout",
        "Name the locations your AI tool reads. Any of these four options makes the layout 'custom' and records it in "
        "install.json. Locations you do not name come from --layout, else from an earlier install that is found there, "
        "else from the github layout.")
    group.add_argument("--agents-dir", metavar="DIR", help="where the agent files are installed (for example .claude/agents)")
    group.add_argument("--instructions-dir", metavar="DIR", help="where the instruction files are installed")
    group.add_argument("--skills-dir", metavar="DIR", help="where the skills are installed (for example .claude/skills)")
    group.add_argument("--context-file", metavar="FILE", help="the project context file (a draft is written once; an existing file is never overwritten)")


def register(subparsers: Any) -> None:
    conflict_help = "what to do with a file that was modified locally and also changed in the template"

    parser = subparsers.add_parser("manifest", help="build, write (--write) or check (--check) MANIFEST.json of the template")
    parser.add_argument("--source", metavar="DIR", help="template folder (default: the template this tool belongs to)")
    group = parser.add_mutually_exclusive_group()
    group.add_argument("--write", action="store_true", help="write MANIFEST.json in the template folder")
    group.add_argument("--check", action="store_true", help="exit 1 when MANIFEST.json is stale, missing files or lists extra ones")
    parser.add_argument("--json", action="store_true", help="print the result as JSON")
    parser.set_defaults(func=run_manifest)

    parser = subparsers.add_parser("detect", help="read-only report: what is installed here, what to do next")
    _add_common(parser)
    _add_layout_options(parser, "look for an earlier install in this preset layout only")
    parser.set_defaults(func=run_detect)

    parser = subparsers.add_parser("adopt", help="adopt the method in an existing project (dry-run unless --apply)")
    _add_common(parser)
    _add_layout_options(parser, "where agents, instructions and skills live (default: github)")
    parser.add_argument("--harness", choices=("local", "copilot"), help="agent file flavour (default: local)")
    parser.add_argument("--with-hooks", action="store_true", default=None, help="also write the repo-level hooks file")
    parser.add_argument("--with-docs", action="store_true", default=None, help="also install the documentation under .agent-workflow/docs")
    parser.add_argument("--model", action="append", nargs="+", metavar="ROLE=IDS", help='model preference, e.g. "Planner=id1,id2" (opt-in)')
    parser.add_argument("--model-policy", choices=("preferred", "required"), help="how strictly the model preferences apply")
    parser.add_argument("--reasoning-effort", action="append", nargs="+", metavar="ROLE=LEVEL", help='reasoning effort, e.g. "Planner=high"')
    parser.add_argument("--on-conflict", choices=("keep", "replace"), help=conflict_help + " (default: keep, writing <file>.new)")
    parser.add_argument("--probe", action="append", nargs="+", metavar="CMD",
                        help="verification command to run once (only with --apply) and record in the context and report")
    parser.add_argument("--link-instructions", action="append", nargs="+", metavar="FILE",
                        help="add a marked pointer block to this EXISTING instruction file (never created)")
    parser.add_argument("--apply", action="store_true", help="perform the actions (default: only show them)")
    parser.set_defaults(func=run_adopt)

    parser = subparsers.add_parser("upgrade", help="upgrade an installed (or earlier, state-less) method (dry-run unless --apply)")
    _add_common(parser)
    _add_layout_options(parser, "force the layout of an install without state file")
    parser.add_argument("--on-conflict", choices=("keep", "replace", "merge"), help=conflict_help + " (default: keep, writing <file>.new)")
    parser.add_argument("--with-docs", action="store_true", default=None, help="also install the documentation under .agent-workflow/docs")
    parser.add_argument("--apply", action="store_true", help="perform the actions (default: only show them)")
    parser.set_defaults(func=run_upgrade)

    parser = subparsers.add_parser("rollback", help="restore the state before the last (or --id) operation (dry-run unless --apply)")
    _add_common(parser, source=False)
    parser.add_argument("--id", metavar="BACKUP_ID", help="backup to restore (default: the latest one not yet rolled back)")
    parser.add_argument("--apply", action="store_true", help="perform the restore (default: only show it)")
    parser.add_argument("--force", action="store_true", help="also overwrite files changed since (their current content is saved first)")
    parser.set_defaults(func=run_rollback)

    parser = subparsers.add_parser("uninstall", help="remove unmodified managed files and blocks (dry-run unless --apply)")
    _add_common(parser, source=False)
    parser.add_argument("--apply", action="store_true", help="perform the removal (default: only show it)")
    parser.set_defaults(func=run_uninstall)

    parser = subparsers.add_parser("adopt-task", help="write an as-is evidence pack for a task on existing work")
    _add_common(parser, source=False)
    parser.add_argument("slug", help="task slug (folder name below WORKFLOW_HANDOFFS)")
    parser.add_argument("--base", metavar="GITREF", help="git reference the task starts from (commits and diffstat since it)")
    parser.add_argument("--note", help="free text stored in the evidence")
    parser.add_argument("--paths", nargs="+", metavar="PATH", help="files or folders whose digests are recorded (default: changed files)")
    parser.set_defaults(func=run_adopt_task)

    parser = subparsers.add_parser("doctor", help="health check of the installed method (exit 1 when problems are found)")
    _add_common(parser, source=False)
    parser.add_argument("--selftest", action="store_true", help="also run `wf selftest` of the installed copy")
    parser.set_defaults(func=run_doctor_command)
