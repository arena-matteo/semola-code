"""``wf check``: run the command criteria of a step through the platform shell and store evidence.

Nothing runs unless the plan validates as approved (the Executor preflight) and the command is free of
unresolved placeholders. The exact command is printed before it runs.
"""
from __future__ import annotations

import locale
import os
import re
import subprocess
import sys
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple

from wflib.common import WfError, dump_json, sha256_bytes, task_dir, utc_now
from wflib.scf_common import PLACEHOLDER_PREFIX, emit_warnings, rel_to_root
from wflib.scf_steps import preflight

TAIL_CHARS = 4000
PRINT_CHARS = 8000
ANGLE_RE = re.compile(r"<[A-Za-z][A-Za-z0-9 _.,:/\\'-]{0,60}>")


@dataclass
class CommandResult:
    exit_code: Optional[int]
    output: bytes
    timed_out: bool = False


@dataclass
class CheckOutcome:
    ok: bool = True
    evidence: List[Dict[str, Any]] = field(default_factory=list)
    paths: List[str] = field(default_factory=list)
    notices: List[str] = field(default_factory=list)


def coerce_result(value: Any) -> CommandResult:
    """Accept a ``CommandResult`` or an ``(exit_code, output[, timed_out])`` tuple (handy for test runners)."""
    if isinstance(value, CommandResult):
        return value
    code, output = value[0], value[1]
    if isinstance(output, str):
        output = output.encode("utf-8")
    return CommandResult(code, output, bool(value[2]) if len(value) > 2 else False)


def _kill_tree(process: "subprocess.Popen[bytes]") -> None:
    try:
        if os.name == "nt":
            subprocess.run(
                ["taskkill", "/F", "/T", "/PID", str(process.pid)],
                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=20,
            )
        else:
            import signal

            os.killpg(process.pid, signal.SIGKILL)
    except (OSError, subprocess.SubprocessError):
        pass
    try:
        process.kill()
    except OSError:
        pass


def run_shell(command: str, cwd: Path, timeout: float) -> CommandResult:
    """Run ``command`` in the platform shell; stdout and stderr are combined; a timeout kills the process tree."""
    options: Dict[str, Any] = {
        "shell": True, "cwd": str(cwd), "stdin": subprocess.DEVNULL,
        "stdout": subprocess.PIPE, "stderr": subprocess.STDOUT,
    }
    if os.name != "nt":
        options["start_new_session"] = True
    process = subprocess.Popen(command, **options)
    try:
        output, _ = process.communicate(timeout=timeout)
        return CommandResult(process.returncode, output or b"", False)
    except subprocess.TimeoutExpired:
        _kill_tree(process)
        try:
            output, _ = process.communicate(timeout=15)
        except subprocess.TimeoutExpired:
            output = b""
        return CommandResult(None, output or b"", True)


def decode_output(data: bytes) -> str:
    try:
        return data.decode("utf-8")
    except UnicodeDecodeError:
        return data.decode(locale.getpreferredencoding(False) or "utf-8", errors="replace")


def check_command(command: str, *, allow_angle: bool) -> None:
    """Refuse commands that still carry placeholders (``<FILL``) or ``<angle-bracket words>``."""
    if not command.strip():
        raise WfError("the verification instruction is empty")
    if PLACEHOLDER_PREFIX in command:
        raise WfError("refusing to run a command with an unresolved placeholder: %s" % command)
    found = ANGLE_RE.findall(command)
    if found and not allow_angle:
        raise WfError(
            "refusing to run a command with unresolved <angle-bracket words> %s: %s\n"
            "replace them with real values (a new plan revision), or pass --allow-angle if they are redirections"
            % (", ".join(found), command)
        )


def evaluate_match(match: Optional[Dict[str, Any]], exit_code: Optional[int], text: str, timed_out: bool) -> Optional[bool]:
    """``True``/``False`` for a ``match`` rule (``exit_code`` equality, ``regex`` search); ``None`` without one."""
    if not match:
        return None
    if timed_out:
        return False
    if "exit_code" in match and exit_code != match["exit_code"]:
        return False
    if "regex" in match and re.search(match["regex"], text) is None:
        return False
    return True


