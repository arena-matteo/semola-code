# REQUEST: m1-autocomplete-basic

Roadmap task (docs/ROADMAP.md, T32):

```text
TASK REQUEST — paste into Promptizer
Slug: m1-autocomplete-basic
Intent: Completion sources selected by active language: keyword lists, buffer words, syntax-tree symbols (JSON keys, XML tags/attributes, CSS properties), and the words learned from the user's corrected files (`learning.suggest(language, prefix, previous)` of m1-language-registry: words by prefix, those usually following the previous word first).
Task class: substantial
Context: KB §h decision 1; AC-01. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m1-autocomplete-basic/.
Constraints: Keyword lists as JSON per language id; disabled in large-file mode; setting to turn off; the learned source has its own setting `editor.learnedSuggestions` (boolean, default true; off when `languages.learning` is off) (owner: auto fill must be switchable in settings). Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m1-autocomplete-basic, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Vitest per source; e2e: typing in Python file suggests `def`.
Out of scope: Snippets, LSP. Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m1-language-picker, m1-language-registry
Narrowest verification: npm run test -- --run autocomplete (PROPOSED; real command per project-context.md after M0)
HIGH-risk triggers: none expected
```

## Owner's decisions (2026-12-30)

Asked when the suggestions appear (A: by themselves while typing and with Ctrl+Space; B: only with Ctrl+Space), which keys accept (A: Enter and Tab; B: only Tab) and for which languages there are keywords from the start (A: about twenty of the most used; B: as many as possible):

> 1 : A, 2 : A, C : B

The last one is read as the third question, answer B.

## Proposed by the Planner, decided by approving the plan

Not in the roadmap text: lists generated from the installed packages, one per highlighter and not per language id; the order of the suggestions; when the list stays closed; Option+Esc on macOS; the names of the settings and of the command.
