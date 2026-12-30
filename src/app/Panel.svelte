<script lang="ts">
  // The bottom panel: a column of icons at its left switches between Terminal and Output
  // (m1-terminal-panel CR-001, THINK r4 1) and Epoch (m1-epoch-converter), the header has the
  // terminals' tabs and the ×.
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
    /** The Epoch converter, mounted while its tab is shown. */
    epoch?: Snippet;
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
    epoch,
    onselect,
    onclose,
  }: Props = $props();

  const tabs: {
    id: PanelTab;
    label: "panel.terminal" | "panel.output" | "panel.epoch";
    icon: string;
  }[] = [
    {
      id: "terminal",
      label: "panel.terminal",
      icon: "M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM7 9l3 3-3 3M12.5 15H17",
    },
    {
      id: "output",
      label: "panel.output",
      icon: "M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM7 9h10M7 12h10M7 15h6",
    },
    {
      id: "epoch",
      label: "panel.epoch",
      icon: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7v5l3 2",
    },
  ];
  const current = $derived(tabs.find((x) => x.id === tab) ?? tabs[0]);

  /** Up and Down move the focus, Home and End too; Enter or Space selects (the button's click). */
  function onkeydown(event: KeyboardEvent): void {
    const buttons = [
      ...(event.currentTarget as HTMLElement).querySelectorAll<HTMLElement>('[role="tab"]'),
    ];
    const index = buttons.indexOf(event.target as HTMLElement);
    const last = buttons.length - 1;
    const moves: Record<string, number> = {
      ArrowUp: index === 0 ? last : index - 1,
      ArrowDown: index === last ? 0 : index + 1,
      Home: 0,
      End: last,
    };
    if (index === -1 || !(event.key in moves)) return;
    event.preventDefault();
    buttons[moves[event.key]!]?.focus();
  }
</script>

<section
  class="panel"
  aria-label={t("panel.label")}
  style:height="{height}px"
  class:hidden
  aria-hidden={hidden ? "true" : undefined}
>
  <!-- svelte-ignore a11y_interactive_supports_focus -->
  <div
    class="switch"
    role="tablist"
    aria-orientation="vertical"
    aria-label={t("panel.tabs")}
    {onkeydown}
  >
    {#each tabs as item (item.id)}
      <button
        type="button"
        role="tab"
        id="panel-tab-{item.id}"
        aria-selected={item.id === current.id}
        aria-controls="panel-view"
        aria-label={t(item.label)}
        title={t(item.label)}
        tabindex={item.id === current.id ? 0 : -1}
        onclick={() => onselect(item.id)}
      >
        <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
          <path
            d={item.icon}
            fill="none"
            stroke="currentColor"
            stroke-width="1.8"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
        </svg>
      </button>
    {/each}
  </div>
  <div class="body">
    <div class="strip">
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
      {#if current.id === "epoch"}{@render epoch?.()}{/if}
    </div>
  </div>
</section>

<style>
  .panel {
    flex: none;
    display: flex;
    background: var(--wb-panel-bg);
    color: var(--wb-panel-text);
  }
  .switch {
    flex: none;
    width: 36px;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 4px;
    padding: 6px 0;
    border-right: 1px solid var(--wb-border);
  }
  .switch button {
    flex: none;
    width: 28px;
    height: 28px;
    display: grid;
    place-items: center;
    padding: 0;
    border: 0;
    border-radius: 6px;
    background: none;
    color: var(--wb-segment-muted);
    cursor: pointer;
  }
  .switch button:hover {
    color: var(--wb-segment-text);
  }
  .switch button[aria-selected="true"] {
    background: var(--wb-segment-bg);
    color: var(--wb-segment-text);
  }
  .body {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
  }
  .strip {
    flex: none;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 8px;
  }
  .switch button:focus-visible,
  .close:focus-visible {
    outline: 2px solid var(--wb-accent);
    outline-offset: 1px;
  }
  .close {
    flex: none;
    margin-left: auto;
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
    min-height: 0;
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
