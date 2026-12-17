<script lang="ts">
  // The editor's tab strip (m1-tabs-documents, THINK decision 4): one tab per document or
  // special tab, in the manager's order. ARIA tabs pattern with manual activation: Left/Right,
  // Home/End move the focus, Enter or Space activates, Delete closes. A click activates, a
  // middle click closes, a double click keeps a preview tab. The strip scrolls sideways.
  // A right click, Shift+F10 or the Menu key opens the tab's menu; dragging a tab with the
  // pointer (past 4 px) moves it, Esc cancels the drag (THINK decision 5: no HTML drag-and-drop).
  // The + after the last tab opens an untitled document (m1-untitled-files); it is beside the
  // tab list, not in it, and stays in view when the tabs scroll. A document's tab has the icon of
  // its file (m1-file-icons); the name keeps its color, which tells the tab's state.
  import { tick } from "svelte";
  import ContextMenu, { type MenuItem } from "../ui/ContextMenu.svelte";
  import FileIcon from "../ui/FileIcon.svelte";
  import { fileColorStyle, followTheme, TABS } from "../ui/file-colors";
  import { fileIcon } from "../ui/file-icons";
  import type { Tab, TabKey } from "./documents";
  import { t } from "../i18n";

  interface Props {
    tabs: Tab[];
    active: TabKey | null;
    onactivate: (key: TabKey) => void;
    onclose: (key: TabKey) => void;
    onpin: (id: number) => void;
    oncloseothers: (key: TabKey) => void;
    oncloseall: () => void;
    /** Moves a tab to an index of the strip. */
    onmove: (key: TabKey, index: number) => void;
    onnew: () => void;
    /** The shortcut of New Untitled File, for the + button's tooltip. */
    newKeys: string;
  }
  let {
    tabs,
    active,
    onactivate,
    onclose,
    onpin,
    oncloseothers,
    oncloseall,
    onmove,
    onnew,
    newKeys,
  }: Props = $props();

  let strip: HTMLDivElement;

  /** The `id` of a tab's button. */
  function tabId(key: TabKey): string {
    return `editor-tab-${key}`;
  }

  const nameOf = (tab: Tab) =>
    tab.kind === "document"
      ? tab.doc.name
      : t(tab.kind === "settings" ? "settingsView.tab" : "syntaxColors.tab");
  const closeLabel = (tab: Tab) =>
    tab.kind === "document"
      ? t("editor.closeTab", { name: tab.doc.name })
      : t(tab.kind === "settings" ? "settingsView.close" : "syntaxColors.close");

  // The colors of the icons, read again when the theme or the palette changes.
  let colors = $state("");
  $effect(() => {
    colors = fileColorStyle(TABS);
    return followTheme(() => (colors = fileColorStyle(TABS)));
  });

  function focusTab(index: number) {
    const tab = tabs[index];
    if (tab) document.getElementById(tabId(tab.key))?.focus();
  }

  // The tab menu.
  let menu = $state<{ key: TabKey; x: number; y: number } | null>(null);
  const menuTab = $derived(menu ? tabs.find((tab) => tab.key === menu!.key) : undefined);

  function openMenu(key: TabKey, x: number, y: number) {
    menu = { key, x, y };
  }

  /** Closes the menu; once the strip has updated, focuses its tab (or the active one if gone). */
  function closeMenu() {
    const key = menu?.key;
    menu = null;
    void tick().then(() => {
      const tab = key === undefined ? null : document.getElementById(tabId(key));
      (tab ?? (active === null ? null : document.getElementById(tabId(active))))?.focus();
    });
  }

  function menuItems(tab: Tab): MenuItem[] {
    const index = tabs.indexOf(tab);
    const items: MenuItem[] = [
      { id: "close", label: t("tabMenu.close"), run: () => onclose(tab.key) },
      {
        id: "closeOthers",
        label: t("tabMenu.closeOthers"),
        disabled: tabs.length < 2,
        run: () => oncloseothers(tab.key),
      },
      { id: "closeAll", label: t("tabMenu.closeAll"), run: () => oncloseall() },
      {
        id: "moveLeft",
        label: t("tabMenu.moveLeft"),
        disabled: index === 0,
        run: () => onmove(tab.key, index - 1),
      },
      {
        id: "moveRight",
        label: t("tabMenu.moveRight"),
        disabled: index === tabs.length - 1,
        run: () => onmove(tab.key, index + 1),
      },
    ];
    if (tab.kind === "document" && tab.doc.preview) {
      items.push({ id: "keep", label: t("tabMenu.keep"), run: () => onpin(tab.doc.id) });
    }
    return items;
  }

  function oncontextmenu(event: MouseEvent, key: TabKey) {
    event.preventDefault();
    // Shift+F10 / the Menu key give no pointer position: open under the tab.
    if (event.clientX === 0 && event.clientY === 0) menuAtTab(key);
    else openMenu(key, event.clientX, event.clientY);
  }

  function menuAtTab(key: TabKey) {
    const rect = document.getElementById(tabId(key))?.getBoundingClientRect();
    openMenu(key, rect?.left ?? 0, rect?.bottom ?? 0);
  }

  // Reorder by pointer drag.
  const DRAG_THRESHOLD = 4;
  let drag = $state<{ key: TabKey; startX: number; moving: boolean; index: number } | null>(null);
  /** A click right after a drag is not an activation. */
  let suppressClick = false;

  /** Where a tab dropped at `x` goes: the number of other tabs whose middle is left of x. */
  function dropIndex(key: TabKey, x: number): number {
    let index = 0;
    for (const tab of tabs) {
      if (tab.key === key) continue;
      const rect = strip.querySelector(`[data-tab="${tab.key}"]`)?.getBoundingClientRect();
      if (rect && rect.left + rect.width / 2 < x) index++;
    }
    return index;
  }

  function onpointerdown(event: PointerEvent, key: TabKey) {
    if (event.button !== 0) return;
    drag = {
      key,
      startX: event.clientX,
      moving: false,
      index: tabs.findIndex((t) => t.key === key),
    };
    (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
  }

  function onpointermove(event: PointerEvent) {
    if (!drag) return;
    if (!drag.moving && Math.abs(event.clientX - drag.startX) < DRAG_THRESHOLD) return;
    drag = { ...drag, moving: true, index: dropIndex(drag.key, event.clientX) };
  }

  function onpointerup() {
    const done = drag;
    drag = null;
    if (!done?.moving) return;
    suppressClick = true;
    setTimeout(() => (suppressClick = false), 0);
    if (done.index !== tabs.findIndex((t) => t.key === done.key)) onmove(done.key, done.index);
  }

  function onclick(key: TabKey) {
    if (!suppressClick) onactivate(key);
  }

  /** The tab the drop indicator is drawn before, or "end". */
  const dropBefore = $derived.by((): TabKey | "end" | null => {
    if (!drag?.moving) return null;
    const others = tabs.filter((tab) => tab.key !== drag!.key);
    return others[drag.index]?.key ?? "end";
  });

  function onkeydown(event: KeyboardEvent) {
    if (drag && event.key === "Escape") {
      drag = null;
      event.preventDefault();
      return;
    }
    const target = event.target as HTMLElement;
    const index = tabs.findIndex((tab) => tabId(tab.key) === target.id);
    if (index === -1) return;
    if (event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey)) {
      event.preventDefault();
      menuAtTab(tabs[index]!.key);
      return;
    }
    const last = tabs.length - 1;
    const moves: Record<string, number> = {
      ArrowLeft: index === 0 ? last : index - 1,
      ArrowRight: index === last ? 0 : index + 1,
      Home: 0,
      End: last,
    };
    if (event.key in moves) focusTab(moves[event.key]!);
    else if (event.key === "Delete") onclose(tabs[index]!.key);
    else return;
    event.preventDefault();
  }

  function onauxclick(event: MouseEvent, key: TabKey) {
    if (event.button !== 1) return;
    event.preventDefault();
    onclose(key);
  }

  // Keep the active tab in view.
  $effect(() => {
    const key = active;
    if (key === null) return;
    void tick().then(() =>
      strip?.querySelector(`#${CSS.escape(tabId(key))}`)?.scrollIntoView?.({
        block: "nearest",
        inline: "nearest",
      }),
    );
  });
