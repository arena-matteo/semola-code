# ADR-0001: Application stack for Semola Code

- **Status:** Proposed (awaiting owner acceptance)
- **Date:** 2026-12-04
- **Workflow task:** `kb-feature-spec`
- **Evidence:** `docs/KNOWLEDGE_BASE.md`, topics b, c, d and e. `[Sn]` refers to its Sources table.

## Context

Semola Code must be:

- portable: no installer, no admin rights, data stored next to the executable;
- available on Windows, macOS and Linux;
- light: small download, low idle RAM, fast cold start;
- built around a VS Code / Xcode-like workbench.

Hard functional needs:

- a capable code editor component: multi-cursor, regex find, folding, highlighting for about 50 languages, merge view;
- a real PTY-backed terminal;
- file-system watching;
- IT/EN localisation.

The stack to validate was Tauri 2 + TypeScript + CodeMirror 6 + xterm.js + portable-pty.

## Options considered

1. **Tauri 2** (Rust backend, system webview) + TypeScript UI.
2. **Electron** (bundled Chromium + Node.js) + TypeScript UI.
3. **Qt** (C++ or bindings, QWidgets/QML).
4. **Flutter Desktop** (Dart).
5. **Native Rust GUI** (egui or iced).

## Scored comparison

Each criterion is scored from 1 (poor) to 5 (best). Weighted total = Σ(score × weight) / 5, on a 0–100 scale. Scores marked `*` rest on evidence the sources do not state; they are **UNVERIFIED** judgments.

| Criterion (weight) | Tauri 2 | Electron | Qt | Flutter | egui/iced |
| --- | --- | --- | --- | --- | --- |
| Editor component availability (20) | 5: CodeMirror 6 / Monaco [S14][S20] | 5: same | 3* (no first-party code editor researched) | 1* (none found) | 1: basic text edit only [S11][S12] |
| Binary size (15) | 5: ≈3–5 MB [S13] | 1: ≈268–374 MB [S13] | 3* | 3: ≈25 MB Win [S13] | 4* |
| Idle RAM (15) | 3: ≈95–97 MB Linux/macOS, but ≈313 MB Win [S13] | 2: ≈282–595 MB [S13] | 4* | 3: ≈104 MB Win [S13] | 5* |
| Portable packaging (15) | 3: AppImage documented [S4]; bare-exe portability on Windows **UNVERIFIED**; WebView2 preinstalled on Win 11 [S2], fixed runtime ≈180 MB fallback [S3] | 4: proven by VS Code portable zip [S69] | 3* (LGPL dynamic-link bundling) [S10] | 3* | 5* (single static binary) |
| Maintenance cost (15) | 4: one TS UI shared with any web editor work, Rust backend small; plugin ecosystem [S42] | 4: TS everywhere; large security-update cadence* | 2: C++, licensing constraints [S10] | 3* | 2: "experimental" / breaking releases [S11][S12]; editor must be built from scratch |
| Cold start (10) | 3: ≈658 ms Win release [S13]; Linux CI figure anomalous, to re-measure | 4: ≈111–193 ms [S13] | 4* | 3* | 5* |
| Terminal support (10) | 4: xterm.js + portable-pty [S33][S35] | 5: xterm.js + node-pty, VS Code precedent [S33][S36] | 3* | 2* | 2* (no xterm-grade widget known) |
| **Weighted total** | **79** | **71** | **62** | **50** | **66** |

How the totals are computed (score × weight):

- Tauri: 5·20 + 5·15 + 3·15 + 3·15 + 4·15 + 3·10 + 4·10 = 395 → 79.
- Electron: 100 + 15 + 30 + 60 + 60 + 40 + 50 = 355 → 71.
- Qt: 60 + 45 + 60 + 45 + 30 + 40 + 30 = 310 → 62.
- Flutter: 20 + 45 + 45 + 45 + 45 + 30 + 20 = 250 → 50.
- egui/iced: 20 + 60 + 75 + 75 + 30 + 50 + 20 = 330 → 66.

Sensitivity: Electron overtakes Tauri only if binary size and RAM together weigh less than about 10%. That contradicts the "lightweight" requirement.

## Decision

Research does not contradict the hypothesis, so it is confirmed.

| Layer | Choice | Rationale |
| --- | --- | --- |
| Shell | **Tauri 2** (current line v2.13.0 seen [S7]) | Smallest artifacts, low RAM on macOS/Linux, Rust backend for PTY/FS/encoding |
| UI language | **TypeScript** | Shared with CodeMirror and xterm.js |
| UI framework | **Svelte**, thin usage | Small runtime; matches the owner's other Tauri project. Low-impact choice that can be revisited in M0 |
| Editor engine | **CodeMirror 6** + Lezer languages + `legacy-modes` long tail | Modular, viewport rendering, merge view, autocomplete, i18n phrases [S14]–[S24] |
| Terminal | **xterm.js** (fit, search, web-links, unicode11) + **portable-pty** | [S33][S35]; watermark flow control [S34] |
| Files | Custom Rust commands + `notify` watcher | Arbitrary user paths need runtime scope, not static fs-plugin scopes [S38][S39] |
| Encoding | `encoding_rs` + `chardetng` | [S66][S67] |
| Formatting | `jsonc-parser`, in-house XML, Prettier standalone (lazy), rules engine | [S43][S47][S48] |
| Diff | `@codemirror/merge` + jsondiffpatch + JCS-style canonicalisation | [S24][S60][S62] |
| Packaging | Windows: portable zip with bare exe (system WebView2; fixed-runtime variant if needed). macOS: zipped `.app`. Linux: AppImage + tar.gz | [S2][S3][S4] |

