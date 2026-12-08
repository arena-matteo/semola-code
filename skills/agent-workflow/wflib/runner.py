"""Execution commands: ``step`` (start | finish | status), ``report``, ``check`` and ``run-suite``."""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Tuple

from wflib.common import EXIT_FAIL, EXIT_OK, WfError, dump_json, in_scope, load_json, sha256_file, task_dir, utc_now
from wflib.scf_baseline import (  # noqa: F401  (read_marker and compute_changed_paths are part of the API)
    capture_baseline,
    compute_changed_paths,
    delete_marker,
    read_marker,
    write_marker,
)
from wflib.scf_build import RESULT_STATUSES, build_report, choose_revision, write_new
from wflib.scf_check import run_check
from wflib.scf_common import (
    PLACEHOLDER_PREFIX,
    artifact_file_name,
    bullet_list,
    emit_warnings,
    iter_placeholders,
    rel_to_root,
    resolve_root,
    resolve_user_path,
    validate_file,
    wf_command,
)
from wflib.scf_steps import find_step, load_approved_plan, preflight, step_states
from wflib.scf_suite import build_run, executed_at, parse_junit, parse_trx, resolve_duplicates, workspace_ref


# --------------------------------------------------------------------------- step start / finish / status

def start_step(
    root: Any, plan: Any, step_id: str, *, force: bool = False, prefer_root: bool = True, out: Any = None, err: Any = None
) -> Dict[str, Any]:
    """Run the Executor preflight, snapshot the baseline and write ``.active-step.json``; returns the marker."""
    root = Path(root).resolve()
    out = out or sys.stdout
    err = err or sys.stderr
    checked = preflight(root, plan, step_id, prefer_root=prefer_root)
    emit_warnings(err, checked.warnings)
    slug = checked.plan.doc["task_id"]
    try:
        existing = read_marker(root, slug)
    except WfError:
        if not force:
            raise
        existing = None  # --force replaces a marker that cannot even be read
    if existing is not None:
        if (existing["plan_path"], existing["plan_sha256"], existing["step_id"]) == (
            checked.plan.rel, checked.plan.sha256, step_id
        ):
            print("Step %s is already active since %s; its original baseline is kept." % (step_id, existing["started_at"]), file=out)
            return existing
        if not force:
            raise WfError(
                "step %s of %s is still active for task %s (started %s); finish it with `wf step finish %s` "
                "or pass --force to replace the marker" % (
                    existing["step_id"], existing["plan_path"], slug, existing["started_at"], slug)
            )
    paths = list(checked.step["paths"])
    marker = {
        "schema": 1,
        "task_id": slug,
        "plan_path": checked.plan.rel,
        "plan_sha256": checked.plan.sha256,
        "step_id": step_id,
        "allowed_paths": paths,
        "started_at": utc_now(),
        "baseline": capture_baseline(root, paths),
    }
    write_marker(root, marker)
    print("Preflight OK: %s (revision %d) step %s - %s" % (
        checked.plan.rel, checked.plan.doc["revision"], step_id, checked.step["action"]), file=out)
    print("  allowed paths: %s" % ", ".join(paths), file=out)
    print("  baseline: %s (%d file(s))" % (
        "git working tree" if marker["baseline"]["git"] else "files below the allowed paths", len(marker["baseline"]["files"])), file=out)
    if checked.batch:
        print(
            "  batch (informational): LOW-risk steps %s may share one invocation; each still needs its own PASS report"
            % ", ".join(checked.batch), file=out)
    print("  next: run the narrow check (`%s check %s %s`), then `%s report %s ...`, then `%s step finish %s`" % (
        wf_command(root), checked.plan.rel, step_id, wf_command(root), slug, wf_command(root), slug), file=out)
    return marker


def finish_step(root: Any, slug: str, *, keep: bool = False, out: Any = None, err: Any = None) -> List[str]:
    """Compute ``changed_paths`` against the baseline, print them as a JSON array and delete the marker."""
    root = Path(root).resolve()
    out = out or sys.stdout
    err = err or sys.stderr
    marker = read_marker(root, slug)
    if marker is None:
        raise WfError("no active step for task %r" % slug)
    changed = compute_changed_paths(root, marker)
    outside = [item for item in changed if not in_scope(item, marker["allowed_paths"])]
    if outside:
        print("WARNING: %d changed path(s) lie outside the step paths (the report will be rejected): %s" % (
            len(outside), ", ".join(outside)), file=err)
    print(json.dumps(changed, indent=2, ensure_ascii=False), file=out)
    if not keep:
        delete_marker(root, slug)
    return changed


