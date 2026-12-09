# Performance

How Semola Code's speed, memory and download size are measured, the first baselines, and the budgets they are checked against. Task: `m0-perf-baseline` (decision record: `WORKFLOW_HANDOFFS/m0-perf-baseline/THINK.md`).

## What is measured

| Metric | Definition |
| --- | --- |
| Cold start to interactive workbench | From just before the program is started to the `at` time (epoch ms) of its `workbench.ready` log event. The workbench logs it once, after the first frame painted after it mounted: the welcome screen can then be used. |
| Idle RAM | 10 s after `workbench.ready`, the sum of the resident memory (RSS; the working set on Windows) of the program and every process it started. On macOS the WebKit processes are started by the system (launchd), not by the program, so `com.apple.WebKit.*` processes created after the start are added. |
| Artifact size | The size of each release package. |

Every value is the **median of 5 runs**. Each run starts a release build with a new, empty `--data-dir` (empty workspace, no file open) and stops the whole process tree afterwards.

Two more memory figures are recorded for comparison but have no budget:
- **USS**, memory unique to each process (Linux and Windows). It is not read on macOS, where reading it walked every memory region of the WebKit processes and hung for an hour on the first CI run.
- **PSS** (Linux only), where shared pages are divided among the processes that share them.

RSS counts shared libraries (GTK, WebKit) once in every process, so it is the largest of the three.

Units are MiB (1 MiB = 1,048,576 bytes) and ms. The ROADMAP proposals say "MB"; they are checked as MiB, which is about 5 % stricter on RAM and size.

### Difference from the ROADMAP method

The ROADMAP asks for the cold start "to the first editable editor, with one empty buffer". At startup Semola Code shows the welcome screen and creates no editor until a file is opened. So the owner decided on 2026-12-07 to time the cold start to the interactive workbench instead (plan r2).

The app also logs `editor.ready` when the first editor takes focus. It becomes the cold-start signal once an empty buffer opens at startup (`m1-tabs-documents`). The switch goes through change-assurance, and `measure.py --event editor.ready` already supports it.

## How to run it

```sh
pip install psutil==7.2.2      # once
npm run tauri build -- --no-bundle
npm run perf:check -- -- src-tauri/target/release/semola-code
```

`npm run perf:check -- [options] -- <program>` runs `scripts/perf/measure.py --check`:

| Option | Effect |
| --- | --- |
| `--runs N` | number of runs (default 5) |
| `--artifact FILE` | also check the size of a package (repeat for several) |
| `--out FILE` | save every run and the medians as JSON |
| `--event NAME` | time the cold start to another ready event |

Program windows open and close by themselves while it runs. Do not use the computer meanwhile, or the numbers will be noisy. The budget check alone is `python3 scripts/perf/check.py result.json`.

In CI:
- **`perf (linux)` job in `ci.yml`:** on every push to `main` and on manual runs. It makes a release build, packages it, and measures the tar.gz binary under Xvfb.
- **Release workflow (`release.yml`):** each package job measures the package it just built, on Linux, Windows and macOS, for tags and for pull requests that change release or perf files. Results are uploaded as `perf-<os>.json`, kept 30 days.

The table also goes to the job summary. An over-budget value is a `::warning::` annotation.

## Baselines (2026-12-07, version 0.1.0-alpha.1 + ready events)

### CI runners

