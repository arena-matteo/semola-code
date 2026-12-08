"""Scaffolding commands: ``new``, ``approve``, ``migrate`` and ``replan``.

``approve`` is HUMAN ONLY: it never runs without an explicit confirmation bound to the plan digest.
"""
from __future__ import annotations

import argparse
import copy
import getpass
import importlib.util
import json
import os
import re
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence

from wflib.common import EXIT_OK, WfError, dump_json, remove_file, require_slug, run_git, task_dir, utc_now
from wflib.digest import plan_digest
from wflib.scf_build import (
    build_brief,
    build_plan,
    build_prompt,
    build_report,
    choose_revision,
    ensure_valid_predecessor,
    write_new,
)
from wflib.scf_common import (
    SKILL_DIR,
    STAGES,
    NoValidator,
    artifact_file_name,
    bullet_list,
    emit_warnings,
    iter_placeholders,
    latest_artifact,
    list_artifacts,
    read_doc,
    rel_to_root,
    resolve_root,
    resolve_user_path,
    validate_file,
    wf_command,
)
from wflib.scf_steps import find_step, load_approved_plan


# --------------------------------------------------------------------------- new

def new_artifact(
    root: Any,
    stage: str,
    slug: str,
    *,
    revision: Optional[int] = None,
    objective: Optional[str] = None,
    task_class: Optional[str] = None,
    allow: Optional[Sequence[str]] = None,
    plan: Any = None,
    step: Optional[str] = None,
    cycles: Optional[int] = None,
    prefer_root: bool = True,
    err: Any = None,
) -> Path:
    """Write the next free revision of a skeleton and return its path (never overwrites)."""
    root = Path(root).resolve()
    err = err or sys.stderr
    if stage not in STAGES:
        raise WfError("stage must be one of: %s" % ", ".join(STAGES))
    require_slug(slug)
    if stage != "brief" and (objective is not None or task_class is not None or allow):
        raise WfError("--objective, --task-class and --allow are only valid for 'brief'")
    if stage != "report" and (plan is not None or step is not None or cycles is not None):
        raise WfError("--plan, --step and --cycles are only valid for 'report'")
    directory = task_dir(root, slug)
    artifacts = list_artifacts(directory)
    report_step: Optional[str] = None
    if stage == "brief":
        number = choose_revision(directory, stage, revision)
        document = build_brief(root, slug, number, objective=objective, task_class=task_class, allow=allow)
    elif stage == "prompt":
        previous = latest_artifact(artifacts, "brief")
        if previous is None:
            raise WfError("no brief in WORKFLOW_HANDOFFS/%s: run `wf new brief %s` first" % (slug, slug))
        brief = ensure_valid_predecessor(root, previous.path, "brief", slug, err)
        number = choose_revision(directory, stage, revision)
        document = build_prompt(root, slug, number, previous.path, brief)
    elif stage == "plan":
        previous = latest_artifact(artifacts, "prompt")
        if previous is None:
            raise WfError("no prompt in WORKFLOW_HANDOFFS/%s: run `wf new prompt %s` first" % (slug, slug))
        prompt = ensure_valid_predecessor(root, previous.path, "prompt", slug, err)
        number = choose_revision(directory, stage, revision)
        document = build_plan(root, slug, number, previous.path, prompt)
    else:
        if plan is None or step is None:
            raise WfError("a report needs --plan <approved plan> and --step <step id>")
        reference = load_approved_plan(root, plan, prefer_root=prefer_root)
        emit_warnings(err, reference.warnings)
        if reference.doc["task_id"] != slug:
            raise WfError("the plan belongs to task %r, not %r" % (reference.doc["task_id"], slug))
        find_step(reference.doc, step)
        report_step = step
        number = choose_revision(directory, stage, revision, step)
        document = build_report(
            root, slug, number, plan_rel=reference.rel, plan_sha=reference.sha256, plan=reference.doc,
            step_id=step, cycles=cycles or 0,
        )
    return write_new(directory / artifact_file_name(stage, number, report_step), document)


def run_new(args: argparse.Namespace) -> int:
    root = resolve_root(args.root)
    path = new_artifact(
        root, args.stage, args.slug, revision=args.revision, objective=args.objective,
        task_class=args.task_class, allow=args.allow, plan=args.plan, step=args.step, cycles=args.cycles,
        prefer_root=args.root is not None,
    )
    document = json.loads(path.read_text(encoding="utf-8"))
    placeholders = list(iter_placeholders(document))
    rel = rel_to_root(root, path)
    print("Created %s" % rel)
    print("  schema %s | handoff_id %s | revision %s" % (
        document["schema_version"], document["handoff_id"], document["revision"]))
    if placeholders:
        print("  Replace the %d placeholder(s) before validating:" % len(placeholders))
        for where, text in placeholders:
            print("    %s = %s" % (where, text))
    print("  Validate: %s validate %s --check-files" % (wf_command(root), rel))
    return EXIT_OK


