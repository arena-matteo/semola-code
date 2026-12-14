<!--
  The Outline section under the Explorer (m1-outline-json-xml, THINK decision 4): a collapsible
  header, a filter field and the tree of the shown document's structure. A click selects the node
  in the editor; Enter does too and moves the focus there. The node at the cursor is highlighted,
  its parents expanded and scrolled into view while followCursor is on and the filter is empty.
  Rows are drawn only for what is visible.
-->
<script lang="ts">
  import { tick } from "svelte";
  import { t } from "../i18n";
  import type { OutlineSnapshot } from "./controller";
  import { filterOutline, matches } from "./model";
  import type { OutlineKind, OutlineNode } from "./nodes";
  import { flatten, outlineKey, topLevel, typeAhead, type Row } from "./rows";

  interface Props {
    snapshot: OutlineSnapshot;
    open: boolean;
    followCursor: boolean;
    ontoggle: () => void;
    onjump: (node: OutlineNode, focus: boolean) => void;
  }
  let { snapshot, open, followCursor, ontoggle, onjump }: Props = $props();

  const ROW_HEIGHT = 22;
  const OVERSCAN = 8;
  const TYPE_AHEAD_MS = 700;

  const ICONS: Record<OutlineKind, string> = {
    object: "{}",
    array: "[]",
    key: "•",
    element: "<>",
    attribute: "@",
    scalar: "·",
    document: "§",
    heading: "#",
    section: "▤",
  };

  let expanded = $state<Set<string>>(new Set());
  let selected = $state<string | null>(null);
  let query = $state("");
  let list: HTMLDivElement | undefined = $state();
  let scrollTop = $state(0);
  let height = $state(0);
  // Nothing measured (tests without layout): as if 600 px were in view.
  const viewHeight = $derived(height > 0 ? height : 600);
  let typed = "";
  let typedTimer: ReturnType<typeof setTimeout> | undefined;

  const nodes = $derived(snapshot.result?.nodes ?? []);
  const filtering = $derived(query.trim().length > 0);
  const rows = $derived(
    filtering ? flatten(filterOutline(nodes, query), expanded, true) : flatten(nodes, expanded),
  );
  const first = $derived(Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN));
  const last = $derived(
    Math.min(rows.length, Math.ceil((scrollTop + viewHeight) / ROW_HEIGHT) + OVERSCAN),
  );
  const shown = $derived(rows.slice(first, last).map((row, i) => ({ row, at: first + i })));

  // Another document: the top level opens expanded, nothing selected.
  let shownKey = "";
  $effect(() => {
    const key = snapshot.key;
    const result = snapshot.result;
    if (key === shownKey || !result) return;
    shownKey = key;
    expanded = new Set(topLevel(result.nodes));
    selected = null;
    scrollTop = 0;
    if (list) list.scrollTop = 0;
  });

  // Follow cursor (owner's decision): highlight, expand the parents, scroll to the node.
  let followed = "";
  $effect(() => {
    const active = snapshot.active;
    const sig = `${snapshot.key}\n${active.join("\n")}`;
    if (!followCursor || filtering || active.length === 0 || sig === followed) return;
    followed = sig;
    const parents = active.slice(0, -1).filter((id) => !expanded.has(id));
    if (parents.length > 0) expanded = new Set([...expanded, ...parents]);
    selected = active[active.length - 1]!;
    void tick().then(() => reveal(selected));
  });

  // The height in view, without bind:clientHeight (ResizeObserver is optional here).
  $effect(() => {
    const el = list;
    if (!el) return;
    const measure = () => (height = el.clientHeight);
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(el);
    return () => observer?.disconnect();
  });

  const rowId = (id: string) => `outline-row-${encodeURIComponent(id)}`;

  function reveal(id: string | null): void {
    if (!list || id === null) return;
    const at = rows.findIndex((r) => r.node.id === id);
    if (at === -1) return;
    const top = at * ROW_HEIGHT;
    if (top < list.scrollTop) list.scrollTop = top;
    else if (top + ROW_HEIGHT > list.scrollTop + viewHeight) {
      list.scrollTop = top + ROW_HEIGHT - viewHeight;
    }
    scrollTop = list.scrollTop;
  }

  // The expanded set is replaced, never changed in place: each change is one new state.
  const without = (set: ReadonlySet<string>, id: string) =>
    new Set([...set].filter((x) => x !== id));

  function toggle(row: Row): void {
    if (!row.expandable) return;
    const id = row.node.id;
    expanded = expanded.has(id) ? without(expanded, id) : new Set([...expanded, id]);
  }

  function choose(id: string): void {
    selected = id;
    void tick().then(() => reveal(id));
  }

  function onrowclick(row: Row, event: MouseEvent): void {
    selected = row.node.id;
    const target = event.target instanceof Element ? event.target : null;
    if (target?.closest(".twisty")) {
      toggle(row);
      return;
    }
    onjump(row.node, false);
  }

  function onkeydown(event: KeyboardEvent): void {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const result = outlineKey(rows, selected, event.key);
    if (result) {
      event.preventDefault();
      if (result.expand) expanded = new Set([...expanded, result.expand]);
      if (result.collapse) expanded = without(expanded, result.collapse);
      choose(result.select);
      const row = rows.find((r) => r.node.id === result.select);
      if (row && result.jump) onjump(row.node, result.jump.focus);
      return;
    }
    if (event.key.length === 1 && event.key !== " ") {
      clearTimeout(typedTimer);
      typed += event.key;
      typedTimer = setTimeout(() => (typed = ""), TYPE_AHEAD_MS);
      const found = typeAhead(rows, selected, typed);
      if (found) choose(found);
      event.preventDefault();
    }
  }

  function onfilterkeydown(event: KeyboardEvent): void {
    if (event.key === "Escape" && query) {
      query = "";
      event.preventDefault();
      event.stopPropagation();
    } else if (event.key === "ArrowDown" && rows.length > 0) {
      event.preventDefault();
      choose(rows[0]!.node.id);
      list?.focus();
    }
  }

  const labelOf = (node: OutlineNode) =>
    node.kind === "document" ? t("outline.document", { n: node.label }) : node.label;

  /** Collapses every node (Collapse All). */
  export function collapseAll(): void {
    expanded = new Set();
    selected = null;
    if (list) list.scrollTop = 0;
    scrollTop = 0;
  }

  /** Moves the keyboard to the tree (Focus on Outline View). */
  export async function focus(): Promise<void> {
    await tick();
    if (selected === null && rows.length > 0) selected = rows[0]!.node.id;
    if (list) list.focus();
  }

  const message = $derived.by((): string | null => {
    switch (snapshot.status) {
      case "none":
        return t("outline.none");
      case "large":
        return t("outline.large");
      case "unsupported":
        return t("outline.unsupported", { language: snapshot.languageName });
      case "pending":
        return t("outline.pending");
      case "ready":
        if (nodes.length === 0) return t("outline.empty");
        if (rows.length === 0) return t("outline.noMatch");
        return null;
    }
    return null;
  });
