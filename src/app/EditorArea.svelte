<script lang="ts">
  import { t } from "../lib/i18n";
  import type { AppInfo } from "../lib/ipc/types";

  interface Props {
    info: AppInfo | null;
    error: string | null;
  }
  let { info, error }: Props = $props();
</script>

<main class="editor-area" aria-label={t("editor.label")}>
  <div class="tabs" role="tablist" aria-label={t("editor.tabs")}>
    <button
      type="button"
      role="tab"
      aria-selected="true"
      id="editor-tab-welcome"
      aria-controls="editor-welcome"
    >
      {t("editor.welcome")}
    </button>
  </div>
  <div class="content" role="tabpanel" id="editor-welcome" aria-labelledby="editor-tab-welcome">
    <h1>{t("app.title")}</h1>
    <p>{t("editor.welcome.body")}</p>
    <!-- Data-directory notice; the status bar shows the short form. -->
    {#if info}
      <p class="data-dir">{t("status.dataDir", { path: info.dataDir })}</p>
      {#if info.dataDirWarnings.length > 0}
        <ul class="warnings" role="status">
          {#each info.dataDirWarnings as warning (warning)}
            <li>{warning}</li>
          {/each}
        </ul>
      {/if}
    {:else if error}
      <p class="warnings" role="alert">{t("status.appInfoError", { error })}</p>
    {/if}
  </div>
</main>

<style>
  .editor-area {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    background: var(--wb-editor-bg);
    color: var(--wb-editor-text);
  }
  .tabs {
    flex: none;
    display: flex;
    gap: 4px;
    padding: 5px 8px;
    background: var(--wb-tabs-bg);
    border-bottom: 1px solid var(--wb-border);
  }
  .tabs button {
    padding: 4px 14px;
    border: 1px solid var(--wb-border);
    border-radius: 6px;
    background: var(--wb-tab-active-bg);
    color: var(--wb-tab-text);
    font: inherit;
    box-shadow: 0 1px 1px rgb(0 0 0 / 0.06);
  }
  .tabs button[aria-selected="true"] {
    border-top: 2px solid var(--wb-accent);
  }
  .content {
    flex: 1;
    overflow: auto;
    display: grid;
    place-content: center;
    text-align: center;
  }
  h1 {
    margin: 0 0 0.5rem;
    font-size: 26px;
    font-weight: 600;
  }
  .data-dir {
    color: var(--wb-editor-muted);
  }
  .warnings {
    margin: 0.5rem auto 0;
    padding: 0.5rem 1rem;
    list-style: none;
    border-left: 3px solid var(--wb-warning-border);
    border-radius: 6px;
    background: var(--wb-warning-bg);
    color: var(--wb-warning-text);
    text-align: left;
  }
</style>
