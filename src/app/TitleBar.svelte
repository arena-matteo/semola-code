<script lang="ts">
  // The title bar drawn by the app (m1-title-bar, THINK decisions 2 and 3): the system bar is off
  // on Linux and Windows, so the window keeps the colors of the selected theme from top to bottom
  // (and no icon). The bar drags the window and maximizes on double-click (Tauri's
  // data-tauri-drag-region); minimize, maximize/restore and close at the right. On macOS the
  // system keeps its own buttons over the left of the bar.
  import { t } from "../lib/i18n";

  interface Props {
    title: string;
    mac: boolean;
    maximized: boolean;
    focused: boolean;
    onminimize: () => void;
    ontogglemaximize: () => void;
    onclose: () => void;
  }
  let { title, mac, maximized, focused, onminimize, ontogglemaximize, onclose }: Props = $props();
</script>

<header
  class="titlebar"
  class:mac
  class:blurred={!focused}
  data-tauri-drag-region
  data-testid="titlebar"
>
  <span class="title" data-tauri-drag-region>{title}</span>
  {#if !mac}
    <div class="controls">
      <button
        type="button"
        class="control"
        title={t("window.minimize")}
        aria-label={t("window.minimize")}
        onclick={onminimize}
      >
        <svg viewBox="0 0 10 10" aria-hidden="true"><path d="M1 5.5h8" /></svg>
      </button>
      <button
        type="button"
        class="control"
        title={t(maximized ? "window.restore" : "window.maximize")}
        aria-label={t(maximized ? "window.restore" : "window.maximize")}
        data-state={maximized ? "maximized" : "normal"}
        onclick={ontogglemaximize}
      >
        <svg viewBox="0 0 10 10" aria-hidden="true">
          {#if maximized}
            <path d="M3 1.5h5.5V7M1.5 3h5.5v5.5H1.5z" />
          {:else}
            <path d="M1.5 1.5h7v7h-7z" />
          {/if}
        </svg>
      </button>
      <button
        type="button"
        class="control close"
        title={t("window.close")}
        aria-label={t("window.close")}
        onclick={onclose}
      >
        <svg viewBox="0 0 10 10" aria-hidden="true"><path d="M1.5 1.5l7 7M8.5 1.5l-7 7" /></svg>
      </button>
    </div>
  {/if}
</header>

<style>
  .titlebar {
    position: relative;
    flex: none;
    height: 32px;
    display: flex;
    align-items: center;
    justify-content: center;
    background: var(--wb-title-bg);
    color: var(--wb-title-text);
    border-bottom: 1px solid var(--wb-border);
    user-select: none;
    -webkit-user-select: none;
    cursor: default;
  }
  .titlebar.blurred {
    color: var(--wb-title-muted);
  }
  .titlebar.mac {
    /* The system's three buttons sit at the left. */
    padding-left: 78px;
  }
  .title {
    font-size: 12px;
    font-weight: 500;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    max-width: calc(100% - 300px);
  }
  .controls {
    position: absolute;
    top: 0;
    right: 0;
    height: 100%;
    display: flex;
  }
  .control {
    width: 46px;
    height: 100%;
    display: flex;
    align-items: center;
    justify-content: center;
    border: none;
    padding: 0;
    background: transparent;
    color: inherit;
  }
  .control svg {
    width: 10px;
    height: 10px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1;
  }
  .control:hover,
  .control:focus-visible {
    background: color-mix(in srgb, var(--wb-title-text) 12%, transparent);
    outline: none;
  }
  .control.close:hover,
  .control.close:focus-visible {
    background: #c42b1c;
    color: #ffffff;
  }
</style>
