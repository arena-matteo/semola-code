<script lang="ts">
  // The explorer (m1-explorer-multiroot, THINK decision 4): the workspace's folders as an ARIA
  // tree, listed lazily by Rust. Only the rows in view are in the DOM (fixed row height), so a
  // folder with tens of thousands of entries stays smooth. A click previews a file, a double
  // click or Enter opens it to stay; folders toggle. Folders have a context menu. New File / New
  // Folder type the name in a row inside the folder (m1-explorer-create, THINK decision 3).
  // Each entry has an icon, and the name its color, from the palette and the theme
  // (m1-file-icons).
  import { tick } from "svelte";
  import { t } from "../i18n";
  import type { ExplorerTree, ExplorerWorkspace, Row } from "./tree";
  import { baseName, treeKey, typeAhead } from "./tree";
  import ContextMenu, { type MenuItem } from "../ui/ContextMenu.svelte";
  import FileIcon from "../ui/FileIcon.svelte";
  import { fileColorStyle, followTheme } from "../ui/file-colors";
  import { fileIcon, folderIcon, type FileIconSpec } from "../ui/file-icons";
  import type { ExplorerCreation } from "./create";
  import { describeName } from "./create";

  /** What can be done with nothing open, and its key. */
  interface StartItem {
    id: string;
    label: string;
    /** Empty: it has none. */
    keys: string;
    run: () => void;
  }

  interface Props {
    workspace: ExplorerWorkspace;
    tree: ExplorerTree;
    creation: ExplorerCreation;
    showHidden: boolean;
    /** Whether the names have the color of their icon. */
    colorNames?: boolean;
    /** Changes when the icons must be chosen again (files.associations). */
    icons?: number;
    /** Shown while no folder is open (m1-remember-session, THINK 17). */
    start?: readonly StartItem[];
    /** Opens a file: as a preview, or to stay (and focus the editor). */
    onopen: (path: string, preview: boolean) => void;
    oncommand: (
      id:
        | "openFolder"
        | "addFolder"
        | "openWorkspace"
        | "saveWorkspaceAs"
        | "refresh"
        | "collapseAll"
        | "removeFolder"
        | "newFile"
        | "newFolder",
      path?: string,
    ) => void;
  }
  let {
    workspace,
    tree,
    creation,
    showHidden,
    colorNames = true,
    icons = 0,
    start = [],
    onopen,
    oncommand,
  }: Props = $props();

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
  const iconOf = (row: Row) =>
    row.expandable || row.kind === "folder"
      ? folderIcon(row.path, row.expanded)
      : fileIcon(row.path);
  const shown = $derived.by(() => {
    void icons;
    return rows.slice(first, last).map((row, i) => ({ row, at: first + i, icon: iconOf(row) }));
  });

  /** The icon's color; hidden and unreachable entries have a fainter one that can be read. */
  const nameColor = (row: Row, icon: FileIconSpec) =>
    colorNames
      ? `var(--file-${icon.category}${row.hidden || row.unreachable ? "-faint" : ""}, inherit)`
      : undefined;

  // The colors of the icons and the names, read again when the theme or the palette changes.
  let colors = $state("");
  $effect(() => {
    colors = fileColorStyle();
    return followTheme(() => (colors = fileColorStyle()));
  });

  // The row where a new entry's name is typed, right under its folder; the rows after it move
  // down by its height: the name row and the messages, which wrap (r2, THINK 6).
  const draft = $derived($creation);
  let draftName = $state("");
  let draftRustError = $state<string | null>(null);
  let draftBusy = false;
  const draftAt = $derived(draft ? rows.findIndex((r) => r.path === draft.parent) + 1 : -1);
  const draftDepth = $derived(draftAt > 0 ? rows[draftAt - 1]!.depth + 1 : 0);
  const typedName = $derived(describeName(draftName));
  const draftMessages = $derived(
    draftRustError
      ? [{ text: draftRustError, error: true }]
      : typedName.error
        ? [{ text: typedName.error, error: true }]
        : typedName.warnings.map((text) => ({ text, error: false })),
  );
  let draftMessagesEl = $state<HTMLDivElement | null>(null);
  let messagesHeight = $state(0);
  // The messages' height as laid out; one row per message where nothing is measured (tests).
  const draftShift = $derived(
    draftAt > 0
      ? ROW_HEIGHT + (messagesHeight > 0 ? messagesHeight : draftMessages.length * ROW_HEIGHT)
      : 0,
  );
  const topOf = (at: number) => at * ROW_HEIGHT + (draftAt > 0 && at >= draftAt ? draftShift : 0);

  $effect(() => {
    const el = draftMessagesEl;
    void draftMessages;
    if (!el) {
      messagesHeight = 0;
      return;
    }
    const measure = () => (messagesHeight = draftMessages.length > 0 ? el.offsetHeight : 0);
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(el);
    return () => observer?.disconnect();
  });

  $effect(() => {
    // A new row starts empty.
    void draft;
    draftName = "";
    draftRustError = null;
  });

  /** Focuses the name field when it appears, and brings it into view. */
  function focusOnMount(input: HTMLInputElement) {
    input.focus();
    input.scrollIntoView?.({ block: "nearest" });
  }

  async function submitDraft() {
    if (!draft || draftBusy) return;
    if (draftName === "") {
      creation.cancel();
      await tick();
      list?.focus();
      return;
    }
    if (typedName.error) return;
    const kind = draft.kind;
    draftBusy = true;
    const result = await creation.submit(draftName);
    draftBusy = false;
    if ("error" in result) {
      draftRustError = result.error || null;
      return;
    }
    await tick();
    const index = rows.findIndex((r) => r.path === $tree.selected);
    scrollToIndex(index);
    if (kind === "file" && index >= 0) onopen(result.created.path, false);
    else list?.focus();
  }

  function cancelDraft() {
    if (draftBusy) return;
    creation.cancel();
  }

  function ondraftkeydown(event: KeyboardEvent) {
    // The tree's keys (arrows, type-ahead) do not apply while typing a name.
    event.stopPropagation();
    if (event.key === "Enter") {
      event.preventDefault();
      void submitDraft();
    } else if (event.key === "Escape") {
      event.preventDefault();
      cancelDraft();
      void tick().then(() => list?.focus());
    }
  }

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
      ? baseName(ws.file).replace(/\.semola-workspace$/i, "")
      : ws.folders.length > 1
        ? t("explorer.untitled")
        : "",
  );

  /** Scrolls so the row at `index` is in view. */
  function scrollToIndex(index: number) {
    if (!list || index < 0) return;
    const top = topOf(index);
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
    if ((row.expandable || row.isRoot) && !row.unreachable) {
      items.push(
        {
          id: "newFile",
          label: t("explorer.newFile"),
          run: () => oncommand("newFile", row.path),
        },
        {
          id: "newFolder",
          label: t("explorer.newFolder"),
          run: () => oncommand("newFolder", row.path),
        },
      );
    }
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
          title={t("explorer.newFile")}
          aria-label={t("explorer.newFile")}
          onclick={() => oncommand("newFile")}
        >
          <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
            <path d="M4 1.5h5l3 3V14.5H4z M9 1.5v3h3" fill="none" stroke="currentColor" />
            <path d="M8 7.5v5M5.5 10h5" stroke="currentColor" />
          </svg>
        </button>
        <button
          type="button"
          title={t("explorer.newFolder")}
          aria-label={t("explorer.newFolder")}
          onclick={() => oncommand("newFolder")}
        >
          <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
            <path d="M1.5 3.5h5l1.5 1.5h6.5v8.5h-13z" fill="none" stroke="currentColor" />
            <path d="M8 6.5v5M5.5 9h5" stroke="currentColor" />
          </svg>
        </button>
        <button
          type="button"
          title={t("explorer.refresh")}
          aria-label={t("explorer.refresh")}
          onclick={() => oncommand("refresh")}
        >
          <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
            <path d="M13 8a5 5 0 1 1-1-3 M12 2v3H9" fill="none" stroke="currentColor" />
          </svg>
        </button>
        <button
          type="button"
          title={t("explorer.collapseAll")}
          aria-label={t("explorer.collapseAll")}
          onclick={() => oncommand("collapseAll")}
        >
          <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
            <path d="M5 2l3 3 3-3 M3 8h10 M5 14l3-3 3 3" fill="none" stroke="currentColor" />
          </svg>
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
      <p>{ws.opening ? t("explorer.opening") : t("explorer.empty")}</p>
      {#each start as item (item.id)}
        <button type="button" data-start={item.id} onclick={item.run}>
          <span>{item.label}</span>
          {#if item.keys}<kbd>{item.keys}</kbd>{/if}
        </button>
      {/each}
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
      <div class="rows" style={colors} style:height="{rows.length * ROW_HEIGHT + draftShift}px">
        {#if draft && draftAt > 0}
          {#key draft}
            <div
              class="draft"
              style:top="{draftAt * ROW_HEIGHT}px"
              style:padding-left="{8 + draftDepth * 12}px"
              role="none"
            >
              <span class="twisty" aria-hidden="true">{draft.kind === "folder" ? "›" : ""}</span>
              <FileIcon
                icon={draft.kind === "folder" ? folderIcon(draftName, false) : fileIcon(draftName)}
              />
              <input
                type="text"
                class:invalid={draftMessages.some((m) => m.error)}
                aria-label={t(
                  draft.kind === "file"
                    ? "explorer.create.fileLabel"
                    : "explorer.create.folderLabel",
                )}
                aria-invalid={draftMessages.some((m) => m.error)}
                aria-describedby="explorer-draft-messages"
                spellcheck="false"
                autocomplete="off"
                bind:value={draftName}
                oninput={() => (draftRustError = null)}
                onkeydown={ondraftkeydown}
                onblur={cancelDraft}
                use:focusOnMount
              />
            </div>
            <div
              id="explorer-draft-messages"
              class="draft-messages"
              style:top="{(draftAt + 1) * ROW_HEIGHT}px"
              style:padding-left="{20 + draftDepth * 12}px"
              aria-live="polite"
              bind:this={draftMessagesEl}
            >
              {#each draftMessages as message (message.text)}
                <div class:msg-error={message.error} class:msg-warning={!message.error}>
                  {message.text}
                </div>
              {/each}
            </div>
          {/key}
        {/if}
        {#each shown as { row, at, icon } (row.path)}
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
            style:top="{topOf(at)}px"
            style:padding-left="{8 + row.depth * 12}px"
            onclick={() => onclick(row)}
            ondblclick={() => ondblclick(row)}
            oncontextmenu={(event) => oncontextmenu(event, row)}
          >
            <span class="twisty" class:open={row.expanded} aria-hidden="true">
              {row.expandable ? "›" : ""}
            </span>
            <FileIcon {icon} />
            <span class="name" class:colored={colorNames} style:color={nameColor(row, icon)}>
              {row.name}
            </span>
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
  .empty button {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: 2px 8px;
    text-align: start;
  }
  .empty kbd {
    font: inherit;
    font-size: 11px;
    opacity: 0.8;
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
  .row.hidden-file .name:not(.colored),
  .row.unreachable .name:not(.colored),
  .row.hidden-file > :global(.file-icon),
  .row.unreachable > :global(.file-icon) {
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
  .draft {
    position: absolute;
    left: 0;
    right: 0;
    height: 22px;
    display: flex;
    align-items: center;
    gap: 4px;
    padding-right: 8px;
  }
  .draft input {
    flex: 1;
    min-width: 0;
    height: 18px;
    padding: 0 4px;
    border: 1px solid var(--wb-focus, #0a84ff);
    border-radius: 2px;
    background: var(--wb-input-bg, transparent);
    color: inherit;
    font: inherit;
    outline: none;
  }
  .draft input.invalid {
    border-color: var(--wb-error, #d33);
  }
  .draft-messages {
    position: absolute;
    left: 0;
    right: 0;
    padding-right: 8px;
    font-size: 11px;
  }
  .draft-messages div {
    padding: 3px 0;
    line-height: 16px;
    white-space: normal;
    overflow-wrap: anywhere;
  }
  .msg-error {
    color: var(--wb-error, #d33);
  }
  .msg-warning {
    color: var(--wb-warning, #b8860b);
  }
  .row-error {
    overflow: hidden;
    text-overflow: ellipsis;
    font-size: 11px;
    color: var(--wb-error, #d33);
  }
</style>
