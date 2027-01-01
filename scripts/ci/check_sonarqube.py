#!/usr/bin/env python3
"""Check what SonarQube Cloud says of the commit to promote to `main` (CI job `sonarqube`).

Usage: check_sonarqube.py COMMIT [--wait SECONDS]

COMMIT is the full id of the head of the promotion, the tip of `env/dev`. The last analysis of the
branch must be of that commit, its quality gate must be OK, and every open bug, every open
vulnerability and every security hotspot still to review must have a reason in
scripts/ci/sonarqube_reasons.json, read from COMMIT and not from the working folder: what counts is what
gets promoted. That file also names the project and the branch.

A reason says why a finding is not a defect here: it has a text, who decided it, the date, and the
findings it covers, each with its key, rule and file. A real defect gets no reason: it is fixed.
A reason whose finding is no longer open is printed as a note, to be removed.

--wait looks for the analysis of COMMIT for up to SECONDS, because it ends a few minutes after a push.
The project is public: no token is used, and only its name, its branch and the id of its analysis are
sent. SonarQube may list an analysis a moment before its findings. So a recent analysis is left alone for
two minutes, and then the findings must be as many as it counted, kind by kind.

By hand, right before the merge of a promotion:
git fetch origin && check_sonarqube.py "$(git rev-parse origin/env/dev)"

Exit codes: 0 the commit can be promoted as far as SonarQube knows, 1 the gate is not OK or a finding
has no reason, 2 nothing can be judged (another commit was analysed, no answer, an answer in a form not
expected, findings that do not match the analysis, a reasons file that cannot be read).

Not noticed: a finding that takes the place of another of the same kind, if the list is still the old one
after those two minutes, what SonarQube does not know, a finding closed by hand in its site, and the code smells,
which are not blocking.
"""

from __future__ import annotations

import argparse
import datetime
import http.client
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import Counter
from pathlib import Path
from typing import Any, NamedTuple

API = "https://sonarcloud.io/api/"
ROOT = Path(__file__).resolve().parents[2]
REASONS = "scripts/ci/sonarqube_reasons.json"
PAGE = 500
TIMEOUT = 30
PAUSE = 15
READINGS = 8
SETTLE = 120
RECENT = 900
COMMIT = re.compile(r"[0-9a-f]{40}")


class Blocked(Exception):
    """Nothing can be judged."""


class Finding(NamedTuple):
    key: str
    rule: str
    file: str


class Open(NamedTuple):
    finding: Finding
    kind: str
    line: int | None
    message: str


# ---------------------------------------------------------------------- SonarQube


def fetch(path: str, query: dict[str, str]) -> Any:
    """The JSON answer of a call to SonarQube Cloud; Blocked when there is none."""
    url = API + path + "?" + urllib.parse.urlencode(query)
    request = urllib.request.Request(url, headers={"Accept": "application/json"})
    try:
        with urllib.request.urlopen(request, timeout=TIMEOUT) as answer:
            return json.loads(answer.read())
    except urllib.error.HTTPError as error:
        raise Blocked(f"SonarQube answered {error.code} to {path}") from error
    # No connection, time out, an answer cut short, one that is not JSON.
    except (OSError, http.client.HTTPException, ValueError) as error:
        raise Blocked(f"no usable answer from SonarQube to {path}: {error}") from error


def take(value: Any, kind: type, *names: str | int) -> Any:
    """The value at the end of `names`, of type `kind`; Blocked when the answer has another form."""
    for name in names:
        try:
            value = value[name]
        except (KeyError, IndexError, TypeError) as error:
            raise Blocked(f"SonarQube answered in a form not expected: no {name!r}") from error
    if not isinstance(value, kind) or (kind is int and isinstance(value, bool)):
        raise Blocked(f"SonarQube answered in a form not expected: {names[-1]!r} is not {kind.__name__}")
    return value


class Analysis(NamedTuple):
    key: str
    revision: str
    date: str


