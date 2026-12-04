# Original request: kb-feature-spec (verbatim)

Source: owner message in the Claude Code session of 2026-12-04, pasted as "PROMPT 1/3".

# PROMPT 1/3 — Knowledge base & feature spec (workflow task slug: kb-feature-spec)

Objective: Build a local knowledge base for "Semola Code", a portable, cross-platform, lightweight code/text editor, and derive from it a complete feature specification (baseline editor features + custom requirements). Design/analysis only, no application code.

Context:
- Product: Semola Code. Targets: Windows, macOS, Linux. Portable (no installer or admin rights required, settings stored next to the executable or in a configurable dir). Light (low RAM/startup) and simple to use.
- UX/GUI reference: VS Code / Xcode. Layout: left sidebar, tabbed central editor, bottom panel, status bar.
- Empty project. Outputs under ./docs/. Workflow artifacts under WORKFLOW_HANDOFFS/kb-feature-spec/ per the agent-workflow template. Plan steps are one per topic group so each is independently verifiable.

Requirements:
1. Research via web (official docs, specs, reputable repos). For each topic record: summary, key design decisions, relevant libraries, license, source URL. Topics:
   a. Baseline editor features: editing, multi-cursor, find/replace with regex, undo/redo, tabs, split view, command palette, keybindings, settings, session restore, encoding/EOL, large-file handling, i18n IT/EN.
   b. Cross-platform lightweight stacks: Tauri, Electron, Qt, Flutter Desktop, native Rust (egui/iced). Compare binary size, RAM, startup, portable packaging, terminal support, editor-component availability, maintenance cost.
   c. Editor engines: CodeMirror 6, Monaco, Ace, tree-sitter based. Compare size, performance, language coverage, theming, extensibility.
   d. Syntax highlighting and language detection: TextMate grammars, Lezer, tree-sitter, extension/shebang/content-based detection. How to cover the majority of languages and extensions.
   e. Integrated terminal: xterm.js + PTY (portable-pty/node-pty), cross-platform shell handling.
   f. File explorer: multi-root workspaces, create file/folder with any extension, file watching.
   g. Structure outline for JSON/XML (optionally YAML/TOML): navigable tree of objects/sub-objects in the left sidebar, click-to-jump to source position.
   h. Syntax-aware autocomplete (detected or user-selected syntax): keywords, snippets, in-file symbols; optional LSP as later phase.
   i. Formatter/pretty-printer per language + user-defined formatting rules engine (declarative rules file + UI function to create/edit rules).
   j. "Suggest save format": after syntax detection, suggest (never auto-apply) the matching extension/format on save.
   k. Color themes (Google-like and Xcode-like, light/dark), theme file format (VS Code theme JSON compatibility).
   l. Epoch converter: s/ms/µs/ns ↔ human date, selectable timezone, live "now".
   m. Comparator/diff for JSON, XML, plain text: semantic diff for JSON/XML (key-order and whitespace-insensitive option), side-by-side and inline.
2. Write ./docs/KNOWLEDGE_BASE.md (by topic a–m, sources section).
3. Write ./docs/FEATURES.md: matrix (ID, name, description, origin baseline|requested, MoSCoW priority, complexity S/M/L, dependencies), grouped into proposed milestones (M0 skeleton → MVP → full).
4. Write ./docs/STACK_DECISION.md: ADR-style, scored comparison, one explicit recommendation, rejected alternatives, risk list.
5. Cite only sources actually retrieved. Mark unverified claims "UNVERIFIED". No fabricated versions or benchmarks.

Assumptions:
- Stack hypothesis to validate, not mandatory: Tauri 2 + TypeScript + CodeMirror 6 + xterm.js + portable-pty. Override only if research contradicts it.
- Language support target: top ~50 languages/formats plus common config/data formats.
- UI languages: Italian and English.

Out of scope: application source code, repo/remote setup, dependency installation.

Acceptance criteria:
1. docs/KNOWLEDGE_BASE.md covers topics a–m, each with at least one source URL.
2. docs/FEATURES.md maps every user-requested feature to an ID with priority and milestone.
3. docs/STACK_DECISION.md ends with one explicit recommendation.
4. No source code files created.

Expected response format: canonical handoff JSON per template + file list + 10-line summary of stack decision and MVP scope.

DONE WHEN: the three docs exist, a scripted check confirms topics a–m headings exist in KNOWLEDGE_BASE.md and every requested feature name appears in FEATURES.md.
