<script lang="ts">
  // The explorer (m1-explorer-multiroot, THINK decision 4): the workspace's folders as an ARIA
  // tree, listed lazily by Rust. Only the rows in view are in the DOM (fixed row height), so a
  // folder with tens of thousands of entries stays smooth. A click previews a file, a double
  // click or Enter opens it to stay; folders toggle. The roots have a context menu.
  import { tick } from "svelte";
  import { t } from "../lib/i18n";
  import type { ExplorerTree, Row } from "../lib/explorer/tree";
  import { treeKey, typeAhead } from "../lib/explorer/tree";
  import type { WorkspaceStore } from "../lib/workspace/workspace";
  import { lastSegment } from "../lib/workspace/workspace";
  import ContextMenu, { type MenuItem } from "../lib/ui/ContextMenu.svelte";

  interface Props {
    workspace: WorkspaceStore;
    tree: ExplorerTree;
    showHidden: boolean;
    /** Opens a file: as a preview, or to stay (and focus the editor). */
    onopen: (path: string, preview: boolean) => void;
    oncommand: (
      id:
        | "addFolder"
        | "openWorkspace"
        | "saveWorkspaceAs"
        | "refresh"
        | "collapseAll"
        | "removeFolder",
      path?: string,
    ) => void;
  }
  let { workspace, tree, showHidden, onopen, oncommand }: Props = $props();

  const ROW_HEIGHT = 22;
  const OVERSCAN = 10;
  const TYPE_AHEAD_MS = 700;

  const ws = $derived($workspace);
  const treeState = $derived($tree);
  const rows: Row[] = $derived.by(() => {
    void treeState;
    return tree.rows(showHidden);
  });

  let list = $state<HTMLDivElement | null>(null);
  let scrollTop = $state(0);
  let height = $state(0);
  const viewHeight = $derived(height > 0 ? height : 600);
  const first = $derived(Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN));
  const last = $derived(
    Math.min(rows.length, Math.ceil((scrollTop + viewHeight) / ROW_HEIGHT) + OVERSCAN),
  );
  const shown = $derived(rows.slice(first, last).map((row, i) => ({ row, at: first + i })));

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

  const rowId = (path: string) => `explorer-row-${encodeURIComponent(path)}`;
  const title = $derived(
    ws.file
      ? lastSegment(ws.file).replace(/\.semola-workspace$/i, "")
      : ws.folders.length > 1
        ? t("explorer.untitled")
        : "",
  );

  /** Scrolls so the row at `index` is in view. */
  function scrollToIndex(index: number) {
    if (!list || index < 0) return;
    const top = index * ROW_HEIGHT;
    if (top < list.scrollTop) list.scrollTop = top;
    else if (top + ROW_HEIGHT > list.scrollTop + viewHeight) {
      list.scrollTop = top + ROW_HEIGHT - viewHeight;
    }
    scrollTop = list.scrollTop;
  }

  function choose(path: string) {
    tree.select(path);
    scrollToIndex(rows.findIndex((r) => r.path === path));
  }

  function act(row: Row, action: "open" | "preview" | "toggle") {
    if (action === "toggle") void tree.toggle(row.path);
    else if (row.openable && !row.unreachable) onopen(row.path, action === "preview");
  }

  function onclick(row: Row) {
    tree.select(row.path);
    list?.focus();
    act(row, row.expandable ? "toggle" : "preview");
  }

  function ondblclick(row: Row) {
    if (!row.expandable) act(row, "open");
  }

  let typed = "";
  let typedTimer: ReturnType<typeof setTimeout> | undefined;

  function onkeydown(event: KeyboardEvent) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey)) {
      const row = rows.find((r) => r.path === treeState.selected);
      if (row) openMenuAtRow(row);
      event.preventDefault();
      return;
    }
    const result = treeKey(rows, treeState.selected, event.key);
    if (result) {
      event.preventDefault();
      if (result.expand) void tree.expand(result.expand);
      if (result.collapse) tree.collapse(result.collapse);
      if (result.select) choose(result.select);
      const row = rows.find((r) => r.path === result.select);
      if (row && result.action) act(row, result.action);
      return;
    }
    if (event.key.length === 1 && event.key !== " ") {
      clearTimeout(typedTimer);
      typed += event.key;
      typedTimer = setTimeout(() => (typed = ""), TYPE_AHEAD_MS);
      const found = typeAhead(rows, treeState.selected, typed);
      if (found) choose(found);
      event.preventDefault();
    }
  }

  // The context menu.
  let menu = $state<{ row: Row; x: number; y: number } | null>(null);

  function menuItems(row: Row): MenuItem[] {
    const items: MenuItem[] = [];
    if (row.expandable || row.isRoot) {
      items.push({
        id: "refresh",
        label: t("explorer.refresh"),
        run: () => oncommand("refresh", row.path),
      });
    }
    if (row.isRoot) {
      items.push({
        id: "removeFolder",
        label: t("explorer.removeFolder"),
        run: () => oncommand("removeFolder", row.path),
      });
    }
    return items;
  }

  function openMenuAtRow(row: Row) {
    if (menuItems(row).length === 0) return;
    const el = list?.querySelector<HTMLElement>(`#${CSS.escape(rowId(row.path))}`);
    const rect = el?.getBoundingClientRect();
    menu = { row, x: rect ? rect.left + 16 : 0, y: rect ? rect.bottom : 0 };
  }

  function oncontextmenu(event: MouseEvent, row: Row) {
    event.preventDefault();
    tree.select(row.path);
    if (menuItems(row).length === 0) return;
    if (event.clientX === 0 && event.clientY === 0) openMenuAtRow(row);
    else menu = { row, x: event.clientX, y: event.clientY };
  }

  async function closeMenu() {
    menu = null;
    await tick();
    list?.focus();
  }