# --------------------------------------------------------------------------- approve

_DRAFT_RE = re.compile(r"^plan\.r(\d+)\.json$")


def default_approver(root: Path) -> str:
    """``WF_APPROVER``, else ``git config user.name``, else the OS user."""
    value = os.environ.get("WF_APPROVER", "").strip()
    if value:
        return value
    result = run_git(root, "config", "user.name")
    if result and result[0] == 0 and result[1].strip():
        return result[1].strip()
    try:
        return getpass.getuser()
    except Exception:  # no usable login name in this environment
        return "unknown"


def review_lines(document: Dict[str, Any], rel: str, digest: str) -> List[str]:
    payload = document["payload"]
    risk = payload.get("risk")
    execution = payload.get("execution")
    steps = payload["steps"]
    lines = [
        "=== PLAN REVIEW - human approval only ===",
        "Task:        %s" % document["task_id"],
        "Plan:        %s (revision %d, schema %s)" % (rel, document["revision"], document["schema_version"]),
        "Objective:   %s" % document["intent"]["objective"],
        "Task class:  %s" % document["intent"]["task_class"],
    ]
    if risk:
        lines.append("Risk:        %s - %s" % (risk["level"], "; ".join(risk["triggers"]) or "no trigger listed"))
    else:
        lines.append("Risk:        not recorded in this plan")
    if execution and execution["mode"] == "batch":
        lines.append("Execution:   batch of %d steps (%s)" % (len(execution["steps"]), ", ".join(execution["steps"])))
    else:
        lines.append("Execution:   one step per Executor invocation")
    lines.append("Scope:       %s" % (", ".join(document["scope"]["allowed_paths"]) or "(no allowed paths)"))
    lines.append("Criteria:    %d" % len(document["acceptance_criteria"]))
    lines.append("Steps:       %d" % len(steps))
    for step in steps:
        check = step["verification"]
        lines.append("  [%s] %s" % (step["id"], step["action"]))
        lines.append("      paths:       %s" % ", ".join(step["paths"]))
        if step["depends_on"]:
            lines.append("      depends on:  %s" % ", ".join(step["depends_on"]))
        lines.append("      acceptance:  %s" % ", ".join(step["acceptance_refs"]))
        lines.append("      check (%s): %s" % (check["kind"], check["instruction"]))
        lines.append("      expected:    %s" % check["expected_result"])
        if check.get("match"):
            lines.append("      match:       %s" % json.dumps(check["match"], sort_keys=True))
    lines.append("Digest:      %s (sha256 of the reviewable content; confirmation token = first 8 characters)" % digest[:12])
    return lines


def _confirm(digest: str, revision: int, confirm: Optional[str], interactive: Optional[bool]) -> str:
    """Return how the human confirmed, or raise ``WfError``."""
    token = digest[:8]
    if confirm is not None:
        if str(confirm).strip().lower() != token:
            raise WfError(
                "confirmation does not match this plan: --confirm must be the first 8 hex characters of the digest "
                "shown in the review; nothing was approved"
            )
        return "explicit --confirm %s" % token
    tty = bool(getattr(sys.stdin, "isatty", lambda: False)()) if interactive is None else bool(interactive)
    if not tty:
        raise WfError(
            "approval needs a human: run `wf approve` in a terminal, or pass --confirm %s after reviewing the plan "
            "(non-interactive without --confirm is refused); nothing was approved" % token
        )
    try:
        typed = input("Type APPROVE %s to approve revision %d: " % (token, revision))
    except EOFError:
        typed = ""
    if typed.strip().lower() != "approve %s" % token:
        raise WfError("the confirmation text did not match; nothing was approved")
    return "typed APPROVE %s in an interactive terminal" % token


