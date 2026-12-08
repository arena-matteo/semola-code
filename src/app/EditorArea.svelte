<script lang="ts" module>
  export type EditorTab = "document" | "settings";
</script>

<script lang="ts">
  import type { ViewUpdate } from "@codemirror/view";
  import type { Snippet } from "svelte";
  import { errorMessage, noticeMessage, type DocumentsState } from "../lib/editor/documents";
  import type { Cursor } from "../lib/editor/editor";
  import { t } from "../lib/i18n";
  import type { AppInfo } from "../lib/ipc/types";
  import CodeEditor, { type EditorApi } from "./CodeEditor.svelte";

  interface Props {
    info: AppInfo | null;
    error: string | null;
    docs: DocumentsState;
    openKeys: string;
    onopen: () => void;
    ondismiss: () => void;
    onchange: (update: ViewUpdate) => void;
    oncursor: (cursor: Cursor) => void;
    onready: (api: EditorApi | null) => void;
    /** The Settings tab (m1-settings-ui): shown while open, next to the document tab. */
    settingsOpen?: boolean;
    active?: EditorTab;
    onactivate?: (tab: EditorTab) => void;
    onclosesettings?: () => void;
    settingsPanel?: Snippet;
  }
  let {
    info,
    error,
    docs,
    openKeys,
    onopen,
    ondismiss,
    onchange,
    oncursor,
    onready,
    settingsOpen = false,
    active = "document",
    onactivate = () => undefined,
    onclosesettings = () => undefined,
    settingsPanel,
  }: Props = $props();

  const doc = $derived(docs.current);
  const showDocument = $derived(!settingsOpen || active === "document");

  /** Left/Right arrows move between the tabs (ARIA tabs pattern). */
  function ontabkey(event: KeyboardEvent) {
    if (!settingsOpen || (event.key !== "ArrowLeft" && event.key !== "ArrowRight")) return;
    event.preventDefault();
    const next: EditorTab = active === "document" ? "settings" : "document";
    onactivate(next);
    const id =
      next === "settings" ? "editor-tab-settings" : doc ? "editor-tab-doc" : "editor-tab-welcome";
    document.getElementById(id)?.focus();
  }
</script>

<main class="editor-area" aria-label={t("editor.label")}>
  <div class="tabs" role="tablist" aria-label={t("editor.tabs")} tabindex="-1" onkeydown={ontabkey}>
    {#if doc}
      <button
        type="button"
        role="tab"
        aria-selected={showDocument}
        tabindex={showDocument ? 0 : -1}
        onclick={() => onactivate("document")}
        id="editor-tab-doc"
        aria-controls="editor-doc"
        title={doc.path}
        data-dirty={doc.dirty}
      >
        {doc.name}{#if doc.dirty}<span class="dirty" aria-label={t("editor.dirty")}>●</span>{/if}
      </button>
    {:else}
      <button
        type="button"
        role="tab"
        aria-selected={showDocument}
        tabindex={showDocument ? 0 : -1}
        onclick={() => onactivate("document")}
        id="editor-tab-welcome"
        aria-controls="editor-welcome"
      >
        {t("editor.welcome")}
      </button>
    {/if}
    {#if settingsOpen}
      <span class="tab-group">
        <button
          type="button"
          role="tab"
          aria-selected={!showDocument}
          tabindex={showDocument ? -1 : 0}
          onclick={() => onactivate("settings")}
          id="editor-tab-settings"
          aria-controls="editor-settings"
        >
          {t("settingsView.tab")}
        </button>
        <button
          type="button"
          class="close"
          aria-label={t("settingsView.close")}
          title={t("settingsView.close")}
          onclick={onclosesettings}
        >
          ×
        </button>
      </span>
    {/if}
  </div>
  {#if docs.error || docs.notice}
    <div class="banner" role={docs.error ? "alert" : "status"}>
      <span>
        {docs.error ? errorMessage(docs.error) : docs.notice ? noticeMessage(docs.notice) : ""}
      </span>
      <button type="button" class="dismiss" onclick={ondismiss}>{t("editor.dismiss")}</button>
    </div>
  {/if}
  {#if settingsOpen}
    <div
      class="document"
      role="tabpanel"
      id="editor-settings"
      aria-labelledby="editor-tab-settings"
      hidden={showDocument}
    >
      {@render settingsPanel?.()}
    </div>
  {/if}
  {#if doc}
    <div
      class="document"
      role="tabpanel"
      id="editor-doc"
      aria-labelledby="editor-tab-doc"
      hidden={!showDocument}
    >
      <CodeEditor
        {doc}
        label={t("editor.content", { name: doc.name })}
        {onchange}
        {oncursor}
        {onready}
      />
    </div>
  {:else}
    <div
      class="content"
      role="tabpanel"
      id="editor-welcome"
      aria-labelledby="editor-tab-welcome"
      hidden={!showDocument}
    >
      <h1>{t("app.title")}</h1>
      <p>{t("editor.welcome.body", { keys: openKeys })}</p>
      <p>
        <button type="button" class="open" onclick={onopen}>
          {t("editor.open", { keys: openKeys })}
        </button>
      </p>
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
  {/if}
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
  .tabs button[aria-selected="false"] {
    background: none;
    box-shadow: none;
  }
  .tab-group {
    display: flex;
    gap: 2px;
  }
  .tabs button.close {
    padding: 0 8px;
    background: none;
    box-shadow: none;
    border-color: transparent;
    cursor: pointer;
  }
  .tabs button:focus-visible {
    outline: 2px solid var(--wb-accent);
    outline-offset: 1px;
  }
  [hidden] {
    display: none !important;
  }
  .dirty {
    margin-left: 6px;
    color: var(--wb-accent);
    font-size: 10px;
  }
  .document {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }
  .banner {
    flex: none;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 6px 12px;
    border-bottom: 1px solid var(--wb-warning-border);
    background: var(--wb-warning-bg);
    color: var(--wb-warning-text);
  }
  .banner button,
  .open {
    padding: 3px 12px;
    border: 1px solid var(--wb-border);
    border-radius: 6px;
    background: var(--wb-tab-active-bg);
    color: var(--wb-tab-text);
    font: inherit;
    cursor: pointer;
  }
  .open:focus-visible,
  .banner button:focus-visible {
    outline: 2px solid var(--wb-accent);
    outline-offset: 1px;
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