def run_step(args: argparse.Namespace) -> int:
    root = resolve_root(args.root)
    prefer_root = args.root is not None
    if args.step_command == "start":
        start_step(root, args.plan, args.step_id, force=args.force, prefer_root=prefer_root)
        return EXIT_OK
    if args.step_command == "finish":
        finish_step(root, args.slug, keep=args.keep)
        return EXIT_OK
    marker = read_marker(root, args.slug)
    changed = compute_changed_paths(root, marker) if marker is not None else []
    if args.json:
        print(json.dumps({"active": marker is not None, "marker": marker, "changed_paths": changed}, indent=2, ensure_ascii=False))
    elif marker is None:
        print("No active step for task %s." % args.slug)
    else:
        print("Active step %s of %s (started %s)" % (marker["step_id"], marker["plan_path"], marker["started_at"]))
        print("  allowed paths: %s" % ", ".join(marker["allowed_paths"]))
        print("  changed so far: %s" % (", ".join(changed) or "(nothing)"))
    return EXIT_OK


# --------------------------------------------------------------------------- report

def parse_result_spec(text: str) -> Tuple[str, str, Optional[str]]:
    """``CRITERION=STATUS[:evidence-file]`` -> ``(criterion, status, evidence file or None)``."""
    criterion, separator, rest = str(text).partition("=")
    status, _, evidence = rest.partition(":")
    status = status.strip().upper()
    if not separator or not criterion.strip() or status not in RESULT_STATUSES:
        raise WfError("--result must look like CRITERION=PASS|FAIL|BLOCKED[:evidence-file]; got %r" % (text,))
    return criterion.strip(), status, (evidence.strip() or None)


def evidence_result(
    root: Path, evidence_arg: str, plan: Any, step_id: str, criterion: str, status: str, prefer_root: bool
) -> Dict[str, Any]:
    """Result row (status, evidence text, evidence_ref) taken from a `wf check` evidence file."""
    path = resolve_user_path(root, evidence_arg, prefer_root=prefer_root)
    if not path.is_file():
        raise WfError("evidence file not found: %s" % evidence_arg)
    rel = rel_to_root(root, path, "evidence file")
    try:
        evidence = load_json(path)
        wanted = (plan.doc["task_id"], step_id, criterion, plan.sha256)
        found = (evidence["task_id"], evidence["step_id"], evidence["criterion_ref"], evidence["plan_sha256"])
        digest = evidence["output_sha256"]
    except (OSError, ValueError, KeyError, TypeError) as error:
        raise WfError("%s is not a `wf check` evidence file (%s)" % (rel, error)) from error
    if found != wanted:
        raise WfError("%s belongs to another task, step, criterion or plan revision (%s)" % (rel, " / ".join(map(str, found))))
    if status == "PASS" and (evidence.get("timed_out") or evidence.get("match_result") is False):
        raise WfError("cannot report PASS for %s: its evidence shows a timeout or a failed match" % criterion)
    code = evidence.get("exit_code")
    return {
        "status": status,
        "evidence": "exit_code=%s; output_sha256=%s" % ("timeout" if code is None else code, digest),
        "evidence_ref": {"path": rel, "sha256": sha256_file(path)},
    }


