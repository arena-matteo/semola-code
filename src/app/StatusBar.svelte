<script lang="ts">
  import { t } from "../lib/i18n";
  import type { AppInfo } from "../lib/ipc/types";

  interface Props {
    info: AppInfo | null;
    sidebarVisible: boolean;
    panelVisible: boolean;
    sidebarTitle: string;
    panelTitle: string;
    ontogglesidebar: () => void;
    ontogglepanel: () => void;
  }
  let {
    info,
    sidebarVisible,
    panelVisible,
    sidebarTitle,
    panelTitle,
    ontogglesidebar,
    ontogglepanel,
  }: Props = $props();

  const portability = $derived(
    info === null
      ? null
      : {
          label: t(info.dataDirIsPortable ? "status.portable" : "status.notPortable"),
          title: [t("status.dataDir", { path: info.dataDir }), ...info.dataDirWarnings].join("\n"),
          warn: info.dataDirWarnings.length > 0,
        },
  );
</script>

<footer class="status-bar" aria-label={t("status.label")}>
  <div class="left">
    {#if portability}
      <span
        class="item"
        class:warn={portability.warn}
        title={portability.title}
        data-item="portability"
      >
        {#if portability.warn}<span aria-hidden="true">⚠ </span>{/if}{portability.label}
      </span>
    {/if}
  </div>
  <div class="right">
    <button
      type="button"
      class="item"
      aria-pressed={sidebarVisible}
      title={sidebarTitle}
      aria-label={sidebarTitle}
      data-toggle="sidebar"
      onclick={ontogglesidebar}
    >
      <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
        <rect x="1.5" y="2.5" width="13" height="11" fill="none" stroke="currentColor" /><rect
          x="1.5"
          y="2.5"
          width="4"
          height="11"
          fill={sidebarVisible ? "currentColor" : "none"}
          stroke="currentColor"
        />
      </svg>
    </button>
    <button
      type="button"
      class="item"
      aria-pressed={panelVisible}
      title={panelTitle}
      aria-label={panelTitle}
      data-toggle="panel"
      onclick={ontogglepanel}
    >
      <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
        <rect x="1.5" y="2.5" width="13" height="11" fill="none" stroke="currentColor" /><rect
          x="1.5"
          y="9.5"
          width="13"
          height="4"
          fill={panelVisible ? "currentColor" : "none"}
          stroke="currentColor"
        />
      </svg>
    </button>
  </div>
</footer>

<style>
  .status-bar {
    flex: none;
    height: 22px;
    display: flex;
    justify-content: space-between;
    align-items: stretch;
    padding: 0 6px;
    background: var(--wb-status-bg);
    color: var(--wb-status-fg);
    font-size: 0.75rem;
  }
  .left,
  .right {
    display: flex;
    align-items: stretch;
  }
  .item {
    display: flex;
    align-items: center;
    padding: 0 6px;
    border: 0;
    background: none;
    color: inherit;
    font: inherit;
  }
  button.item {
    cursor: pointer;
  }
  button.item:hover,
  button.item:focus-visible {
    background: rgb(255 255 255 / 0.15);
    outline: none;
  }
  .warn {
    background: #c77700;
  }
</style>
