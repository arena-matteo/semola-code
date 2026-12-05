<script lang="ts">
  import { t } from "../lib/i18n";
  import type { PanelTab } from "./layout/model";

  interface Props {
    tab: PanelTab;
    height: number;
    toggleTitle: string;
    onselect: (tab: PanelTab) => void;
    onclose: () => void;
  }
  let { tab, height, toggleTitle, onselect, onclose }: Props = $props();

  const tabs: {
    id: PanelTab;
    label: "panel.terminal" | "panel.output";
    empty: "panel.terminal.empty" | "panel.output.empty";
  }[] = [
    { id: "terminal", label: "panel.terminal", empty: "panel.terminal.empty" },
    { id: "output", label: "panel.output", empty: "panel.output.empty" },
  ];
  const current = $derived(tabs.find((x) => x.id === tab) ?? tabs[0]);
</script>

<section class="panel" aria-label={t("panel.label")} style:height="{height}px">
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
  <div class="view" role="tabpanel" id="panel-view" aria-labelledby="panel-tab-{current.id}">
    <p>{t(current.empty)}</p>
  </div>
</section>

<style>
  .panel {
    flex: none;
    display: flex;
    flex-direction: column;
    background: var(--wb-panel-bg);
  }
  .strip {
    flex: none;
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 0 8px;
  }
  .tabs button,
  .close {
    border: 0;
    background: none;
    font: inherit;
    font-size: 0.75rem;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    padding: 6px 8px;
    color: var(--wb-muted);
    border-bottom: 1px solid transparent;
    cursor: pointer;
  }
  .tabs button[aria-selected="true"] {
    color: inherit;
    border-bottom-color: var(--wb-accent);
  }
  .close {
    font-size: 1rem;
  }
  .view {
    flex: 1;
    overflow: auto;
    padding: 4px 16px;
    font-size: 0.85rem;
    color: var(--wb-muted);
  }
  .view p {
    margin: 0;
  }
</style>
