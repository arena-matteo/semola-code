<script lang="ts">
  // The editor's tab strip (m1-tabs-documents, THINK decision 4): one tab per document or
  // special tab, in the manager's order. ARIA tabs pattern with manual activation: Left/Right,
  // Home/End move the focus, Enter or Space activates, Delete closes. A click activates, a
  // middle click closes, a double click keeps a preview tab. The strip scrolls sideways.
  import { tick } from "svelte";
  import type { Tab, TabKey } from "../lib/editor/documents";
  import { t } from "../lib/i18n";

  interface Props {
    tabs: Tab[];
    active: TabKey | null;
    onactivate: (key: TabKey) => void;
    onclose: (key: TabKey) => void;
    onpin: (id: number) => void;
  }
  let { tabs, active, onactivate, onclose, onpin }: Props = $props();

  let strip: HTMLDivElement;

  /** The `id` of a tab's button. */
  function tabId(key: TabKey): string {
    return `editor-tab-${key}`;
  }

  const nameOf = (tab: Tab) => (tab.kind === "document" ? tab.doc.name : t("settingsView.tab"));
  const closeLabel = (tab: Tab) =>
    tab.kind === "document"
      ? t("editor.closeTab", { name: tab.doc.name })
      : t("settingsView.close");

  function focusTab(index: number) {
    const tab = tabs[index];
    if (tab) document.getElementById(tabId(tab.key))?.focus();
  }

  function onkeydown(event: KeyboardEvent) {
    const target = event.target as HTMLElement;
    const index = tabs.findIndex((tab) => tabId(tab.key) === target.id);
    if (index === -1) return;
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

<!-- svelte-ignore a11y_interactive_supports_focus -->
<div class="tabs" role="tablist" aria-label={t("editor.tabs")} bind:this={strip} {onkeydown}>
  {#each tabs as tab (tab.key)}
    {@const selected = tab.key === active}
    {@const dirty = tab.kind === "document" && tab.doc.dirty}
    <div
      class="tab"
      class:selected
      class:dirty
      class:preview={tab.kind === "document" && tab.doc.preview}
      data-tab={tab.key}
    >
      <button
        type="button"
        role="tab"
        id={tabId(tab.key)}
        aria-selected={selected}
        aria-controls={tab.kind === "document" ? "editor-panel-doc" : `editor-panel-${tab.key}`}
        tabindex={selected ? 0 : -1}
        title={tab.kind === "document" ? tab.doc.path : undefined}
        data-dirty={dirty}
        onclick={() => onactivate(tab.key)}
        ondblclick={() => tab.kind === "document" && onpin(tab.doc.id)}
        onauxclick={(event) => onauxclick(event, tab.key)}
        onmousedown={(event) => event.button === 1 && event.preventDefault()}
      >
        <span class="name">{nameOf(tab)}</span>{#if dirty}<span class="visually-hidden">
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

<style>
  .tabs {
    flex: none;
    display: flex;
    gap: 4px;
    padding: 5px 8px;
    overflow-x: auto;
    scrollbar-width: thin;
    background: var(--wb-tabs-bg);
    border-bottom: 1px solid var(--wb-border);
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
    padding: 4px 4px 4px 14px;
    white-space: nowrap;
  }
  .preview .name {
    font-style: italic;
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