</script>

<div class="explorer">
  <header>
    <h2>{t("activity.explorer")}</h2>
    {#if title}<span class="workspace-name" title={ws.file ?? ""}>{title}</span>{/if}
    <div class="actions">
      <button
        type="button"
        title={t("explorer.addFolder")}
        aria-label={t("explorer.addFolder")}
        onclick={() => oncommand("addFolder")}
      >
        +
      </button>
      {#if ws.folders.length > 0}
        <button
          type="button"
          title={t("explorer.refresh")}
          aria-label={t("explorer.refresh")}
          onclick={() => oncommand("refresh")}
        >
          ⟳
        </button>
        <button
          type="button"
          title={t("explorer.collapseAll")}
          aria-label={t("explorer.collapseAll")}
          onclick={() => oncommand("collapseAll")}
        >
          ⊟
        </button>
      {/if}
    </div>
  </header>
  {#if ws.error}
    <div class="error" role="alert">
      <span>{ws.error}</span>
      <button type="button" class="dismiss" onclick={() => workspace.dismissError()}>
        {t("editor.dismiss")}
      </button>
    </div>
  {/if}
  {#if ws.folders.length === 0}
    <div class="empty">
      <p>{t("explorer.empty")}</p>
      <button type="button" onclick={() => oncommand("addFolder")}>
        {t("explorer.addFolder")}
      </button>
      <button type="button" onclick={() => oncommand("openWorkspace")}>
        {t("explorer.openWorkspace")}
      </button>
    </div>
  {:else}
    <div
      class="tree"
      role="tree"
      tabindex="0"
      aria-label={t("explorer.treeLabel")}
      aria-activedescendant={treeState.selected &&
      shown.some((s) => s.row.path === treeState.selected)
        ? rowId(treeState.selected)
        : undefined}
      bind:this={list}
      onscroll={() => (scrollTop = list?.scrollTop ?? 0)}
      {onkeydown}
    >
      <div class="rows" style:height="{rows.length * ROW_HEIGHT}px">
        {#each shown as { row, at } (row.path)}
          <!-- svelte-ignore a11y_click_events_have_key_events (the tree handles the keys) -->
          <div
            class="row"
            class:selected={row.path === treeState.selected}
            class:root={row.isRoot}
            class:hidden-file={row.hidden}
            class:unreachable={row.unreachable}
            id={rowId(row.path)}
            role="treeitem"
            tabindex="-1"
            aria-level={row.depth + 1}
            aria-expanded={row.expandable ? row.expanded : undefined}
            aria-selected={row.path === treeState.selected}
            aria-posinset={row.index}
            aria-setsize={row.siblings}
            aria-busy={row.loading || undefined}
            title={row.unreachable
              ? t(row.isRoot ? "explorer.missingFolder" : "explorer.unreachable", {
                  path: row.path,
                })
              : row.path}
            data-path={row.path}
            data-kind={row.kind}
            style:top="{at * ROW_HEIGHT}px"
            style:padding-left="{8 + row.depth * 12}px"
            onclick={() => onclick(row)}
            ondblclick={() => ondblclick(row)}
            oncontextmenu={(event) => oncontextmenu(event, row)}
          >
            <span class="twisty" class:open={row.expanded} aria-hidden="true">
              {row.expandable ? "›" : ""}
            </span>
            <span class="name">{row.name}</span>
            {#if row.kind === "link"}<span class="link" aria-hidden="true">↪</span>{/if}
            {#if row.error}<span class="row-error">{row.error}</span>{/if}
          </div>
        {/each}
      </div>
    </div>
  {/if}
</div>
{#if menu}
  <ContextMenu
    label={t("explorer.menuLabel", { name: menu.row.name })}
    items={menuItems(menu.row)}
    x={menu.x}
    y={menu.y}
    onclose={closeMenu}
  />
{/if}

<style>
  .explorer {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
  }
  header {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 6px 8px 4px 12px;
  }
  h2 {
    margin: 0;
    font-size: 11px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--wb-sidebar-muted);
  }
  .workspace-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 11px;
    color: var(--wb-sidebar-muted);
  }
  .actions {
    margin-left: auto;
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
  .actions button:hover,
  .actions button:focus-visible {
    background: var(--wb-hover, rgba(127, 127, 127, 0.2));
  }
  .error {
    display: flex;
    gap: 6px;
    align-items: start;
    margin: 4px 8px;
    padding: 6px 8px;
    border-radius: 4px;
    background: var(--wb-banner-bg, rgba(255, 170, 0, 0.15));
    font-size: 12px;
  }
  .error span {
    flex: 1;
    overflow-wrap: anywhere;
  }
  .empty {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 4px 12px;
  }
  .empty p {
    margin: 0;
    color: var(--wb-sidebar-muted);
  }
  .tree {
    position: relative;
    flex: 1;
    min-height: 0;
    overflow: auto;
    outline: none;
  }
  .tree:focus-visible .row.selected {
    outline: 1px solid var(--wb-focus, #0a84ff);
    outline-offset: -1px;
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
    cursor: default;
    user-select: none;
  }
  .row:hover {
    background: var(--wb-hover, rgba(127, 127, 127, 0.12));
  }
  .row.selected {
    background: var(--wb-selection, rgba(10, 132, 255, 0.2));
  }
  .row.root .name {
    font-weight: 600;
  }
  .row.hidden-file .name,
  .row.unreachable .name {
    opacity: 0.6;
  }
  .row.unreachable .name {
    font-style: italic;
  }
  .twisty {
    flex: none;
    width: 12px;
    text-align: center;
    transition: transform 0.1s;
  }
  .twisty.open {
    transform: rotate(90deg);
  }
  .name {
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .link {
    opacity: 0.7;
  }
  .row-error {
    overflow: hidden;
    text-overflow: ellipsis;
    font-size: 11px;
    color: var(--wb-error, #d33);
  }
</style>