def create_report(
    root: Any,
    slug: str,
    plan: Any,
    step_id: str,
    *,
    cycles: int = 0,
    status: Optional[str] = None,
    results: Optional[Sequence[str]] = None,
    prefer_root: bool = True,
    out: Any = None,
    err: Any = None,
) -> Path:
    """Report skeleton with ``changed_paths`` from the active-step marker; PASS is never invented."""
    root = Path(root).resolve()
    err = err or sys.stderr
    reference = load_approved_plan(root, plan, prefer_root=prefer_root)
    emit_warnings(err, reference.warnings)
    if reference.doc["task_id"] != slug:
        raise WfError("the plan belongs to task %r, not %r" % (reference.doc["task_id"], slug))
    step = find_step(reference.doc, step_id)
    declared = (status or "BLOCKED").upper()
    if declared not in RESULT_STATUSES:
        raise WfError("--status must be one of: %s" % ", ".join(RESULT_STATUSES))
    rows: Dict[str, Dict[str, Any]] = {}
    for spec in results or []:
        criterion, result_status, evidence = parse_result_spec(spec)
        if criterion not in step["acceptance_refs"]:
            raise WfError("criterion %r is not covered by step %r (criteria: %s)" % (
                criterion, step_id, ", ".join(step["acceptance_refs"])))
        if criterion in rows:
            raise WfError("--result given twice for criterion %r" % criterion)
        rows[criterion] = (
            evidence_result(root, evidence, reference, step_id, criterion, result_status, prefer_root)
            if evidence else {"status": result_status}
        )
    if declared == "PASS":
        missing = [item for item in step["acceptance_refs"] if rows.get(item, {}).get("status") != "PASS"]
        if missing:
            raise WfError("a PASS report needs --result <criterion>=PASS[:evidence] for every criterion; not PASS: %s" % ", ".join(missing))
        states = step_states(root, reference)
        for dependency in step["depends_on"]:
            if states[dependency].state != "PASS":
                raise WfError("cannot report PASS: dependency %r has no valid PASS report" % dependency)
    elif rows and all(row["status"] == "PASS" for row in rows.values()) and len(rows) == len(step["acceptance_refs"]):
        print("NOTE: every criterion is PASS but the overall status is %s; add --status PASS when the step is complete" % declared, file=err)
    changed: List[str] = []
    marker = read_marker(root, slug)
    if marker is None:
        print("NOTE: no active-step marker: changed_paths is empty; list the changed files by hand or use `wf step start`", file=err)
    elif (marker["step_id"], marker["plan_path"], marker["plan_sha256"]) == (step_id, reference.rel, reference.sha256):
        changed = compute_changed_paths(root, marker)
        outside = [item for item in changed if not in_scope(item, step["paths"])]
        if outside:
            print("WARNING: changed path(s) outside the step paths (validation will reject them): %s" % ", ".join(outside), file=err)
    else:
        print("WARNING: the active step is %s of %s, not %s: changed_paths left empty" % (
            marker["step_id"], marker["plan_path"], step_id), file=err)
    directory = task_dir(root, slug)
    number = choose_revision(directory, "report", None, step_id)
    document = build_report(
        root, slug, number, plan_rel=reference.rel, plan_sha=reference.sha256, plan=reference.doc, step_id=step_id,
        cycles=cycles, status=declared, changed_paths=changed, results=rows,
    )
    return write_new(directory / artifact_file_name("report", number, step_id), document)


def run_report(args: argparse.Namespace) -> int:
    root = resolve_root(args.root)
    path = create_report(
        root, args.slug, args.plan, args.step, cycles=args.cycles, status=args.status, results=args.result,
        prefer_root=args.root is not None,
    )
    rel = rel_to_root(root, path)
    document = json.loads(path.read_text(encoding="utf-8"))
    print("Created %s (status %s, correction cycles %d)" % (rel, document["payload"]["status"], document["payload"]["correction_cycles"]))
    placeholders = list(iter_placeholders(document))
    if placeholders:
        print("  Replace the %d placeholder(s) before validating:" % len(placeholders))
        for where, text in placeholders:
            print("    %s = %s" % (where, text))
        print("  Validate: %s validate %s --check-files" % (wf_command(root), rel))
        return EXIT_OK
    verdict = validate_file(path, root, check_files=True)
    if verdict.errors:
        print("INVALID:\n%s" % bullet_list(verdict.errors))
        return EXIT_FAIL
    print("VALID (validate_handoff --check-files)")
    return EXIT_OK


# --------------------------------------------------------------------------- check

def run_check_command(args: argparse.Namespace) -> int:
    root = resolve_root(args.root)
    outcome = run_check(
        root, args.plan, args.step_id, criterion=args.criterion, timeout=args.timeout,
        allow_angle=args.allow_angle, prefer_root=args.root is not None,
    )
    for notice in outcome.notices:
        print("NOTICE: %s" % notice)
    return EXIT_OK if outcome.ok else EXIT_FAIL


# --------------------------------------------------------------------------- run-suite

def build_suite_run(
    root: Any,
    *,
    suite_id: str,
    command: str,
    phase: str,
    out_path: Any,
    junit: Optional[Sequence[Any]] = None,
    trx: Optional[Sequence[Any]] = None,
    reference: Optional[str] = None,
    dedupe: bool = False,
    prefer_root: bool = True,
) -> Tuple[Path, Dict[str, Any]]:
    """Parse JUnit/TRX files into the certifier run file at ``out_path`` (never overwritten)."""
    root = Path(root).resolve()
    if phase not in ("baseline", "post"):
        raise WfError("--phase must be baseline or post")
    for label, value in (("--suite-id", suite_id), ("--command", command)):
        if not str(value).strip():
            raise WfError("%s must not be empty" % label)
        if PLACEHOLDER_PREFIX in str(value):
            raise WfError("%s still contains a placeholder" % label)
    if bool(junit) == bool(trx):
        raise WfError("give exactly one of --junit FILE... or --trx FILE...")
    target = resolve_user_path(root, out_path, prefer_root=prefer_root)
    rel_to_root(root, target, "--out")
    if target.exists():
        raise WfError("refusing to overwrite %s" % out_path)
    files: List[Path] = []
    for value in junit or trx or []:
        path = resolve_user_path(root, value, prefer_root=prefer_root)
        if not path.is_file():
            raise WfError("result file not found: %s" % value)
        files.append(path)
    parse = parse_junit if junit else parse_trx
    tests = [item for path in files for item in parse(path)]
    unique = resolve_duplicates(tests, dedupe)
    run = build_run(
        phase=phase, suite_id=suite_id.strip(), command=command.strip(), tests=unique, executed=executed_at(files),
        reference=reference or workspace_ref(root),
    )
    dump_json(target, run)
    return target, run