</script>

<div class="strip">
  <!-- svelte-ignore a11y_interactive_supports_focus -->
  <div
    class="tabs"
    role="tablist"
    aria-label={t("editor.tabs")}
    style={colors}
    bind:this={strip}
    {onkeydown}
  >
    {#each tabs as tab (tab.key)}
      {@const selected = tab.key === active}
      {@const dirty = tab.kind === "document" && tab.doc.dirty}
      {@const deleted = tab.kind === "document" && tab.doc.disk === "deleted"}
      <div
        class="tab"
        class:selected
        class:dirty
        class:deleted
        class:preview={tab.kind === "document" && tab.doc.preview}
        class:dragging={drag?.moving && drag.key === tab.key}
        class:drop-before={dropBefore === tab.key}
        class:drop-end={dropBefore === "end" && tab === tabs[tabs.length - 1]}
        data-tab={tab.key}
      >
        <button
          type="button"
          role="tab"
          id={tabId(tab.key)}
          aria-selected={selected}
          aria-controls={tab.kind === "document" ? "editor-panel-doc" : `editor-panel-${tab.key}`}
          tabindex={selected ? 0 : -1}
          title={tab.kind === "document"
            ? deleted
              ? `${tab.doc.path} (${t("editor.deleted")})`
              : tab.doc.path || tab.doc.name
            : undefined}
          data-dirty={dirty}
          onclick={() => onclick(tab.key)}
          oncontextmenu={(event) => oncontextmenu(event, tab.key)}
          onpointerdown={(event) => onpointerdown(event, tab.key)}
          {onpointermove}
          {onpointerup}
          onpointercancel={() => (drag = null)}
          ondblclick={() => tab.kind === "document" && onpin(tab.doc.id)}
          onauxclick={(event) => onauxclick(event, tab.key)}
          onmousedown={(event) => event.button === 1 && event.preventDefault()}
        >
          {#if tab.kind === "document"}<FileIcon
              icon={fileIcon(tab.doc.path || tab.doc.name, tab.doc.language)}
            />{/if}<span class="name">{nameOf(tab)}</span>{#if deleted}<span
              class="visually-hidden"
            >
              ({t("editor.deleted")})
            </span>{/if}{#if dirty}<span class="visually-hidden">
              ({t("editor.dirty")})
            </span>{/if}
        </button>
        <button
          type="button"
          class="close"
          tabindex="-1"
          aria-label={closeLabel(tab)}
          title={closeLabel(tab)}
          onclick={() => onclose(tab.key)}
        >
          <span class="dot" aria-hidden="true">●</span><span class="x" aria-hidden="true">×</span>
        </button>
      </div>
    {/each}
  </div>
  <button
    type="button"
    class="new"
    aria-label={t("editor.newUntitled", { keys: newKeys })}
    title={t("editor.newUntitled", { keys: newKeys })}
    onclick={onnew}
  >
    <span aria-hidden="true">+</span>
  </button>
</div>
{#if menu && menuTab}
  <ContextMenu
    label={t("tabMenu.label", { name: nameOf(menuTab) })}
    items={menuItems(menuTab)}
    x={menu.x}
    y={menu.y}
    onclose={closeMenu}
  />
{/if}

<style>
  .strip {
    flex: none;
    display: flex;
    align-items: center;
    background: var(--wb-tabs-bg);
    border-bottom: 1px solid var(--wb-border);
  }
  .tabs {
    flex: 0 1 auto;
    min-width: 0;
    display: flex;
    gap: 4px;
    padding: 5px 4px 5px 8px;
    overflow-x: auto;
    scrollbar-width: thin;
  }
  .new {
    flex: none;
    width: 26px;
    height: 26px;
    margin-right: 8px;
    padding: 0;
    border: none;
    border-radius: 6px;
    background: none;
    color: var(--wb-tab-text);
    font: inherit;
    font-size: 18px;
    line-height: 1;
    cursor: pointer;
  }
  .new:hover {
    background: var(--wb-active-line-bg);
  }
  .new:focus-visible {
    outline: 2px solid var(--wb-accent);
    outline-offset: 1px;
  }
  .tab {
    flex: none;
    display: flex;
    align-items: center;
    border: 1px solid transparent;
    border-radius: 6px;
    color: var(--wb-tab-text);
  }
  .tab.selected {
    border-color: var(--wb-border);
    border-top: 2px solid var(--wb-accent);
    background: var(--wb-tab-active-bg);
    box-shadow: 0 1px 1px rgb(0 0 0 / 0.06);
  }
  .tab button {
    border: none;
    background: none;
    color: inherit;
    font: inherit;
    cursor: pointer;
  }
  [role="tab"] {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 4px 4px 4px 10px;
    white-space: nowrap;
  }
  .tab.dragging {
    opacity: 0.5;
  }
  .tab.drop-before {
    box-shadow: inset 2px 0 0 var(--wb-accent);
  }
  .tab.drop-end {
    box-shadow: inset -2px 0 0 var(--wb-accent);
  }
  .preview .name {
    font-style: italic;
  }
  /* The file is gone from disk (m1-file-watching); the tab and its text stay. */
  .deleted .name {
    text-decoration: line-through;
  }
  .close {
    width: 22px;
    margin-right: 4px;
    padding: 0;
    border-radius: 4px;
    line-height: 20px;
  }
  .close:hover {
    background: var(--wb-active-line-bg);
  }
  /* × on the active tab and on hover; a dirty tab shows ● until hovered, as in VS Code. */
  .close .x,
  .close .dot {
    display: none;
  }
  .tab.selected .close .x,
  .tab:hover .close .x,
  .tab:focus-within .close .x {
    display: inline;
  }
  .tab.dirty .close .x {
    display: none;
  }
  .tab.dirty .close .dot {
    display: inline;
    color: var(--wb-accent);
    font-size: 10px;
  }
  .tab.dirty:hover .close .dot,
  .tab.dirty .close:focus-visible .dot {
    display: none;
  }
  .tab.dirty:hover .close .x,
  .tab.dirty .close:focus-visible .x {
    display: inline;
  }
  .tab button:focus-visible {
    outline: 2px solid var(--wb-accent);
    outline-offset: 1px;
  }
  .visually-hidden {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
    white-space: nowrap;
  }
</style>