Release run [47817839433](https://github.com/arena-matteo/semola-code/actions/runs/47817839433) on PR #15, commit `0be5fa7`. Details: `WORKFLOW_HANDOFFS/m0-perf-baseline/evidence/perf-ci.txt`.

| Metric (median of 5) | Linux x64 (ubuntu-22.04, 2 CPUs) | Windows x64 (Server 2025, 2 CPUs) | macOS arm64 (macOS 26, 5 CPUs) |
| --- | --- | --- | --- |
| Cold start to interactive workbench | 1001 ms | 876 ms | 435 ms |
| Idle RAM, RSS | 454.7 MiB | 329.5 MiB | 223.8 MiB |
| Idle RAM, USS / PSS (no budget) | 208.0 / 291.1 MiB | 145.6 MiB / – | – |
| Processes | app, WebKitWebProcess, WebKitNetworkProcess | app + 6 × msedgewebview2.exe | app, WebKit WebContent, GPU, Networking |
| Packages | tar.gz 2.06 MiB · AppImage 77.06 MiB | zip 1.94 MiB | zip 1.99 MiB (arm64 only on PRs; universal on tags) |

Notes:
- **Linux.** The first run took 1553 ms and the others 632–1059 ms. A shared 2-CPU runner gives noisy start times.
- **macOS cold start is bimodal.** Runs take either about 0.4–0.6 s or 1.6–2.1 s, with 2–3 slow runs out of 5. The next Release run ([47826652537](https://github.com/arena-matteo/semola-code/actions/runs/47826652537), commit `a8d73b0`, no app change) gave runs of 1862, 2068, 611, 636 and 2030 ms, so a median of **1862 ms** instead of 435 ms. RSS stayed the same (224.2 MiB). The same run gave Linux 1079 ms / 451.5 MiB and Windows 917 ms / 330.4 MiB.
- **macOS, run 1.** It counted 3 WebContent, 2 GPU and 2 Networking processes (RSS 352.7 MiB), against one of each in runs 2–5. Runs 1 and 5 also started in about 1.6 s. In the next run the same happened in run 2 (2068 ms, RSS 357.5 MiB): the extra WebKit processes always come with a slow start, so WebKit may be restarting its processes on the shared runner. The median is not affected, but the result shows the limit of selecting WebKit processes by name and start time on a shared machine. The per-process list in the JSON shows what was counted.

### Owner's PC

Fedora 45, KDE Plasma (Wayland), 8 CPUs, 15.5 GiB RAM, with the desktop in use. The PR's Linux packages were used. Details: `WORKFLOW_HANDOFFS/m0-perf-baseline/evidence/perf-local.txt`.

| Metric (median of 5) | tar.gz binary | AppImage |
| --- | --- | --- |
| Cold start to interactive workbench | 525 ms | 955 ms |
| Idle RAM, RSS | 424.1 MiB | 394.1 MiB |
| Idle RAM, USS / PSS (no budget) | 167.1 / 213.3 MiB | 146.6 / 205.3 MiB |

The two Linux packages differ for two reasons:
- **The tar.gz binary uses the system WebKitGTK (Fedora's).** The AppImage brings its own, built on Ubuntu 22.04.
- **The AppImage mounts its compressed image at every start.** That costs about 0.4 s.

The RSS of the WebKit web process (about 208 MiB with the system WebKitGTK, 181 MiB bundled) is most of the difference.

### Against the stack-decision estimates

| Estimate (`docs/STACK_DECISION.md`, source S13) | Measured |
| --- | --- |
| Idle RAM ≈95–97 MB on Linux and macOS | Linux RSS 424–455 MiB (USS 167–208, PSS 213–291); macOS RSS 224 MiB. S13 most likely counted the main process only: the app process alone is about 154–164 MiB on Linux and 111 MiB on macOS. |
| **R2:** Windows idle RAM ≈313 MB, start ≈658 ms | 329.5 MiB and 876 ms on a 2-CPU runner: confirmed, close to the estimate. |
| **R3:** Linux start ≈30 s in S13, possibly a WebKitGTK problem | Not confirmed: about 1.0 s on Ubuntu 22.04 (CI) and 0.5–1.0 s on Fedora 45. |
| Binary ≈3–5 MB | Packages 1.9–2.1 MiB compressed; the AppImage (77 MiB) bundles WebKitGTK. |

## Budgets

Budgets are in `scripts/perf/budgets.json`, per OS, with a 10 % tolerance. A value up to budget × 1.1 passes with a note; above that it is over budget.

| Metric | Linux x64 | macOS arm64 | Windows x64 |
| --- | --- | --- | --- |
| Cold start to interactive workbench | 1500 ms | 2000 ms | 1500 ms |
| Idle RAM (RSS) | 475 MiB | 240 MiB | 350 MiB |
| Artifact | 15 MiB; `*.AppImage` 90 MiB | 15 MiB | 15 MiB |

The CI baselines above pass all of them.

### Decision note (owner, 2026-12-07, m0-perf-baseline S4)

The ROADMAP proposals were 1.0 s / 150 MB / 15 MB on Linux and macOS and 1.5 s / 350 MB / 15 MB on Windows. Against the baselines, the idle RAM was 2–3 times over on Linux and macOS, the AppImage 5 times over the size budget, and the Linux CI cold start exactly at its budget. The owner chose:

| Question | Decision | Why |
| --- | --- | --- |
| Which RAM figure is budgeted | **RSS on every OS** | The same figure everywhere, readable on macOS, and the ROADMAP method. USS and PSS stay in the report for context. |
| RAM budgets | **Linux 475, macOS 240, Windows 350 MiB** (was 150 / 150 / 350) | Measured values rounded up: today's build passes, and growth beyond about 10–15 % warns. Lowering them is a goal for optimisation tasks, not a gate. |
| AppImage size | **Own budget of 90 MiB** (others stay 15 MiB) | It bundles WebKitGTK, like the bundled-WebView2 exception in the ROADMAP; it keeps a check against growth. |
| Linux cold start | **1500 ms** (was 1000), as on Windows | The shared 2-CPU runner is noisy (632–1553 ms in one run of 5); a real regression still warns. Windows stays 1500 ms. |
| macOS cold start | **2000 ms** (was 1000; decided after the first check with the new budgets) | The macOS runner is bimodal (above): the median was 435 ms in one run and 1862 ms in the next. 2000 ms lets today's slow runs pass and still warns on a large regression. It can be lowered once macOS numbers are steadier, for example on a real Mac or with more runs. |

### Warn, then fail

The check runs in `warn` mode: over-budget values are warnings and never fail a job. When three CI runs in a row are within budget, `mode` becomes `fail` in a reviewed change through change-assurance. Each run is listed below.

| Date | Run | OS | Within budget? |
| --- | --- | --- | --- |
| 2026-12-07 | Release 47817839433 (PR #15) | Linux, Windows, macOS | No under the proposals (RAM on Linux and macOS, AppImage size); yes under the budgets decided afterwards. Not counted: counting starts with runs checked against the decided budgets. |
| 2026-12-07 | Release 47826652537 (PR #15) | Linux, Windows, macOS | Linux and Windows yes. macOS no at 1000 ms (1862 ms); within the 2000 ms budget set right after. Not counted for macOS. |
| 2026-12-07 | Release 47828188213 (PR #15, final budgets) | Linux, Windows, macOS | Yes: Linux 1164 ms / 450.4 MiB, Windows 607 ms / 328.9 MiB, macOS 549 ms / 223.2 MiB, all packages within budget |
| 2026-12-07 | CI 47829477086, `perf (linux)` on `main` (36dd960) | Linux | Yes: 853 ms / 455.6 MiB, AppImage 77.06 MiB, tar.gz 2.06 MiB |

## Large files (m1-large-file-mode)

`scripts/perf/large_file.py` times what the ROADMAP's large-file goal needs: opening a 100 MiB text file in the release build.

| Step | What happens |
| --- | --- |
| Fixture | Generated at run time (never committed) from a fixed seed: whole LF lines of ASCII words, about 5 % non-ASCII (UTF-8), 104,857,609 bytes, 2,730,357 lines. |
| Run | The app starts with a new `--data-dir` and the fixture on its command line, so it opens in large-file mode. The run ends at the app's `file.load` log event. |
| Measured | `ms`: open to last chunk in. `maxStallMs`: the longest gap between 16 ms timer ticks on the main thread while loading, i.e. how long the window could not react. Also the RSS of the process tree just after (no budget). |
| Result | Median of 3 runs, checked against `large_file` in `budgets.json`. |

```sh
python3 scripts/perf/large_file.py run --check -- src-tauri/target/release/semola-code
python3 scripts/perf/large_file.py generate /tmp/large.txt   # the fixture only, e.g. to open it by hand
```

Options: `--runs N` (3), `--size-mb N` (100), `--timeout S` (180), `--out FILE`. CI: the `perf (linux)` job runs it after the cold-start check and uploads `perf-large-linux.json`; it also runs the perf scripts' unit tests.

**Owner's PC, 2026-12-09** (Fedora 45, x86_64, release build, median of 3; evidence in `WORKFLOW_HANDOFFS/m1-large-file-mode/evidence/`):

| Metric | Value | Budget (Linux) |
| --- | --- | --- |
| Open and load in chunks (26 chunks of 4 MiB) | 1914 ms (1889–1935) | 15000 ms |
| Longest main-thread stall while loading | 40 ms | 250 ms |
| RSS after loading | 870 MiB (empty app: 428 MiB, so about +442 MiB for the file) | none |

In the owner's real-app check on the same file: saving took 1.6–1.7 s in 25 chunks and the saved bytes matched exactly; key press to painted frame was at most 79 ms per 5 s window of typing.

**Decision (owner, 2026-12-09, plan r3):** the proposed budgets stay, 15 s and 250 ms on Linux, in `warn` mode like the others. They leave room for the slower 2-CPU CI runner; they become `fail` after three CI runs in a row within budget, listed here. No budget for macOS and Windows yet: the script runs only in the Linux CI job.

## Not measured yet

- **Open a 10 MB file ≤ 2 s** (ROADMAP proposal). A 10 MB file opens whole, not in chunks, and logs no `file.load`, so the script cannot time it yet. A 100 MiB file in large-file mode takes about 2 s (above).
- **macOS x64.** Tags build a universal app, but CI measures it only on the arm64 runner.
