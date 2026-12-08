"""Change Assurance certifier.

Deterministically recomputes a quality certificate for a change (fix, change
request, evolution) applied to an already planned/implemented task. It reads
only persisted artifacts (change record, baseline/new plans, executor reports,
regression runs); it never executes commands and never trusts self-declared
verdicts. Standard library only; Python >= 3.9.

Exit codes: 0 certified (possibly with reservations), 1 not certified,
2 blocked (missing/unreadable/malformed/unsupported input).
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path, PurePosixPath

TOOL = "certify_change.py/1.3"
RECORD_VERSIONS = ("1.0", "1.1")
KINDS = {"fix", "change_request", "evolution"}
POLICIES = {"immediate", "before_dependents", "next_milestone", "new_milestone"}
DISPOSITIONS = {"added", "removed", "modified", "reordered", "reopened"}
ROLES = {"pin", "baseline", "change", "post", "verify", "certify"}
RUN_STATUSES = {"PASS", "FAIL", "SKIP"}
REQUIRED_RECORD = [
    "record_version", "change_id", "task_id", "kind", "trigger", "baseline_plan",
    "new_plan", "impact", "insertion", "replan", "regression", "change_criteria",
    "rollback",
]


class Blocked(Exception):
    """Input is missing, unreadable, or unsupported."""


def load_json(path: Path) -> dict:
    try:
        return json.loads(path.read_text(encoding="utf-8-sig"))
    except (OSError, ValueError) as error:
        raise Blocked(f"Cannot read {path}: {error}") from error


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def resolve(root: Path, relative: str) -> Path:
    resolved = (root / relative).resolve()
    if not resolved.is_relative_to(root.resolve()):
        raise Blocked(f"Path escapes workspace: {relative}")
    return resolved


def covered_by(target: str, prefixes: list) -> bool:
    return any(
        target == p.rstrip("/") or target.startswith(p.rstrip("/") + "/")
        for p in prefixes
    )


def intersects(path: str, prefixes: list) -> bool:
    return covered_by(path, prefixes) or any(covered_by(p, [path]) for p in prefixes)


_TS_RE = re.compile(
    r"^(\d{4})-(\d{2})-(\d{2})"
    r"(?:[Tt ](\d{2}):(\d{2})(?::(\d{2})(?:[.,](\d+))?)?)?"
    r"\s*([Zz]|[+-]\d{2}(?::?\d{2})?)?$"
)


def parse_ts(value: str) -> datetime:
    """Aware UTC datetime from an ISO-8601 string (naive values count as UTC); ``ValueError`` otherwise.

    Superset of ``datetime.fromisoformat`` on every supported Python (fractions of any length).
    Kept in sync with ``wflib.common.parse_ts`` (lenient mode).
    """
    if not isinstance(value, str):
        raise ValueError(f"timestamp must be a string: {value!r}")
    text = value.strip()
    try:
        parsed = datetime.fromisoformat(text[:-1] + "+00:00" if text[-1:] in ("Z", "z") else text)
    except ValueError:
        match = _TS_RE.match(text)
        if not match:
            raise ValueError(f"invalid timestamp: {value!r}") from None
        year, month, day, hour, minute, second, fraction, offset = match.groups()
        tzinfo = timezone.utc
        if offset and offset not in ("Z", "z"):
            sign = 1 if offset[0] == "+" else -1
            digits = offset[1:].replace(":", "")
            tzinfo = timezone(sign * timedelta(hours=int(digits[:2]), minutes=int(digits[2:4] or 0)))
        parsed = datetime(
            int(year), int(month), int(day), int(hour or 0), int(minute or 0), int(second or 0),
            int((fraction or "0")[:6].ljust(6, "0")), tzinfo=tzinfo,
        )
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)


def _sort_ts(value) -> datetime:
    """Sort key for report ordering: the parsed instant (unparseable values sort oldest)."""
    try:
        return parse_ts(value).astimezone(timezone.utc)
    except (ValueError, TypeError):
        return datetime.min.replace(tzinfo=timezone.utc)


def gate(gate_id: str, title: str) -> dict:
    return {"id": gate_id, "title": title, "status": "PASS", "details": []}


def fail(g: dict, message: str) -> None:
    g["status"] = "FAIL"
    g["details"].append(message)


def warn(g: dict, message: str) -> None:
    if g["status"] == "PASS":
        g["status"] = "WARN"
    g["details"].append(message)


def nonempty(value) -> bool:
    return isinstance(value, str) and value.strip() != ""


def check_record(record: dict) -> dict:
    g = gate("G1", "Change record integrity")
    missing = [key for key in REQUIRED_RECORD if key not in record]
    if missing:
        fail(g, f"Missing fields: {', '.join(missing)}")
        return g
    if record["record_version"] not in RECORD_VERSIONS:
        fail(g, "Unsupported record_version (expected 1.0 or 1.1)")
    if record["kind"] not in KINDS:
        fail(g, f"kind must be one of {sorted(KINDS)}")
    if not nonempty(record["rollback"]):
        fail(g, "rollback strategy is required")
    trigger = record["trigger"]
    if not (isinstance(trigger, dict) and nonempty(trigger.get("source")) and nonempty(trigger.get("description"))):
        fail(g, "trigger needs source and description")
    for key in ("baseline_plan", "new_plan"):
        ref = record[key]
        if not (isinstance(ref, dict) and nonempty(ref.get("path")) and isinstance(ref.get("revision"), int)):
            fail(g, f"{key} needs path and integer revision")
    impact = record["impact"]
    if not (isinstance(impact, dict) and isinstance(impact.get("affected_paths"), list) and impact["affected_paths"]):
        fail(g, "impact.affected_paths must list at least one path")
    insertion = record["insertion"]
    if not (isinstance(insertion, dict) and insertion.get("policy") in POLICIES and nonempty(insertion.get("rationale"))):
        fail(g, f"insertion needs policy in {sorted(POLICIES)} and a rationale")
    regression = record["regression"]
    needed = ("suite_id", "command", "baseline_run", "post_run")
    if not (isinstance(regression, dict) and all(nonempty(regression.get(key)) for key in needed)):
        fail(g, f"regression needs {', '.join(needed)}")
    if not (isinstance(record["change_criteria"], list) and record["change_criteria"]):
        fail(g, "change_criteria must list the criteria that express the change")
    if not (isinstance(record["replan"], list) and record["replan"]):
        fail(g, "replan must declare every plan difference")
    return g


def step_map(plan: dict) -> dict:
    return {step["id"]: step for step in plan["payload"]["steps"]}


def latest_reports(reports: list, plan_path: str) -> dict:
    """Latest report per step among reports that reference the given plan."""
    latest: dict = {}
    for report in reports:
        ref = report["payload"]["plan_ref"]
        artifact = next((a for a in report.get("artifacts", []) if a["id"] == ref), None)
        if artifact is None or str(PurePosixPath(artifact["path"])) != plan_path:
            continue
        key = (_sort_ts(report.get("created_at")), report.get("revision", 1))
        step_id = report["payload"]["step_id"]
        if step_id not in latest or key >= latest[step_id][0]:
            latest[step_id] = (key, report)
    return {step_id: pair[1] for step_id, pair in latest.items()}


def completed_steps(reports: list, old_plan: dict, old_rel: str, task_dir: Path, root: Path, inputs: list) -> set:
    """Steps of the baseline plan whose latest execution passed.

    A report against the baseline plan always decides. A step without one counts as
    done when its latest report against the newest earlier approved revision of the
    same task that still defines it identically is PASS (completed before the
    baseline revision and unchanged since).
    """
    old_steps = step_map(old_plan)
    old_reports = latest_reports(reports, old_rel)
    done = {s for s, r in old_reports.items() if r["payload"]["status"] == "PASS"}
    pending = set(old_steps) - set(old_reports)
    earlier = []
    for path in task_dir.glob("plan.r*.approved.json"):
        rel = path.resolve().relative_to(root).as_posix()
        plan = load_json(path)
        if (rel != old_rel and plan.get("task_id") == old_plan.get("task_id")
                and (plan.get("approval") or {}).get("status") == "approved"
                and plan.get("revision", 0) < old_plan.get("revision", 0)):
            earlier.append((plan["revision"], rel, plan, path))
    for _, rel, plan, path in sorted(earlier, key=lambda item: item[0], reverse=True):
        if not pending:
            break
        steps = step_map(plan)
        found = latest_reports(reports, rel)
        used = False
        for step_id in sorted(pending):
            if step_id in found and steps.get(step_id) == old_steps[step_id]:
                pending.discard(step_id)
                used = True
                if found[step_id]["payload"]["status"] == "PASS":
                    done.add(step_id)
        if used:
            inputs.append({"role": "earlier_plan", "path": rel, "sha256": sha256(path)})
    return done


def compute_diff(old_steps: dict, new_steps: dict) -> dict:
    flags: dict = {}
    for step_id in new_steps:
        if step_id not in old_steps:
            flags[step_id] = {"added"}
    for step_id in old_steps:
        if step_id not in new_steps:
            flags[step_id] = {"removed"}
    old_order = [s for s in old_steps if s in new_steps]
    new_order = [s for s in new_steps if s in old_steps]
    for step_id in old_order:
        found = set()
        if old_steps[step_id] != new_steps[step_id]:
            found.add("modified")
        if set(old_order[: old_order.index(step_id)]) != set(new_order[: new_order.index(step_id)]):
            found.add("reordered")
        if found:
            flags[step_id] = found
    return flags


def declared_flags(replan: list) -> tuple:
    flags: dict = {}
    roles: dict = {}
    errors: list = []
    for entry in replan:
        step_id = entry.get("step_id")
        raw = entry.get("disposition")
        items = {raw} if isinstance(raw, str) else set(raw or [])
        if not nonempty(step_id) or not items or not items <= DISPOSITIONS:
            errors.append(f"Invalid replan entry: {entry}")
            continue
        if not nonempty(entry.get("reason")):
            errors.append(f"{step_id}: replan entry needs a reason")
        if step_id in flags:
            errors.append(f"{step_id}: duplicate replan entry")
        flags[step_id] = items
        role = entry.get("role")
        if role is not None:
            if role not in ROLES:
                errors.append(f"{step_id}: unknown role {role}")
            roles[step_id] = role
    return flags, roles, errors


def decision_text(new_plan: dict, root: Path, g: dict) -> str:
    """Text that must carry the Contingencies statement.

    `payload.decision_record` is normally the ID of an indexed decision-record artifact
    (THINK file), as validate_handoff.py requires; the statement is then read from that
    file. A literal statement in the field itself is still accepted.
    """
    value = str((new_plan.get("payload") or {}).get("decision_record") or "")
    artifact = next((a for a in new_plan.get("artifacts", []) if a.get("id") == value), None)
    if artifact is None:
        return value
    try:
        return resolve(root, str(PurePosixPath(artifact["path"]))).read_text(encoding="utf-8-sig")
    except (OSError, ValueError, KeyError, Blocked) as error:
        fail(g, f"decision record artifact {value} is unreadable: {error}")
        return ""


def check_lineage(record, old_plan, new_plan, old_path, root: Path) -> dict:
    g = gate("G2", "Plan lineage and approval")
    for label, plan in (("baseline", old_plan), ("new", new_plan)):
        if plan.get("stage") != "plan" or plan.get("task_id") != record["task_id"]:
            fail(g, f"{label} plan is not a plan of task {record['task_id']}")
    if old_plan.get("revision") != record["baseline_plan"]["revision"]:
        fail(g, "Baseline plan revision differs from the record")
    if new_plan.get("revision") != record["new_plan"]["revision"]:
        fail(g, "New plan revision differs from the record")
    if new_plan.get("revision", 0) <= old_plan.get("revision", 0):
        fail(g, "New plan revision must be greater than the baseline revision")
    expected = record["baseline_plan"].get("sha256")
    if expected and sha256(old_path) != expected:
        fail(g, "Baseline plan digest mismatch (stale baseline)")
    approval = new_plan.get("approval", {})
    evidence = approval.get("evidence") or {}
    if approval.get("status") != "approved" or evidence.get("approved_revision") != new_plan.get("revision"):
        fail(g, "New plan revision lacks recorded human approval")
    if old_plan.get("approval", {}).get("status") != "approved":
        fail(g, "Baseline plan was never approved")
    indexed = [str(PurePosixPath(a["path"])) for a in new_plan.get("artifacts", [])]
    if record["_relative_path"] not in indexed:
        fail(g, "New plan does not index the change record as an artifact")
    structured = record.get("contingencies")
    if structured is not None:
        # record_version 1.1: structured statement; takes precedence over the legacy text statement
        mode = structured.get("mode") if isinstance(structured, dict) else None
        deviations = structured.get("deviations") if isinstance(structured, dict) else None
        if mode == "as_written" and not deviations:
            pass
        elif mode == "deviations" and isinstance(deviations, list) and any(nonempty(item) for item in deviations):
            warn(g, "Contingency catalogue applied with declared deviations (human approval of the plan covers them)")
        else:
            fail(g, "record contingencies must be {mode: as_written} or {mode: deviations, deviations: [non-empty list]}")
        return g
    decision = decision_text(new_plan, root, g)
    if re.search(r"Contingencies:\s*K1\.\.K12 apply as written in change-assurance", decision):
        pass
    elif re.search(r"Contingencies:\s*K1\.\.K12 with deviations:\s*\S", decision):
        warn(g, "Contingency catalogue applied with declared deviations (human approval of the plan covers them)")
    else:
        fail(g, "decision record lacks the Contingencies statement (K1..K12 as written, or with deviations)")
    return g


def check_replan(record, old_plan, new_plan, baseline_done: set, flags_out: dict) -> dict:
    g = gate("G3", "Replan integrity and insertion point")
    old_steps, new_steps = step_map(old_plan), step_map(new_plan)
    computed = compute_diff(old_steps, new_steps)
    declared, roles, errors = declared_flags(record["replan"])
    for message in errors:
        fail(g, message)
    for step_id in sorted(set(computed) | set(declared)):
        want = computed.get(step_id, set())
        have = declared.get(step_id, set()) - {"reopened"}
        if want != have:
            fail(g, f"{step_id}: declared {sorted(have) or 'nothing'} but plans differ by {sorted(want) or 'nothing'}")
    for step_id, items in declared.items():
        if "reopened" in items and not (step_id in old_steps and step_id in new_steps):
            fail(g, f"{step_id}: reopened step must exist in both plans")
    for step_id in sorted(baseline_done):
        if "reordered" in computed.get(step_id, set()):
            fail(g, f"{step_id}: completed steps must never be reordered")
    old_criteria = {c["id"] for c in old_plan["acceptance_criteria"]}
    new_criteria = {c["id"] for c in new_plan["acceptance_criteria"]}
    dropped = {item.get("criterion"): item.get("reason") for item in record.get("dropped_criteria", [])}
    for criterion in sorted(old_criteria - new_criteria):
        if nonempty(dropped.get(criterion)):
            warn(g, f"Criterion {criterion} dropped by declaration: {dropped[criterion]}")
        else:
            fail(g, f"Criterion {criterion} silently dropped (declare it in dropped_criteria with a reason)")
    for criterion in record["change_criteria"]:
        if criterion not in new_criteria:
            fail(g, f"change criterion {criterion} is absent from the new plan")
    order = list(new_steps)
    added = [s for s, f in computed.items() if "added" in f and roles.get(s) != "certify"]
    policy = record["insertion"]["policy"]
    anchor = record["insertion"].get("anchor_step")
    pending_old = [s for s in old_steps if s not in baseline_done and s in new_steps]
    if not added:
        fail(g, "A change needs at least one added step")
    elif policy == "immediate":
        later = [order.index(s) for s in pending_old]
        if later and any(order.index(s) > min(later) for s in added):
            fail(g, "immediate policy: added steps must precede every pending baseline step")
    elif policy == "before_dependents":
        if anchor not in new_steps:
            fail(g, "before_dependents policy needs an anchor_step present in the new plan")
        elif any(order.index(s) > order.index(anchor) for s in added):
            fail(g, f"before_dependents policy: added steps must precede {anchor}")
    elif policy == "next_milestone":
        if anchor not in new_steps:
            fail(g, "next_milestone policy needs the anchor_step closing the current milestone")
        elif any(order.index(s) < order.index(anchor) for s in added):
            fail(g, f"next_milestone policy: added steps must follow {anchor}")
    elif policy == "new_milestone":
        common = [order.index(s) for s in order if s in old_steps]
        if common and any(order.index(s) < max(common) for s in added):
            fail(g, "new_milestone policy: added steps must follow every baseline step")
    flags_out.update(computed=computed, declared=declared, roles=roles)
    return g


def check_execution(record, new_plan, new_reports, baseline_done, flags) -> dict:
    g = gate("G4", "Execution completeness and ordering")
    new_steps = step_map(new_plan)
    order = list(new_steps)
    computed, roles = flags["computed"], flags["roles"]
    by_role: dict = {}
    for step_id, role in roles.items():
        by_role.setdefault(role, []).append(step_id)
        if step_id not in new_steps:
            fail(g, f"{step_id}: role assigned to a step absent from the new plan")
    for role in ("baseline", "post"):
        if len(by_role.get(role, [])) != 1:
            fail(g, f"Exactly one step with role '{role}' is required")
    if not by_role.get("change"):
        fail(g, "At least one step with role 'change' is required")
    if g["status"] == "FAIL":
        return g
    base, post = by_role["baseline"][0], by_role["post"][0]
    pins, changes = by_role.get("pin", []), by_role["change"]
    if pins and max(order.index(s) for s in pins) > order.index(base):
        fail(g, "Characterization (pin) steps must precede the baseline run")
    if min(order.index(s) for s in changes) < order.index(base):
        fail(g, "The baseline run must precede every change step")
    if max(order.index(s) for s in changes) > order.index(post):
        fail(g, "The post-change regression run must follow every change step")
    certify_steps = set(by_role.get("certify", []))
    required = [
        s for s in order
        if s not in certify_steps and not (s in baseline_done and not computed.get(s))
    ]
    for step_id in required:
        report = new_reports.get(step_id)
        if report is None:
            fail(g, f"{step_id}: no execution report against the new plan")
        elif report["payload"]["status"] != "PASS":
            fail(g, f"{step_id}: latest report is {report['payload']['status']}")
    if g["status"] == "FAIL":
        return g
    stamps = {s: parse_ts(new_reports[s]["created_at"]) for s in required}
    if not {base, post, *changes} <= set(stamps):
        fail(g, "Baseline, post, and change steps must all be executed against the new plan")
        return g
    if stamps[base] > min(stamps[s] for s in changes):
        fail(g, "Baseline report is newer than a change report (baseline not taken before the change)")
    if stamps[post] < max(stamps[s] for s in changes):
        fail(g, "Post report is older than a change report (regression run not taken after the change)")
    for criterion in record["change_criteria"]:
        if not any(criterion in step["acceptance_refs"] for step in new_steps.values()):
            fail(g, f"change criterion {criterion} is not covered by any step")
    return g


def check_reverification(record, new_plan, new_reports, flags, impact_reopen) -> dict:
    """Completed work touching the impacted scope must be re-verified after the change."""
    g = gate("G5", "Re-verification of impacted completed work")
    new_steps = step_map(new_plan)
    roles = flags["roles"]
    reopened = {s for s, f in flags["declared"].items() if "reopened" in f}
    rewritten = {s for s, f in flags["computed"].items() if f}
    for step_id in sorted(impact_reopen - reopened - rewritten):
        fail(g, f"{step_id}: completed step touches the impacted scope but is not declared reopened")
    mapping = {}
    for item in record.get("reverification", []):
        mapping[item.get("step_id")] = item.get("by_step")
    change_stamps = [
        parse_ts(new_reports[s]["created_at"])
        for s, role in roles.items() if role == "change" and s in new_reports
    ]
    for step_id in sorted(((impact_reopen | reopened) - rewritten) & set(new_steps)):
        by_step = mapping.get(step_id)
        if by_step not in new_steps or roles.get(by_step) not in ("verify", "post"):
            fail(g, f"{step_id}: needs a reverification entry naming a 'verify' or 'post' step")
            continue
        if not set(new_steps[step_id]["acceptance_refs"]) <= set(new_steps[by_step]["acceptance_refs"]):
            fail(g, f"{by_step} does not cover every criterion of reopened step {step_id}")
        report = new_reports.get(by_step)
        if report is None or report["payload"]["status"] != "PASS":
            fail(g, f"{by_step}: no PASS report re-verifying {step_id}")
        elif change_stamps and parse_ts(report["created_at"]) < max(change_stamps):
            fail(g, f"{by_step}: re-verification of {step_id} predates the change")
    return g


def load_run(root: Path, relative: str, phase: str, suite_id: str) -> tuple:
    run = load_json(resolve(root, relative))
    errors = []
    if run.get("phase") != phase:
        errors.append(f"{relative}: phase must be '{phase}'")
    if run.get("suite_id") != suite_id:
        errors.append(f"{relative}: suite_id differs from the record")
    if not nonempty(run.get("command")) or not nonempty(run.get("executed_at")):
        errors.append(f"{relative}: command and executed_at are required")
    seen: set = set()
    for item in run.get("tests", []):
        if item.get("status") not in RUN_STATUSES or not nonempty(item.get("id")):
            errors.append(f"{relative}: invalid check entry {item}")
        elif item["id"] in seen:
            errors.append(f"{relative}: duplicate check id {item['id']}")
        seen.add(item.get("id"))
    return run, errors


def check_regression(record, root) -> tuple:
    g = gate("G6", "Non-regression against the frozen baseline")
    cover = gate("G7", "Coverage of the impacted scope")
    reg = record["regression"]
    try:
        base, base_errors = load_run(root, reg["baseline_run"], "baseline", reg["suite_id"])
        post, post_errors = load_run(root, reg["post_run"], "post", reg["suite_id"])
    except Blocked as error:
        fail(g, f"Regression evidence unavailable: {error}")
        fail(cover, "Coverage cannot be evaluated without regression runs")
        return g, cover, {}
    for message in base_errors + post_errors:
        fail(g, message)
    if g["status"] == "FAIL":
        fail(cover, "Coverage cannot be evaluated: invalid regression runs")
        return g, cover, {}
    if base["command"] != post["command"]:
        fail(g, "Baseline and post runs used different commands")
    if parse_ts(base["executed_at"]) > parse_ts(post["executed_at"]):
        fail(g, "Baseline run is newer than the post-change run")
    base_status = {t["id"]: t["status"] for t in base["tests"]}
    post_status = {t["id"]: t["status"] for t in post["tests"]}
    known = set(reg.get("known_failures", []))
    removals = {i.get("check_id"): i.get("reason") for i in reg.get("allowed_removals", [])}
    if not base_status:
        warn(g, "Baseline suite is empty: no regression evidence exists")
    unclean = sorted(i for i, s in base_status.items() if s == "FAIL" and i not in known)
    if unclean:
        fail(g, f"Baseline is not green; undeclared failures: {', '.join(unclean)}")
    for check_id, status in sorted(base_status.items()):
        if status != "PASS" or post_status.get(check_id) == "PASS":
            continue
        if nonempty(removals.get(check_id)):
            warn(g, f"{check_id}: removed/skipped by declaration: {removals[check_id]}")
        else:
            fail(g, f"{check_id}: PASS in baseline but {post_status.get(check_id, 'missing')} after the change")
    for check_id, status in sorted(post_status.items()):
        if status != "FAIL":
            continue
        if check_id in known and base_status.get(check_id) == "FAIL":
            warn(g, f"{check_id}: known pre-existing failure persists")
        else:
            fail(g, f"{check_id}: failing after the change and not a known baseline failure")
    waivers = {w.get("path"): w.get("reason") for w in reg.get("coverage_waivers", [])}
    mapping: dict = {}
    for entry in reg.get("coverage_map", []):
        mapping.setdefault(entry.get("path"), []).extend(entry.get("checks", []))
    for path in record["impact"]["affected_paths"]:
        checks = mapping.get(path, [])
        if checks:
            weak = [c for c in checks if base_status.get(c) != "PASS" or post_status.get(c) != "PASS"]
            if weak:
                fail(cover, f"{path}: mapped checks not PASS before and after: {', '.join(weak)}")
        elif nonempty(waivers.get(path)):
            warn(cover, f"{path}: coverage waived: {waivers[path]}")
        else:
            fail(cover, f"{path}: no pre-change check covers the impacted path (add a characterization test or a waiver)")
    return g, cover, {"baseline_checks": len(base_status), "post_checks": len(post_status)}


def check_blast_radius(record, new_reports) -> dict:
    g = gate("G8", "Blast-radius conformance")
    allowed = list(record["impact"]["affected_paths"]) + list(record["impact"].get("expected_collateral", []))
    allowed.append(str(PurePosixPath(record["_relative_path"]).parent))
    for step_id, report in sorted(new_reports.items()):
        for target in report["payload"]["changed_paths"]:
            if not covered_by(target, allowed):
                fail(g, f"{step_id}: changed {target}, outside the analyzed impact")
    return g


def build_certificate(record: dict, gates: list, inputs: list, metrics: dict) -> dict:
    statuses = [g["status"] for g in gates]
    if "FAIL" in statuses:
        verdict = "NOT_CERTIFIED"
    elif "WARN" in statuses:
        verdict = "CERTIFIED_WITH_RESERVATIONS"
    else:
        verdict = "CERTIFIED"
    return {
        "certificate_version": "1.0",
        "change_id": record.get("change_id"),
        "task_id": record.get("task_id"),
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "tool": TOOL,
        "inputs": inputs,
        "metrics": metrics,
        "gates": gates,
        "verdict": verdict,
    }


def certify(record_path: Path, root: Path, task_dir: Path) -> dict:
    root = root.resolve()
    record = load_json(record_path)
    record["_relative_path"] = record_path.resolve().relative_to(root).as_posix()
    gates = [check_record(record)]
    inputs = [{"role": "change_record", "path": record["_relative_path"], "sha256": sha256(record_path)}]
    if gates[0]["status"] == "FAIL":
        return build_certificate(record, gates, inputs, {})
    old_rel = str(PurePosixPath(record["baseline_plan"]["path"]))
    new_rel = str(PurePosixPath(record["new_plan"]["path"]))
    old_path, new_path = resolve(root, old_rel), resolve(root, new_rel)
    old_plan, new_plan = load_json(old_path), load_json(new_path)
    inputs += [
        {"role": "baseline_plan", "path": old_rel, "sha256": sha256(old_path)},
        {"role": "new_plan", "path": new_rel, "sha256": sha256(new_path)},
    ]
    reports = []
    for path in sorted(task_dir.glob("report.*.json")):
        reports.append(load_json(path))
        inputs.append({"role": "report", "path": path.resolve().relative_to(root).as_posix(), "sha256": sha256(path)})
    new_reports = latest_reports(reports, new_rel)
    baseline_done = completed_steps(reports, old_plan, old_rel, task_dir, root, inputs)
    new_steps = step_map(new_plan)
    impact_reopen = {
        s for s in baseline_done
        if s in new_steps and any(intersects(p, record["impact"]["affected_paths"]) for p in new_steps[s]["paths"])
    }
    gates.append(check_lineage(record, old_plan, new_plan, old_path, root))
    flags: dict = {}
    gates.append(check_replan(record, old_plan, new_plan, baseline_done, flags))
    for key in ("baseline_run", "post_run"):
        run_path = resolve(root, record["regression"][key])
        inputs.append({"role": key, "path": record["regression"][key], "sha256": sha256(run_path) if run_path.is_file() else None})
    if "computed" in flags:
        gates.append(check_execution(record, new_plan, new_reports, baseline_done, flags))
        gates.append(check_reverification(record, new_plan, new_reports, flags, impact_reopen))
    regression, coverage, metrics = check_regression(record, root)
    gates += [regression, coverage, check_blast_radius(record, new_reports)]
    return build_certificate(record, gates, inputs, metrics)


def render(certificate: dict) -> str:
    lines = [
        f"# Quality certificate: {certificate['change_id']} ({certificate['task_id']})",
        f"Verdict: **{certificate['verdict']}**",
        "",
    ]
    for item in certificate["gates"]:
        lines.append(f"- {item['id']} {item['title']}: {item['status']}")
        lines.extend(f"    - {detail}" for detail in item["details"])
    return "\n".join(lines)


def main() -> int:
    parser = argparse.ArgumentParser(description="Recompute a change-assurance quality certificate; never executes commands.")
    parser.add_argument("record", type=Path, help="change-record.r<N>.json")
    parser.add_argument("--root", type=Path, default=Path.cwd())
    parser.add_argument("--task-dir", type=Path, help="directory holding report.*.json (default: parent of the record's folder)")
    parser.add_argument("--write", action="store_true", help="persist change-certificate.r<N>.json next to the record")
    args = parser.parse_args()
    try:
        record_path = args.record.resolve()
        task_dir = (args.task_dir or record_path.parent.parent).resolve()
        certificate = certify(record_path, args.root, task_dir)
        if args.write:
            target = record_path.with_name(record_path.name.replace("change-record", "change-certificate"))
            if target == record_path or target.exists():
                raise Blocked(f"Refusing to overwrite or reuse {target.name}; name the record change-record.r<N>.json")
            target.write_text(json.dumps(certificate, indent=2) + "\n", encoding="utf-8")
    except Blocked as error:
        print(f"BLOCKED: {error}", file=sys.stderr)
        return 2
    except (KeyError, TypeError, ValueError, AttributeError, IndexError, OSError) as error:
        # Malformed or unreadable input is a blocked run (exit 2), never a NOT_CERTIFIED verdict (exit 1).
        print(f"BLOCKED: malformed or unreadable input ({type(error).__name__}: {error})", file=sys.stderr)
        return 2
    print(render(certificate))
    return 1 if certificate["verdict"] == "NOT_CERTIFIED" else 0


if __name__ == "__main__":
    raise SystemExit(main())
