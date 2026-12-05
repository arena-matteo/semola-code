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
  }
  .tabs {
    flex: none;
    display: flex;
    background: var(--wb-tabs-bg);
    border-bottom: 1px solid var(--wb-border);
  }
  .tabs button {
    padding: 6px 14px;
    border: 0;
    border-right: 1px solid var(--wb-border);
    background: var(--wb-editor-bg);
    font: inherit;
    font-size: 0.85rem;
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
    font-weight: 600;
  }
  .data-dir {
    font-size: 0.9rem;
    color: var(--wb-muted);
  }
  .warnings {
    margin: 0.5rem auto 0;
    padding: 0.5rem 1rem;
    list-style: none;
    border-left: 3px solid #c77700;
    background: #fff4e0;
    color: #5c3700;
    text-align: left;
  }
</style>