def approve_plan(
    root: Any,
    draft: Any,
    *,
    approver: str,
    statement: Optional[str] = None,
    source_ref: Optional[str] = None,
    confirm: Optional[str] = None,
    interactive: Optional[bool] = None,
    prefer_root: bool = True,
    out: Any = None,
    err: Any = None,
) -> Path:
    """Write ``plan.r<N>.approved.json`` for a reviewed pending draft; the confirmation is mandatory."""
    root = Path(root).resolve()
    out = out or sys.stdout
    err = err or sys.stderr
    if not str(approver or "").strip():
        raise WfError("an approver name is required (--approver, WF_APPROVER or git user.name)")
    approver = approver.strip()
    path = resolve_user_path(root, draft, prefer_root=prefer_root)
    if not path.is_file():
        raise WfError("plan draft not found: %s" % (draft,))
    rel = rel_to_root(root, path, "plan draft")
    match = _DRAFT_RE.match(path.name)
    if not match:
        raise WfError("%s is not a plan draft: only a file named plan.r<N>.json can be approved" % path.name)
    result = validate_file(path, root, check_files=True)
    if result.errors:
        raise WfError("plan draft %s does not validate:\n%s" % (rel, bullet_list(result.errors)))
    document = result.document
    revision = document["revision"]
    if document["stage"] != "plan" or revision != int(match.group(1)):
        raise WfError("%s is not the plan draft of revision %s" % (path.name, match.group(1)))
    status = document["approval"]["status"]
    if status != "pending":
        raise WfError("plan draft %s is %s; only a pending draft can be approved" % (rel, status))
    if document["context"]["blocking_unknowns"]:
        raise WfError(
            "plan draft %s has blocking unknowns; resolve them in a new revision first:\n%s"
            % (rel, bullet_list(document["context"]["blocking_unknowns"]))
        )
    target = path.with_name("plan.r%d.approved.json" % revision)
    if target.exists():
        raise WfError("refusing to overwrite %s" % target.name)
    digest = plan_digest(document)
    for line in review_lines(document, rel, digest):
        print(line, file=out)
    emit_warnings(err, result.warnings)
    how = _confirm(digest, revision, confirm, interactive)
    legacy = document["schema_version"] == "1.0"
    risk = document["payload"].get("risk")
    default_statement = "%s reviewed plan revision %d (digest %s) and approved it with `wf approve` (%s)." % (
        approver, revision, digest[:12], how)
    if risk and risk["level"] == "HIGH":
        default_statement += " HIGH-risk triggers acknowledged: %s." % "; ".join(risk["triggers"])
    text = default_statement
    if statement and statement.strip():
        text = statement.strip() if not legacy else "%s (approved by %s)" % (statement.strip(), approver)
    now = utc_now()
    evidence: Dict[str, Any] = {
        "source_ref": (source_ref or "").strip() or "wf approve %s" % rel,
        "statement": text,
        "approved_revision": revision,
    }
    if legacy:
        print(
            "NOTE: legacy schema 1.0 plan: this approval is not bound to the plan content and cannot record "
            "the approver; re-plan as schema 2.0 (`wf migrate`) to get a content-bound approval.",
            file=err,
        )
    else:
        evidence.update({"approved_sha256": digest, "approved_by": approver, "approved_at": now})
    snapshot = copy.deepcopy(document)
    snapshot["handoff_id"] = "%s.plan.r%d.approved" % (document["task_id"], revision)
    snapshot["created_at"] = now
    snapshot["approval"] = {"status": "approved", "evidence": evidence}
    dump_json(target, snapshot)
    try:
        verdict = validate_file(target, root, check_files=True, require_approved_plan=True)
        problems = list(verdict.errors)
    except WfError as error:
        problems = [str(error)]
    if problems:
        remove_file(target)
        raise WfError("the approved snapshot does not validate and was removed:\n%s" % bullet_list(problems))
    print("APPROVED %s (digest %s)" % (rel_to_root(root, target), digest[:12]), file=out)
    return target


def run_approve(args: argparse.Namespace) -> int:
    root = resolve_root(args.root)
    approve_plan(
        root, args.plan, approver=args.approver or default_approver(root), statement=args.statement,
        source_ref=args.source_ref, confirm=args.confirm, prefer_root=args.root is not None,
    )
    return EXIT_OK


def register(subparsers: Any) -> None:
    parser = subparsers.add_parser("new", help="scaffold the next revision of a brief, prompt, plan or report skeleton")
    parser.add_argument("stage", choices=list(STAGES))
    parser.add_argument("slug", help="task slug (directory below WORKFLOW_HANDOFFS)")
    parser.add_argument("--revision", type=int, help="explicit revision (default: next free; never overwrites)")
    parser.add_argument("--objective", help="brief only: the objective sentence")
    parser.add_argument("--task-class", choices=["question", "small_change", "substantial"], help="brief only")
    parser.add_argument("--allow", nargs="+", action="extend", metavar="PATH", help="brief only: allowed paths")
    parser.add_argument("--plan", help="report only: the approved plan snapshot")
    parser.add_argument("--step", help="report only: the executed step id")
    parser.add_argument("--cycles", type=int, help="report only: correction cycles used (0-5)")
    parser.add_argument("--root", help="project root (default: nearest workflow/git root)")
    parser.set_defaults(func=run_new)
    parser = subparsers.add_parser(
        "approve", help="HUMAN ONLY: approve a reviewed plan draft (writes plan.r<N>.approved.json)"
    )
    parser.add_argument("plan", help="plan.r<N>.json draft")
    parser.add_argument("--approver", help="approver name (default: WF_APPROVER, git user.name, OS user)")
    parser.add_argument("--statement", help="the approver's own approval statement")
    parser.add_argument("--source-ref", help="resolvable reference of the approval event")
    parser.add_argument("--confirm", metavar="DIGEST8", help="first 8 characters of the digest shown in the review")
    parser.add_argument("--root", help="project root (default: nearest workflow/git root)")
    parser.set_defaults(func=run_approve)
    register_more(subparsers)


