"""DONE WHEN check for docs/ROADMAP.md: unique slugs, resolvable earlier dependencies (or tasks
done outside the backlog with an approved plan, EV-003),
required task fields, 100% coverage of FEATURES.md Must IDs. Run from repo root."""
import re, sys
road = open("docs/ROADMAP.md", encoding="utf-8").read()
feat = open("docs/FEATURES.md", encoding="utf-8").read()
ok = True
def fail(msg):
    global ok; ok = False; print("FAIL:", msg)

for sec in ["## Decisions", "## Architecture", "## Quality gates", "## Milestones and tasks", "## Coverage of Must features", "## Git flow per task"]:
    if sec not in road: fail(f"missing section {sec}")
for m in ["M0", "M1", "M2"]:
    if f"### {m} " not in road: fail(f"missing milestone {m}")

def done_outside(slug):
    """A task done outside the backlog (EV-003): no block, but an approved plan of its own."""
    import glob
    return bool(re.fullmatch(r"[a-z0-9]+(-[a-z0-9]+)*", slug)) and bool(
        glob.glob(f"WORKFLOW_HANDOFFS/{slug}/plan.r*.approved.json"))

blocks = re.findall(r"```text\nTASK REQUEST.*?\n```", road, re.S)
fields = ["Slug:", "Intent:", "Task class:", "Context:", "Constraints:", "Expected evidence:", "Out of scope:", "Depends on:", "Narrowest verification:", "HIGH-risk triggers:"]
slugs, seen = [], set()
for b in blocks:
    for f in fields:
        if f"\n{f}" not in b: fail(f"block missing {f}: {b[:60]}")
    slug = re.search(r"\nSlug: (\S+)", b).group(1)
    if not re.fullmatch(r"[a-z0-9]+(-[a-z0-9]+)*", slug): fail(f"slug not kebab-case: {slug}")
    if slug in seen: fail(f"duplicate slug {slug}")
    deps = re.search(r"\nDepends on: (.*)", b).group(1).strip()
    for d in ([] if deps == "none" else [x.strip() for x in deps.split(",")]):
        if d not in seen and not done_outside(d): fail(f"{slug}: dependency {d} is not an earlier slug")
    seen.add(slug); slugs.append(slug)
if "fill-project-context-regression" not in slugs: fail("missing fill-project-context-regression")

musts = [r.split("|")[1].strip() for r in feat.splitlines() if re.match(r"\| [A-Z]{2}-\d\d \|", r) and r.split("|")[5].strip() == "Must"]
cov = road.split("## Coverage of Must features", 1)[1].split("\n## ", 1)[0]
covered = 0
for mid in musts:
    row = re.search(rf"^\| {re.escape(mid)} \|.*\|(.*)\|$", cov, re.M)
    refs = re.findall(r"`([a-z0-9-]+)`", row.group(1)) if row else []
    if not refs: fail(f"Must {mid} not covered")
    elif any(r not in slugs for r in refs): fail(f"Must {mid} maps to unknown slug")
    else: covered += 1
print(f"tasks={len(slugs)} unique={len(set(slugs))==len(slugs)} must_ids={len(musts)} covered={covered} ({100*covered//max(len(musts),1)}%)")
print("ALL PASS" if ok else "ALL FAIL"); sys.exit(0 if ok else 1)