</script>

<div class="outline" class:open role="region" aria-label={t("outline.title")}>
  <header>
    <button
      type="button"
      class="title"
      aria-expanded={open}
      aria-controls="outline-body"
      onclick={ontoggle}
    >
      <span class="twisty" class:open aria-hidden="true">›</span>
      <h2>{t("outline.title")}</h2>
    </button>
    {#if open}
      <div class="actions">
        <button
          type="button"
          title={t("outline.collapseAll")}
          aria-label={t("outline.collapseAll")}
          onclick={collapseAll}
        >
          ⊟
        </button>
      </div>
    {/if}
  </header>
  {#if open}
    <div class="body" id="outline-body">
      <input
        class="filter"
        type="search"
        placeholder={t("outline.filter")}
        aria-label={t("outline.filter")}
        spellcheck="false"
        autocomplete="off"
        bind:value={query}
        onkeydown={onfilterkeydown}
      />
      {#if message}
        <p class="message" role="status">{message}</p>
      {:else}
        <div
          class="tree"
          role="tree"
          tabindex="0"
          aria-label={t("outline.treeLabel")}
          aria-activedescendant={selected && shown.some((s) => s.row.node.id === selected)
            ? rowId(selected)
            : undefined}
          bind:this={list}
          onscroll={() => (scrollTop = list?.scrollTop ?? 0)}
          {onkeydown}
        >
          <div class="rows" style:height="{rows.length * ROW_HEIGHT}px">
            {#each shown as { row, at } (row.node.id)}
              <!-- svelte-ignore a11y_click_events_have_key_events (the tree handles the keys) -->
              <div
                class="row"
                class:selected={row.node.id === selected}
                class:match={filtering && matches(row.node, query)}
                id={rowId(row.node.id)}
                role="treeitem"
                tabindex="-1"
                aria-level={row.depth + 1}
                aria-expanded={row.expandable ? row.expanded : undefined}
                aria-selected={row.node.id === selected}
                aria-posinset={row.index}
                aria-setsize={row.siblings}
                data-id={row.node.id}
                data-kind={row.node.kind}
                style:top="{at * ROW_HEIGHT}px"
                style:padding-left="{6 + row.depth * 12}px"
                onclick={(event) => onrowclick(row, event)}
              >
                <span class="twisty" class:open={row.expanded} aria-hidden="true">
                  {row.expandable ? "›" : ""}
                </span>
                <span class="icon kind-{row.node.kind}" aria-hidden="true">
                  {ICONS[row.node.kind]}
                </span>
                <span class="label">{labelOf(row.node)}</span>
                {#if row.node.detail}<span class="detail">{row.node.detail}</span>{/if}
              </div>
            {/each}
          </div>
        </div>
      {/if}
      {#if snapshot.result?.truncated}
        <p class="truncated" role="note">
          {t("outline.truncated", { n: String(snapshot.result.count) })}
        </p>
      {/if}
    </div>
  {/if}
</div>

<style>
  .outline {
    flex: none;
    display: flex;
    flex-direction: column;
    min-height: 0;
    border-top: 1px solid rgb(128 128 128 / 0.25);
  }
  .outline.open {
    flex: 0 0 40%;
    min-height: 120px;
  }
  header {
    display: flex;
    align-items: center;
    padding: 2px 8px 2px 4px;
  }
  .title {
    display: flex;
    align-items: center;
    gap: 4px;
    flex: 1;
    min-width: 0;
    padding: 4px;
    border: none;
    background: transparent;
    color: inherit;
    cursor: pointer;
    text-align: left;
  }
  .title:focus-visible,
  .actions button:focus-visible,
  .filter:focus-visible {
    outline: 1px solid var(--wb-focus, #0a84ff);
    outline-offset: -1px;
  }
  h2 {
    margin: 0;
    font-size: 11px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--wb-sidebar-muted);
  }
  .actions {
    display: flex;
    gap: 2px;
  }
  .actions button {
    width: 22px;
    height: 22px;
    padding: 0;
    border: none;
    border-radius: 4px;
    background: transparent;
    color: var(--wb-sidebar-text);
    cursor: pointer;
  }
  .actions button:hover {
    background: var(--wb-hover, rgb(128 128 128 / 0.15));
  }
  .body {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-height: 0;
  }
  .filter {
    margin: 2px 8px 4px;
    padding: 3px 6px;
    border: 1px solid rgb(128 128 128 / 0.35);
    border-radius: 4px;
    background: var(--wb-input-bg, transparent);
    color: inherit;
    font: inherit;
    font-size: 12px;
  }
  .tree {
    position: relative;
    flex: 1;
    min-height: 0;
    overflow: auto;
    outline: none;
  }
  .rows {
    position: relative;
  }
  .row {
    position: absolute;
    left: 0;
    right: 0;
    height: 22px;
    display: flex;
    align-items: center;
    gap: 4px;
    padding-right: 8px;
    white-space: nowrap;
    cursor: pointer;
    font-size: 13px;
  }
  .row:hover {
    background: var(--wb-hover, rgb(128 128 128 / 0.12));
  }
  .row.selected {
    background: var(--wb-selection, rgba(10, 132, 255, 0.2));
  }
  .tree:focus-visible .row.selected {
    outline: 1px solid var(--wb-focus, #0a84ff);
    outline-offset: -1px;
  }
  .row.match .label {
    font-weight: 600;
  }
  .twisty {
    flex: none;
    width: 12px;
    text-align: center;
    transition: transform 0.1s;
    color: var(--wb-sidebar-muted);
  }
  .twisty.open {
    transform: rotate(90deg);
  }
  .icon {
    flex: none;
    min-width: 16px;
    font-family: ui-monospace, monospace;
    font-size: 10px;
    text-align: center;
    color: var(--wb-accent);
  }
  .label {
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .detail {
    overflow: hidden;
    text-overflow: ellipsis;
    color: var(--wb-sidebar-muted);
    font-size: 12px;
  }
  .message,
  .truncated {
    margin: 0;
    padding: 4px 12px;
    color: var(--wb-sidebar-muted);
  }
  .truncated {
    font-size: 11px;
  }
</style>
