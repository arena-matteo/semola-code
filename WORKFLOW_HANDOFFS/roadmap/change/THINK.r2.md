# roadmap: THINK r2, evolution EV-001 (text conversions)

**Kind:** `evolution`.

**Trigger:** owner message of 2026-12-05 (verbatim): "vorrei ci fossero anche funzioni di conversione di un testo in diversi formati. Un po alla notepad++ che permette di convertire base64 in testo e viceversa. Riusciamo ad integrare questo nel progetto e poi a proseguire con il prossimo step?"

**Observed vs expected.**
- Observed: FEATURES.md, KNOWLEDGE_BASE.md and ROADMAP.md contain no text-conversion feature.
- Expected: a researched feature group, prioritised, with roadmap tasks and coverage.

## Evidence (retrieved 2026-12-05)

| Source | Fact |
| --- | --- |
| https://github.com/npp-plugins/mimetools | Notepad++ MIME Tools: Base64, Quoted-printable and URL encoding/decoding, plus SAML decoding. GPL. |
| https://github.com/npp-plugins/converter | Notepad++ Converter: ASCII↔hex, plus a panel for ASCII/dec/hex/oct/bin. GPL. |
| https://npp-user-manual.org/docs/editing/ | Edit › Convert Case to: Uppercase, lowercase, Proper Case, Sentence case, iNVERT cASE, ranDOm CasE (plus "blend" variants). |
| https://npp-user-manual.org/docs/user-interface/ | Tools menu: MD5, SHA-1, SHA-256 and SHA-512 generation, including "Generate from Selection into Clipboard". |
| https://www.rfc-editor.org/rfc/rfc4648 | base64 (§4); base64url (§5, `-` and `_`); Base32 (§6); Base16 (§8). Padding MUST unless the spec says otherwise; decoders MUST reject characters outside the alphabet. |
| https://developer.mozilla.org/en-US/docs/Glossary/Base64 | `btoa` throws for code points above 0xFF. Byte/character equivalence holds only up to 0x7F. |
| https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Uint8Array/fromBase64 | `fromBase64` takes `alphabet` and `lastChunkHandling` (loose/strict/stop-before-partial). Status: "Baseline 2025, newly available". |
| https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/encodeURIComponent | Widely available. Throws URIError on lone surrogates; `toWellFormed()` is the remedy. |

GPL applies to the Notepad++ plugins. Only their feature list serves as UX reference; no code is reused.

## Proposed feature group TX (the decision the owner approves with r2)

| ID | Feature | Priority | Cx | Milestone |
| --- | --- | --- | --- | --- |
| TX-01 | Text conversions framework: "Convert" commands in the palette and the editor context menu. Applies to the selection, or to the whole document when nothing is selected. The result replaces the text as one undoable edit, or opens in a new tab (setting). Errors are shown and never change the text. | Must | M | M1 |
| TX-02 | Base64 encode/decode: standard and base64url, with or without padding, strict/loose decode. Text goes through UTF-8 bytes. A result that is not valid UTF-8 is shown as hex, with "Save bytes as file…" | Must | S | M1 |
| TX-03 | URL percent-encode/decode (component). Lone surrogates are reported, not thrown. | Must | S | M1 |
| TX-04 | Hex (Base16) ↔ text, with selectable output format (spaced, plain, `0x`) | Should | S | M2 |
| TX-05 | Case conversion: UPPER, lower, Proper, Sentence, iNVERT, plus camelCase, snake_case, kebab-case | Should | S | M2 |
| TX-06 | Escape/unescape: JSON string, HTML entities, Unicode `\uXXXX` | Should | S | M2 |
| TX-07 | Quoted-printable encode/decode | Could | S | M2 |
| TX-08 | Hash of the selection: SHA-1/256/512 (and MD5), copied to the clipboard. MD5 is not offered by the Web Crypto API (**UNVERIFIED**, not retrieved), so hashing may run on the Rust side | Could | S | M2 |
| TX-09 | Base32 encode/decode (RFC 4648 §6) | Could | S | M2 |
| — | SAML decode | Won't | — | — |

Implementation note: a pure TypeScript codec module with no dependencies. `Uint8Array.fromBase64` is used only after feature detection, because "Baseline 2025" support in WebKitGTK and WKWebView is uncertain.

## Roadmap impact

- **New task `m1-text-conversions`** (TX-01, TX-02, TX-03): depends on `m1-command-palette` and `m1-tabs-documents`. It becomes a dependency of `m1-mvp-release`.
- **New task `m2-text-conversions-extra`** (TX-04…TX-09): depends on `m1-mvp-release`. It becomes a dependency of `m2-full-release`.
- Also updated: the Decisions table (D12), milestone task counts, M1/M2 demo scripts and acceptance criteria, coverage rows TX-01…TX-03, the HIGH-risk list (no new trigger: TX-08 runs on the Rust side without spawning processes).
- **KNOWLEDGE_BASE.md:** new topic "n. Text conversions" with the sources above.
- **FEATURES.md:** TX rows, a requested-feature row "Text conversions", milestone lists and counts.

## Impact (C2)

- **affected_paths:** `docs/ROADMAP.md`, `docs/FEATURES.md`, `docs/KNOWLEDGE_BASE.md`, `WORKFLOW_HANDOFFS/kb-feature-spec/checks`. The KB check learns topic n and the new requested name.
- **Reopened:** roadmap S1, S2, S3 (their paths include `docs/ROADMAP.md`). They are re-verified by C6-VERIFY (AC1, AC2, AC3).
- **Invariants:**
  - existing feature IDs and task slugs are unchanged;
  - every existing Must stays covered;
  - no source code;
  - topics a–m unchanged except the Sources table.
- **Scope extension** beyond the r1 scope (`docs/FEATURES.md`, `docs/KNOWLEDGE_BASE.md`, `WORKFLOW_HANDOFFS/kb-feature-spec/checks`): authorized only by the owner's approval of r2 (K8).

## Insertion (C3)

`new_milestone`: all roadmap steps are complete, and the evolution adds a whole new activity after them.

## Relation to the open change CR-001

CR-001 is open on task `m0-tauri-scaffold`, a different task with disjoint paths (`src-tauri/icons`). K11 concerns new requests on the same task, so EV-001 can run before C2-BASE of CR-001. The owner asked for this order.

## Risk

Approval-gate level **MEDIUM**: a change-assurance plan, 4 files plus audit files, and a scope extension. No HIGH trigger.

**Rollback:** `git revert` of the EV-001 commits on branch `chore/spec-text-conversions`. The baseline run proves the pre-change state.

Contingencies: K1..K12 apply as written in change-assurance