def last_analysis(project: str, branch: str) -> Analysis:
    """The last analysis of the branch: its id, the commit it read and when it was asked for."""
    answer = fetch("project_analyses/search", {"project": project, "branch": branch, "ps": "1"})
    if not take(answer, list, "analyses"):
        raise Blocked(f"{branch} was never analysed")
    return Analysis(*(take(answer, str, "analyses", 0, name) for name in Analysis._fields))


def age(date: str) -> float:
    """The seconds since a date given by SonarQube."""
    try:
        return time.time() - datetime.datetime.strptime(date, "%Y-%m-%dT%H:%M:%S%z").timestamp()
    except ValueError as error:
        raise Blocked(f"SonarQube answered in a form not expected: {error}") from error


def wait_for(project: str, branch: str, commit: str, seconds: float) -> str:
    """The id of the analysis of `commit`, the last one of the branch; waits for it up to `seconds`.

    One that came while waiting, or asked for a short time ago, gets the time to list its findings.
    """
    end = time.monotonic() + seconds
    waited = False
    while True:
        try:
            analysis = last_analysis(project, branch)
            if analysis.revision == commit:
                if waited or age(analysis.date) < RECENT:
                    print(f"The analysis is recent: {SETTLE} seconds for its findings", flush=True)
                    time.sleep(SETTLE)
                return analysis.key
            problem = f"the last analysis of {branch} is of {analysis.revision}, not of {commit}"
        except Blocked as error:
            problem = str(error)
        left = end - time.monotonic()
        if left <= 0:
            raise Blocked(problem)
        print(f"Waiting: {problem}", flush=True)
        time.sleep(min(PAUSE, left))
        waited = True


def pages(path: str, query: dict[str, str], name: str) -> list[Any]:
    """Every element of a list that SonarQube gives in pages, as many as it announces."""
    found: list[Any] = []
    page = 1
    while True:
        answer = fetch(path, {**query, "ps": str(PAGE), "p": str(page)})
        total = take(answer, int, "paging", "total")
        batch = take(answer, list, name)
        found += batch
        if len(found) >= total or not batch:
            break
        page += 1
    if len(found) != total or len({take(f, str, "key") for f in found}) != total:
        raise Blocked(f"SonarQube announced {total} {name} and gave {len(found)}")
    return found


def open_findings(project: str, branch: str) -> list[Open]:
    """The open bugs and vulnerabilities and the hotspots to review, in order of file and line."""
    issues = pages(
        "issues/search",
        {"componentKeys": project, "branch": branch, "resolved": "false", "types": "BUG,VULNERABILITY"},
        "issues",
    )
    hotspots = pages(
        "hotspots/search", {"projectKey": project, "branch": branch, "status": "TO_REVIEW"}, "hotspots"
    )
    out = []
    for found, rule in [(f, "rule") for f in issues] + [(f, "ruleKey") for f in hotspots]:
        file = take(found, str, "component").removeprefix(project + ":")
        kind = take(found, str, "type").lower() if rule == "rule" else "hotspot"
        line = take(found, int, "line") if "line" in found else None
        finding = Finding(take(found, str, "key"), take(found, str, rule), file)
        out.append(Open(finding, kind, line, take(found, str, "message")))
    return sorted(out, key=lambda o: (o.finding.file, o.line or 0, o.finding.key))


def counted(project: str, branch: str) -> Counter[str]:
    """How many findings of each kind the last analysis counted: figures of its own, not of the list."""
    kinds = {"bugs": "bug", "vulnerabilities": "vulnerability", "security_hotspots": "hotspot"}
    query = {"component": project, "branch": branch, "metricKeys": ",".join(kinds)}
    measures = take(fetch("measures/component", query), list, "component", "measures")
    values = {take(m, str, "metric"): take(m, str, "value") for m in measures}
    if values.keys() != kinds.keys() or not all(v.isdecimal() for v in values.values()):
        raise Blocked(f"SonarQube answered in a form not expected: the counts are {values}")
    return Counter({kinds[metric]: int(value) for metric, value in values.items()})