def register_more(subparsers: Any) -> None:
    parser = subparsers.add_parser(
        "migrate", help="convert an UNAPPROVED schema 1.0 brief/prompt/plan draft into a new schema 2.0 revision"
    )
    parser.add_argument("draft", help="the unapproved schema 1.0 draft (brief/prompt/plan .json)")
    parser.add_argument("--root", help="project root (default: nearest workflow/git root)")
    parser.set_defaults(func=run_migrate)
    parser = subparsers.add_parser(
        "replan", help="print the skeleton of the change record `replan` section for two plan revisions"
    )
    parser.add_argument("old_plan", help="baseline plan (approved snapshot)")
    parser.add_argument("new_plan", help="new plan revision")
    parser.add_argument("--root", help="project root (default: nearest workflow/git root)")
    parser.set_defaults(func=run_replan)


# --------------------------------------------------------------------------- migrate

RISK_PLACEHOLDER = {
    "level": "MEDIUM",
    "triggers": ["<FILL: matched risk trigger from skills/approval-gate, or why no higher trigger applies>"],
}


def migrate_draft(root: Any, draft: Any, *, prefer_root: bool = True, err: Any = None) -> Path:
    """Write a schema 2.0 revision (next free number) from an unapproved 1.0 draft; the draft is untouched."""
    root = Path(root).resolve()
    err = err or sys.stderr
    path = resolve_user_path(root, draft, prefer_root=prefer_root)
    if not path.is_file():
        raise WfError("draft not found: %s" % (draft,))
    document = read_doc(path)
    version, stage = document.get("schema_version"), document.get("stage")
    if version == "2.0":
        raise WfError("%s is already schema 2.0; nothing to migrate" % path.name)
    if version != "1.0":
        raise WfError("unsupported schema_version %r: only schema 1.0 drafts are migrated" % (version,))
    if stage == "report":
        raise WfError("reports are execution evidence and are never migrated")
    if stage not in ("brief", "prompt", "plan"):
        raise WfError("unsupported stage %r" % (stage,))
    if (
        not isinstance(document.get("task_id"), str)
        or not isinstance(document.get("revision"), int)
        or not isinstance(document.get("payload"), dict)
        or not isinstance(document.get("approval") or {}, dict)
    ):
        raise WfError("%s is not a schema 1.0 envelope: task_id, revision, approval or payload is missing" % path.name)
    approval = document.get("approval") or {}
    if approval.get("status") == "approved" or path.name.endswith(".approved.json"):
        raise WfError(
            "%s is approved: an approval belongs to its exact revision and is never migrated; migrate the "
            "unapproved draft instead and approve the new revision with `wf approve`" % path.name
        )
    try:
        source = validate_file(path, root)
    except NoValidator as error:
        print("WARNING: %s; the 1.0 draft was not validated" % error, file=err)
    else:
        if source.errors:
            raise WfError("the 1.0 draft does not validate; fix it first:\n%s" % bullet_list(source.errors))
    directory = path.parent
    revision = max(
        [item.revision for item in list_artifacts(directory) if item.stage == stage] + [document["revision"]]
    ) + 1
    migrated = copy.deepcopy(document)
    migrated["schema_version"] = "2.0"
    migrated["revision"] = revision
    migrated["handoff_id"] = "%s.%s.r%d" % (document["task_id"], stage, revision)
    migrated["created_at"] = utc_now()
    migrated["approval"] = {"status": "pending", "evidence": None}
    if stage == "plan":
        payload: Dict[str, Any] = {}
        for key, value in migrated["payload"].items():
            payload[key] = value
            if key == "decision_record":
                payload["risk"] = copy.deepcopy(RISK_PLACEHOLDER)
        payload.setdefault("risk", copy.deepcopy(RISK_PLACEHOLDER))
        migrated["payload"] = payload
    target = write_new(directory / artifact_file_name(stage, revision), migrated)
    try:
        verdict = validate_file(target, root)
    except NoValidator:
        pass
    else:
        unexpected = [error for error in verdict.errors if "unresolved placeholder" not in error]
        if unexpected:
            remove_file(target)
            raise WfError("the migrated document is not valid schema 2.0 and was removed:\n%s" % bullet_list(unexpected))
    return target


