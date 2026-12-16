<script lang="ts">
  // The terminals' tabs in the panel's header (m1-terminal-panel CR-001, THINK r3 2-4), like the
  // editor's file tabs: click selects, × or middle click closes, + opens another. ARIA tabs with
  // manual activation: Left/Right, Home/End move the focus, Enter or Space selects, Delete
  // closes; a right click, Shift+F10 or the Menu key opens the menu.
  import { tick } from "svelte";
  import { t } from "../i18n";
  import ContextMenu, { type MenuItem } from "../ui/ContextMenu.svelte";
  import type { TerminalEntry, TerminalsState } from "./terminals";

  interface Props {
    terminals: TerminalsState;
    /** The shortcut of New Terminal, for the + button's tooltip. */
    newKeys: string;
    onselect: (key: number) => void;
    onclose: (key: number) => void;
    onnew: () => void;
  }
  let { terminals, newKeys, onselect, onclose, onnew }: Props = $props();

  let strip: HTMLDivElement;
  const list = $derived(terminals.list);
  const nameOf = (entry: TerminalEntry) => t("terminal.tab", { n: String(entry.number) });
  const tabId = (key: number) => `terminal-tab-${key}`;
  const newTitle = $derived(t("terminal.new", { keys: newKeys }));

  function focusTab(key: number | undefined): void {
    if (key !== undefined) document.getElementById(tabId(key))?.focus();
  }

  let menu = $state<{ key: number; x: number; y: number } | null>(null);
  const menuEntry = $derived(menu ? list.find((entry) => entry.key === menu!.key) : undefined);

  function menuItems(entry: TerminalEntry): MenuItem[] {
    return [{ id: "close", label: t("terminal.menu.close"), run: () => onclose(entry.key) }];
  }

  function openMenu(key: number, x: number, y: number): void {
    menu = { key, x, y };
  }

  function menuAtTab(key: number): void {
    const rect = document.getElementById(tabId(key))?.getBoundingClientRect();
    openMenu(key, rect?.left ?? 0, rect?.bottom ?? 0);
  }

  function closeMenu(): void {
    const key = menu?.key;
    menu = null;
    void tick().then(() => focusTab(key));
  }

  function oncontextmenu(event: MouseEvent, key: number): void {
    event.preventDefault();
    // Shift+F10 and the Menu key give no pointer position: open under the tab.
    if (event.clientX === 0 && event.clientY === 0) menuAtTab(key);
    else openMenu(key, event.clientX, event.clientY);
  }

  function onauxclick(event: MouseEvent, key: number): void {
    if (event.button !== 1) return;
    event.preventDefault();
    onclose(key);
  }

  function onkeydown(event: KeyboardEvent): void {
    const index = list.findIndex((entry) => tabId(entry.key) === (event.target as HTMLElement).id);
    const entry = list[index];
    if (!entry) return;
    const last = list.length - 1;
    const moves: Record<string, number> = {
      ArrowLeft: index === 0 ? last : index - 1,
      ArrowRight: index === last ? 0 : index + 1,
      Home: 0,
      End: last,
    };
    if (event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey)) {
      menuAtTab(entry.key);
    } else if (event.key in moves) focusTab(list[moves[event.key]!]?.key);
    else if (event.key === "Delete") onclose(entry.key);
    else return;
    event.preventDefault();
  }

  /** A mouse wheel scrolls the tabs sideways: the header has no room for a scroll bar. */
  function onwheel(event: WheelEvent): void {
    if (event.deltaX !== 0 || strip.scrollWidth <= strip.clientWidth) return;
    event.preventDefault();
    strip.scrollLeft += event.deltaY;
  }

  // Keep the active tab in view.
  $effect(() => {
    const key = terminals.active;
    if (key === null) return;
    void tick().then(() =>
      strip
        ?.querySelector(`#${tabId(key)}`)
        ?.scrollIntoView?.({ block: "nearest", inline: "nearest" }),
    );
  });
</script>

<div class="terminal-tabs">
  <!-- svelte-ignore a11y_interactive_supports_focus -->
  <div
    class="tabs"
    role="tablist"
    aria-label={t("terminal.tabs")}
    bind:this={strip}
    {onkeydown}
    {onwheel}
  >
    {#each list as entry (entry.key)}
      {@const selected = entry.key === terminals.active}
      {@const name = nameOf(entry)}
      <div class="tab" class:selected class:ended={entry.ended} data-terminal={entry.key}>
        <button
          type="button"
          role="tab"
          id={tabId(entry.key)}
          aria-selected={selected}
          aria-controls={`terminal-panel-${entry.key}`}
          tabindex={selected ? 0 : -1}
          title={`${name} — ${entry.cwd ?? t("terminal.home")}`}
          onclick={() => onselect(entry.key)}
          oncontextmenu={(event) => oncontextmenu(event, entry.key)}
          onauxclick={(event) => onauxclick(event, entry.key)}
          onmousedown={(event) => event.button === 1 && event.preventDefault()}
        >
          <span class="name">{name}</span>{#if entry.ended}<span class="visually-hidden">
              ({t("terminal.ended")})
            </span>{/if}
        </button>
        <button
          type="button"
          class="close"
          tabindex="-1"
          aria-label={t("terminal.close", { name })}
          title={t("terminal.close", { name })}
          onclick={() => onclose(entry.key)}
        >
          <span class="x" aria-hidden="true">×</span>
        </button>
      </div>
    {/each}
  </div>
  <button type="button" class="new" aria-label={newTitle} title={newTitle} onclick={onnew}>
    <span aria-hidden="true">+</span>
  </button>
</div>
{#if menu && menuEntry}
  <ContextMenu
    label={t("terminal.menu.label", { name: nameOf(menuEntry) })}
    items={menuItems(menuEntry)}
    x={menu.x}
    y={menu.y}
    onclose={closeMenu}
  />
{/if}

<style>
  .terminal-tabs {
    flex: 1 1 0;
    min-width: 0;
    display: flex;
    align-items: center;
  }
  .tabs {
    flex: 0 1 auto;
    min-width: 0;
    display: flex;
    gap: 4px;
    overflow-x: auto;
    scrollbar-width: none;
  }
  .tab {
    flex: none;
    display: flex;
    align-items: center;
    border: 1px solid transparent;
    border-radius: 6px;
    color: var(--wb-panel-muted);
    font-size: 12px;
  }
  .tab.selected {
    border-color: var(--wb-border);
    background: var(--wb-tab-active-bg);
    color: var(--wb-tab-text);
  }
  .tab button,
  .new {
    border: none;
    background: none;
    color: inherit;
    font: inherit;
    cursor: pointer;
  }
  [role="tab"] {
    padding: 2px 4px 2px 10px;
    white-space: nowrap;
  }
  .ended .name {
    opacity: 0.6;
  }
  .close {
    width: 18px;
    height: 18px;
    margin-right: 3px;
    padding: 0;
    border-radius: 4px;
    line-height: 16px;
  }
  .close .x {
    visibility: hidden;
  }
  .tab.selected .close .x,
  .tab:hover .close .x,
  .tab:focus-within .close .x {
    visibility: visible;
  }
  .new {
    flex: none;
    width: 22px;
    height: 22px;
    margin: 0 8px 0 4px;
    padding: 0;
    border-radius: 5px;
    color: var(--wb-panel-text);
    font-size: 16px;
    line-height: 1;
  }
  .close:hover,
  .new:hover {
    background: var(--wb-segment-bg);
  }
  .tab button:focus-visible,
  .new:focus-visible {
    outline: 2px solid var(--wb-accent);
    outline-offset: -1px;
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