def settled_findings(project: str, branch: str) -> list[Open]:
    """The open findings, once they are as many as the analysis counted, kind by kind."""
    for reading in range(READINGS):
        if reading:
            time.sleep(PAUSE)
        found, count = open_findings(project, branch), counted(project, branch)
        if Counter(o.kind for o in found) == count:
            return found
    raise Blocked(
        f"the analysis of {branch} counted {count.total()} findings, the list has {len(found)}"
        " or they are of other kinds: run the check again"
    )


# ------------------------------------------------------------------------ reasons


def reasons_of(commit: str) -> bytes:
    """The reasons file as it is in `commit`."""
    result = subprocess.run(["git", "show", f"{commit}:{REASONS}"], cwd=ROOT, capture_output=True)
    if result.returncode != 0:
        raise Blocked(f"{REASONS} cannot be read from {commit}: {os.fsdecode(result.stderr).strip()}")
    return result.stdout


def text_of(value: Any, name: str, where: str) -> str:
    text = value.get(name) if isinstance(value, dict) else None
    if not isinstance(text, str) or not text.strip():
        raise Blocked(f"{where}: {name!r} is missing or empty")
    return text


def read_reasons(content: bytes) -> tuple[str, str, dict[str, Finding]]:
    """The project, the branch and the findings that have a reason, by key."""
    try:
        data = json.loads(content)
    except ValueError as error:
        raise Blocked(f"{REASONS} cannot be read: {error}") from error
    project, branch = text_of(data, "project", REASONS), text_of(data, "branch", REASONS)
    reasons = data.get("reasons")
    if not isinstance(reasons, list):
        raise Blocked(f"{REASONS}: 'reasons' is not a list")
    covered: dict[str, Finding] = {}
    for number, reason in enumerate(reasons, 1):
        where = f"{REASONS}, reason {number}"
        text_of(reason, "reason", where)
        text_of(reason, "decided_by", where)
        try:
            datetime.date.fromisoformat(text_of(reason, "date", where))
        except ValueError as error:
            raise Blocked(f"{where}: 'date' is not a date: {error}") from error
        findings = reason.get("findings")
        if not isinstance(findings, list) or not findings:
            raise Blocked(f"{where}: 'findings' is missing or empty")
        for entry in findings:
            finding = Finding(*(text_of(entry, name, where) for name in Finding._fields))
            if finding.key in covered:
                raise Blocked(f"{where}: {finding.key} already has a reason")
            covered[finding.key] = finding
    return project, branch, covered


# -------------------------------------------------------------------------- check


def check(commit: str, seconds: float) -> int:
    if not COMMIT.fullmatch(commit):
        raise Blocked(f"{commit!r} is not the full id of a commit")
    project, branch, covered = read_reasons(reasons_of(commit))
    analysis = wait_for(project, branch, commit, seconds)
    gate = take(
        fetch("qualitygates/project_status", {"analysisId": analysis}), str, "projectStatus", "status"
    )
    found = settled_findings(project, branch)
    if last_analysis(project, branch).key != analysis:
        raise Blocked(f"a new analysis of {branch} came while this one was read: run the check again")

    bare = [o for o in found if covered.get(o.finding.key) != o.finding]
    closed = [covered[key] for key in covered.keys() - {o.finding.key for o in found}]
    print(f"{branch} at {commit}: quality gate {gate}, {len(found)} open, {len(bare)} without a reason.")
    for o in bare:
        place = o.finding.file + (f":{o.line}" if o.line else "")
        print(f"  {place} {o.kind} {o.finding.rule} {o.finding.key}: {o.message}")
        if o.finding.key in covered:
            print("    its reason names another rule or file")
    for finding in sorted(closed, key=lambda f: (f.file, f.key)):
        print(f"  note: no longer open, remove its reason: {finding.file} {finding.rule} {finding.key}")
    if gate != "OK":
        print(f"The quality gate is {gate}, not OK.")
    return 1 if bare or gate != "OK" else 0


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description="Check what SonarQube says of the commit to promote.")
    parser.add_argument("commit", help="full id of the head of the promotion")
    parser.add_argument("--wait", type=float, default=0, metavar="SECONDS", help="wait for its analysis")
    args = parser.parse_args(argv)
    try:
        return check(args.commit, args.wait)
    except Blocked as error:
        print(f"BLOCKED: {error}")
        return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