def next_evidence_revision(directory: Path, step_id: str, criterion: str) -> int:
    pattern = re.compile(r"^%s\.%s\.r(\d+)\.json$" % (re.escape(step_id), re.escape(criterion)))
    highest = 0
    if directory.is_dir():
        for entry in directory.iterdir():
            found = pattern.match(entry.name)
            if found:
                highest = max(highest, int(found.group(1)))
    return highest + 1


def run_check(
    root: Any,
    plan: Any,
    step_id: str,
    *,
    criterion: Optional[str] = None,
    timeout: float = 600.0,
    allow_angle: bool = False,
    runner: Optional[Callable[[str, Path, float], Any]] = None,
    prefer_root: bool = True,
    out: Any = None,
    err: Any = None,
) -> CheckOutcome:
    """Execute the ``command`` criteria of ``step_id`` and write one evidence file per criterion."""
    root = Path(root).resolve()
    out = out or sys.stdout
    err = err or sys.stderr
    runner = runner or run_shell
    checked = preflight(root, plan, step_id, prefer_root=prefer_root)
    emit_warnings(err, checked.warnings)
    document = checked.plan.doc
    criteria = {item["id"]: item for item in document["acceptance_criteria"]}
    references = list(checked.step["acceptance_refs"])
    outcome = CheckOutcome()
    if criterion is not None:
        if criterion not in references:
            raise WfError("criterion %r is not covered by step %r (criteria: %s)" % (criterion, step_id, ", ".join(references)))
        references = [criterion]
    runnable: List[Tuple[str, str, Optional[Dict[str, Any]]]] = []
    for reference in references:
        verification = criteria[reference]["verification"]
        if verification["kind"] != "command":
            if criterion is not None:
                raise WfError("criterion %r is an observation: there is nothing to execute; judge it yourself" % criterion)
            outcome.notices.append("criterion %s is an observation: nothing to execute" % reference)
            continue
        check_command(verification["instruction"], allow_angle=allow_angle)
        match = verification.get("match")
        if match and "regex" in match:
            try:
                re.compile(match["regex"])
            except re.error as error:
                raise WfError("criterion %s: invalid match.regex %r (%s)" % (reference, match["regex"], error)) from error
        runnable.append((reference, verification["instruction"], match))
    directory = task_dir(root, document["task_id"]) / "evidence"
    for reference, command, match in runnable:
        print("$ %s" % command, file=out, flush=True)
        print("  (criterion %s of step %s; cwd %s; timeout %gs)" % (reference, step_id, root, timeout), file=out, flush=True)
        started_at = utc_now()
        begun = time.monotonic()
        result = coerce_result(runner(command, root, timeout))
        duration = time.monotonic() - begun
        text = decode_output(result.output)
        shown = text if len(text) <= PRINT_CHARS else "[... %d characters omitted ...]\n%s" % (len(text) - PRINT_CHARS, text[-PRINT_CHARS:])
        if shown:
            print(shown if shown.endswith("\n") else shown + "\n", end="", file=out)
        verdict = evaluate_match(match, result.exit_code, text, result.timed_out)
        revision = next_evidence_revision(directory, step_id, reference)
        target = directory / ("%s.%s.r%d.json" % (step_id, reference, revision))
        evidence = {
            "schema": 1,
            "task_id": document["task_id"],
            "plan_path": checked.plan.rel,
            "plan_sha256": checked.plan.sha256,
            "step_id": step_id,
            "criterion_ref": reference,
            "command": command,
            "cwd": ".",
            "started_at": started_at,
            "duration_seconds": round(duration, 3),
            "exit_code": result.exit_code,
            "timed_out": result.timed_out,
            "output_tail": text[-TAIL_CHARS:],
            "output_sha256": sha256_bytes(result.output),
            "match": match if match else None,
            "match_result": verdict,
        }
        dump_json(target, evidence)
        outcome.evidence.append(evidence)
        outcome.paths.append(rel_to_root(root, target))
        label = "TIMEOUT after %gs" % timeout if result.timed_out else "exit_code=%s" % result.exit_code
        print("-> %s: %s; match_result=%s; evidence %s" % (
            reference, label, "n/a" if verdict is None else str(verdict).lower(), outcome.paths[-1]), file=out)
        if result.timed_out or verdict is False:
            outcome.ok = False
        elif verdict is None:
            outcome.notices.append(
                "criterion %s has no machine-checkable match rule (%s): judge the output against its expected result"
                % (reference, label)
            )
    if not runnable and not outcome.notices:
        outcome.notices.append("the step has no criteria to execute")
    return outcome