def run_migrate(args: argparse.Namespace) -> int:
    root = resolve_root(args.root)
    target = migrate_draft(root, args.draft, prefer_root=args.root is not None)
    document = json.loads(target.read_text(encoding="utf-8"))
    rel = rel_to_root(root, target)
    print("Created %s (schema 2.0, revision %d, approval pending); the 1.0 draft is unchanged" % (rel, document["revision"]))
    placeholders = list(iter_placeholders(document))
    if placeholders:
        print("  Fill in before validating or approving:")
        for where, text in placeholders:
            print("    %s = %s" % (where, text))
    print("  Validate: %s validate %s --check-files" % (wf_command(root), rel))
    if document["stage"] == "plan":
        print("  Then review and approve it yourself: %s approve %s" % (wf_command(root), rel))
    return EXIT_OK


# --------------------------------------------------------------------------- replan

def load_certifier(root: Path) -> Any:
    """The change-assurance certifier, imported by file path (it lives next to this skill)."""
    candidates = [
        SKILL_DIR.parent / "change-assurance" / "certify_change.py",
        root / "skills" / "change-assurance" / "certify_change.py",
        root / ".github" / "skills" / "change-assurance" / "certify_change.py",
    ]
    for candidate in candidates:
        if candidate.is_file():
            spec = importlib.util.spec_from_file_location("wf_certify_change", str(candidate))
            if spec is None or spec.loader is None:
                break
            module = importlib.util.module_from_spec(spec)
            previous = sys.dont_write_bytecode
            sys.dont_write_bytecode = True  # importing must not leave a cache folder in the other skill
            try:
                spec.loader.exec_module(module)
            finally:
                sys.dont_write_bytecode = previous
            return module
    raise WfError(
        "the change-assurance certifier (skills/change-assurance/certify_change.py) was not found; looked in: %s"
        % ", ".join(str(item) for item in candidates)
    )


def replan_skeleton(root: Any, old: Any, new: Any, *, prefer_root: bool = True) -> List[Dict[str, Any]]:
    """Entries for the change record ``replan`` section: every difference the certifier will recompute."""
    root = Path(root).resolve()
    documents = []
    for value in (old, new):
        path = resolve_user_path(root, value, prefer_root=prefer_root)
        if not path.is_file():
            raise WfError("plan not found: %s" % (value,))
        document = read_doc(path)
        steps = (document.get("payload") or {}).get("steps")
        if document.get("stage") != "plan" or not isinstance(steps, list):
            raise WfError("%s is not a plan envelope" % path.name)
        documents.append(document)
    old_doc, new_doc = documents
    if old_doc.get("task_id") != new_doc.get("task_id"):
        raise WfError("the plans belong to different tasks (%r, %r)" % (old_doc.get("task_id"), new_doc.get("task_id")))
    try:
        old_steps = {step["id"]: step for step in old_doc["payload"]["steps"]}
        new_steps = {step["id"]: step for step in new_doc["payload"]["steps"]}
    except (KeyError, TypeError) as error:
        raise WfError("every step of a plan needs an id") from error
    flags = load_certifier(root).compute_diff(old_steps, new_steps)
    entries: List[Dict[str, Any]] = []
    for step_id in list(new_steps) + [item for item in old_steps if item not in new_steps]:
        if step_id not in flags:
            continue
        entry: Dict[str, Any] = {"step_id": step_id, "disposition": sorted(flags[step_id]), "reason": "<FILL: reason>"}
        if "added" in flags[step_id]:
            entry["role"] = "<FILL: pin|baseline|change|verify|post|certify>"
        entries.append(entry)
    return entries


def run_replan(args: argparse.Namespace) -> int:
    root = resolve_root(args.root)
    entries = replan_skeleton(root, args.old_plan, args.new_plan, prefer_root=args.root is not None)
    print(json.dumps(entries, indent=2, ensure_ascii=False))
    if not entries:
        print("NOTE: the plans have identical steps; there is nothing to declare.", file=sys.stderr)
    print(
        "NOTE: add `reopened` entries by hand for completed steps that touch the impacted scope; "
        "the certifier recomputes the other dispositions and rejects any mismatch.",
        file=sys.stderr,
    )
    return EXIT_OK
