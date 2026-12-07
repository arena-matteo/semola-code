# Original request: m0-portable-packaging

Source: Claude Code session, owner message of 2026-12-06 (verbatim): "avvia T07", after T06 was merged (PR #12).

Owner decisions taken before the plan (2026-12-06):

- Windows spike: "Local Windows 11 VM" (a clean Windows 11 VM in GNOME Boxes on the owner's Linux PC, instead of a physical Windows PC or the CI runner).
- Machines for the manual launch check: "Linux (this PC)" only. No Windows PC and no Mac are available to the owner.
- First tag: "v0.1.0-alpha.1 (Recommended)", i.e. version 0.1.0-alpha.1 in the manifests and a draft pre-release.

Task request, as written in `docs/ROADMAP.md` (block T07, pasted verbatim):

```text
TASK REQUEST — paste into Promptizer
Slug: m0-portable-packaging
Intent: Produce portable artifacts on tag v*: Windows x64 zip (bare exe + data/ placeholder), Windows zip with fixed WebView2 runtime (spike result decides if shipped), macOS arm64+x64 zipped .app, Linux x64 AppImage + tar.gz; attach to a draft GitHub Release.
Task class: substantial
Context: KB §b portable packaging; STACK_DECISION risks R1, R7, R8. Tauri bundler produces installers by default; portable layout must be assembled. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m0-portable-packaging/.
Constraints: Spike first: verify the bare Tauri exe starts on a clean Windows 11 VM and record the result in docs/STACK_DECISION.md (Status update). Release is a draft only; publishing needs explicit owner action. No code signing in this task. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch chore/m0-portable-packaging, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Draft release with 4-5 artifacts and SHA-256 sums; spike log for Windows bare exe; each artifact launched once on its OS (owner manual check list).
Out of scope: Code signing/notarization, auto-update, installers. Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m0-ci-pipeline
Narrowest verification: gh release view <tag> --json assets
HIGH-risk triggers: cross-platform packaging; release step
```