## Rejected alternatives

- **Electron.** Its 268–374 MB artifacts and 282–595 MB idle RAM [S13] break the lightweight goal. It stays the fallback if the Tauri Windows portability spike fails.
- **Qt.** No researched first-party code editor with multi-cursor and merge. C++ maintenance cost. LGPL/commercial constraints, with no mixing allowed [S10].
- **Flutter Desktop.** No mature code-editor or terminal widget was found (**UNVERIFIED**), and Windows RAM is ≈891 MB in debug [S13].
- **egui / iced.** Self-described "in active development" with breaking changes [S11] and "experimental" [S12]. Only basic text editing exists, so the whole editor would have to be built from scratch.
- **Monaco** instead of CodeMirror. Language services rely on web workers that fail on `file://`, mobile is unsupported, and it is coupled to VS Code [S20]. Heavier (**UNVERIFIED**, npm size not retrieved).

## Risks

| # | Risk | Likelihood / impact | Mitigation |
| --- | --- | --- | --- |
| R1 | A bare Tauri `.exe` may not run portably on Windows, or WebView2 may be missing on Windows 10 machines | Medium / High | Spike in M0. Ship a fixed-runtime variant (≈180 MB) [S3] as a second artifact. Electron fallback |
| R2 | Windows idle RAM ≈313 MB and start ≈658 ms [S13] exceed what "light" implies | Medium / Medium | Measure in M0. Lazy-load languages, Prettier and the terminal. Set and gate budgets |
| R3 | Linux start time in [S13] (≈30 s) may reflect real WebKitGTK problems | Low–Medium / High | Measure on real Ubuntu 22.04 and Fedora in M0. Treat as a release blocker if confirmed |
| R4 | WebKitGTK and WKWebView differ from Chromium (APIs such as Temporal and `Intl.supportedValuesOf`) | Medium / Medium | No Temporal dependency. Feature-detect. E2E smoke on all 3 OSes |
| R5 | CodeMirror and Lezer repos archived on GitHub and moved to code.haverbeke.berlin (2026-04-15) [S18][S24] | Low / Medium | Pin exact npm versions, commit the lockfile, record provenance, re-check the npm publishing source in M0 |
| R6 | ConPTY requires Windows 10 1809+ [S36]. GUI apps do not inherit the shell `PATH` on macOS/Linux [S4] | Low / Medium | Document the minimum OS. Spawn a login shell (`-l`) |
| R7 | macOS quarantine and Gatekeeper block an unsigned portable `.app` [S69] | High / Medium | Document `xattr -dr com.apple.quarantine`. Treat signing and notarisation as a separate HIGH-risk task |
| R8 | AppImage GLIBC compatibility [S4] | Medium / Medium | Build on Ubuntu 22.04 in CI |
| R9 | File-system writes and process spawning (terminal, external formatter) widen the attack surface. Capabilities do not protect against webview 0-days [S6] | Medium / High | Strict CSP. No remote content. Rust-side path validation. HIGH-risk approval for these tasks |
| R10 | Several facts in this ADR are UNVERIFIED (npm sizes, licenses of portable-pty, notify and tree-sitter) | — | Verify in M0's dependency-review step before adding each dependency |

### Status update 2026-12-06: R1 (m0-portable-packaging spike)

- **Result:** the bare `semola-code.exe` from the portable zip runs on a clean Windows 11 Pro 26H2 VM (build 26300.9457, not activated, local account, nothing else installed). It needs no installer and no administrator rights, uses the preinstalled WebView2 runtime 158.0.4370.61, and keeps its data in `data\` beside the exe. Opening and saving a file work.
- **Friction:** SmartScreen blocks the first start of the unsigned download until "More info → Run anyway". Signing stays a separate task.
- **Decision:** the fixed-runtime WebView2 zip (≈180 MB) is not shipped in `v0.1.0-alpha.1`. It remains the fallback for machines without WebView2, mainly old Windows 10 installs, if users report them.
- **Not covered:** Windows 10, and machines where WebView2 was removed.
- Evidence: `WORKFLOW_HANDOFFS/m0-portable-packaging/evidence/windows-spike.txt` and `windows-spike.png`.

## Recommendation

**Adopt Tauri 2 + TypeScript (Svelte) + CodeMirror 6 + xterm.js + portable-pty**, with a time-boxed M0 spike that measures Windows bare-exe portability, cold start and idle RAM on all three OSes. If the Windows portability spike fails and the fixed-runtime variant is unacceptable, fall back to Electron with the same TypeScript, CodeMirror and xterm.js front end.
