# REQUEST: m1-outline-json-xml

## Owner (2026-12-14)

> avvia prossimo tas

Next roadmap task (docs/ROADMAP.md, T29):

```text
Slug: m1-outline-json-xml
Intent: Outline view in the sidebar built from the Lezer syntax tree for JSON and XML; click-to-jump selects the node; cursor movement highlights the node.
Task class: substantial
Context: KB §g; OL-01, OL-02. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m1-outline-json-xml/.
Constraints: Debounced refresh (300 ms, PROPOSED); disabled in large-file mode; tree model {label, kind, from, to, children}. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m1-outline-json-xml, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Vitest: tree model from fixtures (nested JSON, XML with attributes/namespaces); e2e: click node moves cursor to expected offset.
Out of scope: YAML/TOML. Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m1-syntax-highlighting, m0-workbench-layout
Narrowest verification: npm run test -- --run outline (PROPOSED; real command per project-context.md after M0)
HIGH-risk triggers: none expected
```

## Owner's decisions (2026-12-14)

- Placement: "Sezione sotto l'Explorer" — as in VS Code, a collapsible Outline section at the bottom of the Explorer side bar, under the file tree.
- Cursor: "Evidenzia e rivela" — as VS Code's Follow Cursor: the node at the cursor is highlighted, its parents expanded and the view scrolled to it.
- Filter: "Sì, campo filtro" — a field at the top of the section keeps the nodes whose label contains the text, with their parents.
- Scope widened by the owner, during the planning: "voglio che questa cosa pero` sia fattibile per tutti i linguaggi di markup o json like o simili, ad esempio yaml". Asked which families beyond JSON and XML, the owner chose all four offered: **YAML**, **HTML (and Vue, ASP, JSP…)**, **Markdown** (headings), **TOML, INI and properties** (with a line reader, since they have no syntax tree). The roadmap's "Out of scope: YAML/TOML" is therefore lifted: this task also delivers OL-03 (planned as T53 `m2-outline-yaml-toml`).

## Owner's request at the check (2026-12-14, after S4)

At the start of the S5 check, with a screenshot of the section under the file tree: "non mi piace dove e` situato struttura … fai una icona/voce in piu sotto a esplora risorse e ricerca. Dopo aver fatto questo rifacciamo tutti i test". A change of the placement decided in planning (a request, not a defect): the Outline becomes its own view in the Activity Bar, a third icon under Explorer and Search; then the whole check again.
