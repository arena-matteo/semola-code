<script lang="ts">
  import type { Snippet } from "svelte";
  import { t } from "../lib/i18n";
  import type { PanelTab } from "./layout/model";

  interface Props {
    tab: PanelTab;
    height: number;
    toggleTitle: string;
    /** Hidden, but kept mounted so the terminal's shell keeps running (m1-terminal-panel). */
    hidden?: boolean;
    /** The terminal, once it was opened; kept mounted while the Output tab is shown. */
    terminal?: Snippet;
    /** The terminals' tabs, in the header while the Terminal tab is shown (CR-001). */
    terminalTabs?: Snippet;
    onselect: (tab: PanelTab) => void;
    onclose: () => void;
  }
  let {
    tab,
    height,
    toggleTitle,
    hidden = false,
    terminal,
    terminalTabs,
    onselect,
    onclose,
  }: Props = $props();

  const tabs: { id: PanelTab; label: "panel.terminal" | "panel.output" }[] = [
    { id: "terminal", label: "panel.terminal" },
    { id: "output", label: "panel.output" },
  ];
  const current = $derived(tabs.find((x) => x.id === tab) ?? tabs[0]);
</script>

<section
  class="panel"
  aria-label={t("panel.label")}
  style:height="{height}px"
  class:hidden
  aria-hidden={hidden ? "true" : undefined}
>
  <div class="strip">
    <div class="tabs" role="tablist" aria-label={t("panel.tabs")}>
      {#each tabs as item (item.id)}
        <button
          type="button"
          role="tab"
          id="panel-tab-{item.id}"
          aria-selected={item.id === tab}
          aria-controls="panel-view"
          onclick={() => onselect(item.id)}
        >
          {t(item.label)}
        </button>
      {/each}
    </div>
    {#if current.id === "terminal"}{@render terminalTabs?.()}{/if}
    <button
      type="button"
      class="close"
      title={toggleTitle}
      aria-label={toggleTitle}
      onclick={onclose}
    >
      ×
    </button>
  </div>
  <div
    class="view"
    class:terminal-view={current.id === "terminal"}
    role="tabpanel"
    id="panel-view"
    aria-labelledby="panel-tab-{current.id}"
  >
    {#if terminal}
      <div class="terminal" class:hidden={current.id !== "terminal"}>{@render terminal()}</div>
    {/if}
    {#if current.id === "output"}
      <p>{t("panel.output.empty")}</p>
    {/if}
  </div>
</section>

<style>
  .panel {
    flex: none;
    display: flex;
    flex-direction: column;
    background: var(--wb-panel-bg);
    color: var(--wb-panel-text);
  }
  .strip {
    flex: none;
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
    padding: 6px 8px;
  }
  .tabs {
    flex: none;
    display: flex;
    gap: 2px;
    padding: 2px;
    border-radius: 7px;
    background: var(--wb-segment-bg);
  }
  .tabs button {
    padding: 2px 12px;
    border: 0;
    border-radius: 5px;
    background: none;
    color: var(--wb-segment-muted);
    font: inherit;
    font-size: 12px;
    cursor: pointer;
  }
  .tabs button[aria-selected="true"] {
    background: var(--wb-segment-active-bg);
    color: var(--wb-segment-text);
    box-shadow: 0 1px 2px rgb(0 0 0 / 0.12);
  }
  .tabs button:focus-visible,
  .close:focus-visible {
    outline: 2px solid var(--wb-accent);
    outline-offset: 1px;
  }
  .close {
    flex: none;
    width: 22px;
    height: 22px;
    border: 0;
    border-radius: 5px;
    background: none;
    color: var(--wb-panel-muted);
    font-size: 16px;
    line-height: 1;
    cursor: pointer;
  }
  .close:hover {
    background: var(--wb-segment-bg);
  }
  .view {
    flex: 1;
    overflow: auto;
    padding: 4px 12px;
    color: var(--wb-panel-muted);
  }
  .view p {
    margin: 0;
  }
  .view.terminal-view {
    display: flex;
    padding: 0;
    overflow: hidden;
  }
  .terminal {
    flex: 1;
    min-height: 0;
    /* Narrower than its text at once when the panel shrinks (CR-001). */
    min-width: 0;
    display: flex;
  }
  .hidden {
    display: none;
  }
</style>