def run_suite_command(args: argparse.Namespace) -> int:
    root = resolve_root(args.root)
    target, run = build_suite_run(
        root, suite_id=args.suite_id, command=args.command, phase=args.phase, out_path=args.out,
        junit=args.junit, trx=args.trx, reference=args.workspace_ref, dedupe=args.dedupe,
        prefer_root=args.root is not None,
    )
    counts = {name: sum(1 for item in run["tests"] if item["status"] == name) for name in ("PASS", "FAIL", "SKIP")}
    print("Wrote %s: %d test(s) (%d PASS, %d FAIL, %d SKIP); workspace_ref %s" % (
        rel_to_root(root, target), len(run["tests"]), counts["PASS"], counts["FAIL"], counts["SKIP"], run["workspace_ref"]))
    if not run["tests"]:
        print("WARNING: no test case was found in the result file(s)", file=sys.stderr)
    return EXIT_OK


# --------------------------------------------------------------------------- registration

def register(subparsers: Any) -> None:
    root_help = "project root (default: nearest workflow/git root)"
    parser = subparsers.add_parser("step", help="start, finish or inspect the active step (baseline and changed paths)")
    sub = parser.add_subparsers(dest="step_command", metavar="<start|finish|status>", required=True)
    start = sub.add_parser("start", help="Executor preflight + baseline; writes .active-step.json")
    start.add_argument("plan", help="approved plan snapshot (plan.r<N>.approved.json)")
    start.add_argument("step_id")
    start.add_argument("--force", action="store_true", help="replace the marker of a different active step")
    start.add_argument("--root", help=root_help)
    finish = sub.add_parser("finish", help="print the changed paths as a JSON array and delete the marker")
    finish.add_argument("slug")
    finish.add_argument("--keep", action="store_true", help="keep the marker")
    finish.add_argument("--root", help=root_help)
    status = sub.add_parser("status", help="show the active step of a task")
    status.add_argument("slug")
    status.add_argument("--json", action="store_true")
    status.add_argument("--root", help=root_help)
    parser.set_defaults(func=run_step)

    parser = subparsers.add_parser("report", help="write a report skeleton for a step (never invents PASS)")
    parser.add_argument("slug")
    parser.add_argument("--plan", required=True, help="approved plan snapshot")
    parser.add_argument("--step", required=True, help="the executed step id")
    parser.add_argument("--cycles", type=int, default=0, help="correction cycles used (0-5)")
    parser.add_argument("--status", choices=list(RESULT_STATUSES), help="overall status (default BLOCKED)")
    parser.add_argument("--result", action="append", metavar="CRIT=STATUS[:EVIDENCE]", help="result of one criterion")
    parser.add_argument("--root", help=root_help)
    parser.set_defaults(func=run_report)

    parser = subparsers.add_parser("check", help="run the command criteria of a step and store evidence")
    parser.add_argument("plan", help="approved plan snapshot")
    parser.add_argument("step_id")
    parser.add_argument("--criterion", help="only this criterion")
    parser.add_argument("--timeout", type=float, default=600.0, help="seconds per command (default 600)")
    parser.add_argument("--allow-angle", action="store_true", help="accept <angle-bracket> text such as redirections")
    parser.add_argument("--root", help=root_help)
    parser.set_defaults(func=run_check_command)

    parser = subparsers.add_parser("run-suite", help="turn JUnit/TRX results into a change-assurance run file")
    parser.add_argument("--suite-id", required=True)
    parser.add_argument("--command", required=True, help="the command that produced the results")
    parser.add_argument("--phase", required=True, choices=["baseline", "post"])
    parser.add_argument("--out", required=True, help="run file to create inside the project")
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--junit", nargs="+", action="extend", metavar="FILE")
    group.add_argument("--trx", nargs="+", action="extend", metavar="FILE")
    parser.add_argument("--workspace-ref", help="default: git:<HEAD>[+dirty] or tree:<digest>")
    parser.add_argument("--dedupe", action="store_true", help="suffix duplicate ids with #2, #3, ...")
    parser.add_argument("--root", help=root_help)
    parser.set_defaults(func=run_suite_command)
