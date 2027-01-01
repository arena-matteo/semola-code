# REQUEST: m1-text-conversions (T34)

From `docs/ROADMAP.md`, unchanged. On 2026-12-31 the owner asked to go on with the roadmap.

```text
TASK REQUEST — paste into Promptizer
Slug: m1-text-conversions
Intent: "Convert" commands (palette and editor context menu) that transform the selection, or the whole document, as one undoable edit or into a new tab: Base64 encode/decode (standard/base64url, padding on/off, strict/loose) and URL percent-encode/decode.
Task class: substantial
Context: KB §n; TX-01, TX-02, TX-03. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m1-text-conversions/.
Constraints: Pure TypeScript codec module, no new dependency; text ↔ bytes always via UTF-8 (never btoa/atob on text); Uint8Array.fromBase64/toBase64 only behind feature detection; errors never change the text; non-UTF-8 decode results shown as hex, "Save bytes as file…" first shows a warning popup about the risk (bytes written as decoded, unchecked; possible overwrite) with Cancel as the default button, then reuses the existing save command and dialog, and the save is logged; command labels in EN and IT catalogs. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m1-text-conversions, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Vitest with the RFC 4648 §10 test vectors, non-ASCII round-trips, strict-mode rejections, lone-surrogate URL input; e2e: encode/decode a selection and undo it in one step.
Out of scope: Hex, case, escapes, quoted-printable, hashes, Base32 (m2-text-conversions-extra). Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m1-i18n-foundation, m1-command-palette, m1-tabs-documents
Narrowest verification: npm run test -- --run convert (PROPOSED; real command per project-context.md after M0)
HIGH-risk triggers: file-system writes (save decoded bytes as a file)
```
