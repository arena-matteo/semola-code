# m0-perf-baseline: THINK (decision record)

## Evidence (collected 2026-12-07)

| Item | Value | Source |
| --- | --- | --- |
| Proposed budgets | Cold start to editable editor ≤ 1.0 s (Linux, macOS), ≤ 1.5 s (Windows); idle RAM of the whole process tree after 10 s ≤ 150 MB (Linux, macOS), ≤ 350 MB (Windows); portable artifact ≤ 15 MB compressed; open a 10 MB file ≤ 2 s. Method: median of 5 runs, release build, empty workspace, one empty buffer | `docs/ROADMAP.md` §Quality gates |
| Current artifact sizes (v0.1.0-alpha.1) | Windows zip 2.0 MB, macOS universal zip 4.3 MB, Linux tar.gz 2.2 MB, **Linux AppImage 80.8 MB** (bundles WebKitGTK) | `m0-portable-packaging/evidence/release.txt` |
| Ready signal today | `ui.ready` is logged when `main.ts` mounts the app; the CodeMirror view is created and focused in `CodeEditor.svelte` `onMount` | `src/main.ts`, `src/app/CodeEditor.svelte` |
| Launch harness | `scripts/release/smoke.py` starts a build with a temporary `--data-dir`, reads `<data>/logs/*.log`, and stops the whole process tree | m0-portable-packaging |
| Process trees | Linux: WebKitGTK web and network processes are descendants of the app. Windows: the `msedgewebview2.exe` processes are descendants. macOS: WKWebView's `com.apple.WebKit.*` XPC processes are started by launchd, so they are **not** descendants | WebKit/WebView2 process models; checked on the runners in S2 |
| psutil | 7.2.2, BSD-3-Clause, abi3 wheels for Linux, macOS and Windows; standard way to read RSS / working set per process | `pip index versions psutil`, PyPI |
| CI today | `ci.yml` runs on PRs (3 OS) and pushes to main (Linux); `release.yml` builds release packages on tags and on PRs touching release files | m0-ci-pipeline, m0-portable-packaging |
| Owner machine | Fedora 45, KDE Plasma on Wayland, 8 CPUs, 15 GB RAM | earlier tasks |

## Decisions

1. **Ready signal** (superseded by Revision 2 for the cold start). `CodeEditor.svelte` logs `editor.ready` once, on the first mount, right after `view.focus()`, with `at` (`Date.now()`, epoch ms) and `sinceNavigation` (`performance.now()`, ms). It is the "first editable editor" of the ROADMAP; `ui.ready` stays as it is.
2. **Measurement script** `scripts/perf/measure.py` (standard library plus psutil):
   - runs a given command 5 times, each with a fresh temporary `--data-dir` (empty workspace, one empty buffer);
   - **cold start** = `editor.ready.at` − the wall-clock time just before the process is spawned;
   - **idle RAM** = 10 s after `editor.ready`, the sum of RSS (working set on Windows) of the app and all its descendants; on macOS, plus the `com.apple.WebKit.*` processes created after the spawn (see Evidence). The per-process list is kept in the output;
   - **artifact sizes** of the package files given on the command line;
   - stops the whole process tree after each run (same method as `smoke.py`), writes a JSON file with every run and the medians, and prints a table.
3. **Budget check** `scripts/perf/check.py` with `scripts/perf/budgets.json`:
   - budgets per OS and metric (the ROADMAP proposals until S4), a tolerance of 10 %, and a `mode`;
   - `mode: "warn"` prints the over-budget lines as warnings (GitHub `::warning::` and the step summary) and exits 0; `mode: "fail"` exits 1;
   - `npm run perf:check -- <args>` runs measure and check together.
   - Tests in `scripts/perf/` with a fake app, as in `scripts/release/`.
4. **Warn, then fail.** The ROADMAP asks the gate to warn until three green runs exist, then fail. The mode is a committed value: it starts as `warn`, and `docs/PERFORMANCE.md` lists each within-budget CI run. When three exist, the switch to `fail` is a one-line change through change-assurance. Counting runs inside the workflow would need the Actions API and write access to state, which a read-only workflow does not have.
5. **CI, per the owner's choice.**
   - `ci.yml`: new job `perf (linux)` on pushes to main and manual runs (not on PRs). It makes a Linux release build with the AppImage, assembles the packages with `scripts/release/package.py`, and runs `perf:check` under Xvfb on the tar.gz binary, with both Linux package sizes.
   - `release.yml`: each `package (<os>)` job runs `perf:check` after the launch smoke, on the package it just built (tags and release-file PRs; `scripts/perf/**` is added to the PR paths). Results are uploaded with the packages as `perf-<os>.json`.
   - psutil pinned (`pip install psutil==7.2.2`); no new action.
6. **Baselines (S3).**
   - CI runners: the 3-OS numbers from the S2 release run on the PR.
   - Owner's PC: the Executor runs `measure.py` on the PR's AppImage and tar.gz (5 launches each, windows open and close by themselves) and records the numbers.
   - `docs/PERFORMANCE.md`: method, per-OS medians, comparison with R2/R3 and the KB S13 figures, the run list for decision 4.
7. **Budgets (S4).** The owner confirms or revises each budget from the S3 numbers, with a decision note. Already visible: the AppImage (80.8 MB) cannot meet 15 MB because it bundles WebKitGTK. The ROADMAP excludes a bundled WebView2 from the size budget, so the same reasoning can apply to the AppImage; that is the owner's call. "Open a 10 MB file" is not in this task's intent; it is listed in PERFORMANCE.md as not measured yet.

## Revision 2 (2026-12-07, found in S1)

The first local `npm run perf:check` on a release build found no `editor.ready` within 60 s. At startup the workbench shows the welcome screen; `CodeEditor` (CodeMirror) is created only when a file is opened (`EditorArea.svelte`, `documents.current` starts as `null`). So the ROADMAP method "one empty buffer" does not match the app yet, and assumption U1 was wrong.

Owner decision (2026-12-07): "To interactive workbench (Recommended)".
- `Workbench.svelte` logs `workbench.ready` once, after the first frame painted after mount (two `requestAnimationFrame` callbacks), with `at` and `sinceNavigation`. That is when the welcome screen can be used.
- `measure.py` times the cold start to `workbench.ready` (event name as an option, default `workbench.ready`). The metric is named "Cold start to interactive workbench" in PERFORMANCE.md, the check output and the ROADMAP.
- `editor.ready` stays: it fires when the first editor takes focus, after a file is opened. It becomes the cold-start metric when an empty buffer opens at startup (m1-tabs-documents), through change-assurance.

## Deviations

- The warn-to-fail switch is a committed, reviewed change instead of an automatic count (decision 4).
- macOS RAM includes WebKit XPC processes selected by name and start time, not by parentage (decision 2); on a shared runner this could count a foreign WebKit process. The per-process list in the output makes that visible.

## Risk

Planner computes **MEDIUM**:
- CI configuration changes: a new job and new steps, read-only permissions as before;
- a new CI-only dependency (psutil, pinned, not shipped);
- one new log event in the front end;
- launching the app 10 times on the owner's PC.

No HIGH trigger from the ROADMAP applies.

**Rollback:** `git revert` of the squash commit. Budgets only warn in this task, so no PR can be blocked by them.

Contingencies: K1..K12 apply as written in change-assurance
