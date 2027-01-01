<script lang="ts">
  // The editor area (m1-tabs-documents): the tab strip, the error/notice banner, the code editor
  // for the documents (kept mounted while any is open, so their states survive) and the
  // special tabs' panels; Welcome when no tab is open.
  import type { ViewUpdate } from "@codemirror/view";
  import type { Snippet } from "svelte";
  import {
    errorMessage,
    noticeMessage,
    type DocumentsState,
    type OpenDocument,
    type TabKey,
  } from "./documents";
  import type { Cursor } from "./editor";
  import { t } from "../i18n";
  import { formatSize } from "./large";
  import type { AppInfo } from "../ipc/types";
  import CodeEditor, { type EditorApi } from "./CodeEditor.svelte";
  import TabStrip from "./TabStrip.svelte";
  import type { SaveFormatBar } from "./save-format";

  interface Props {
    info: AppInfo | null;
    error: string | null;
    docs: DocumentsState;
    /** What Welcome offers, each with its key (m1-remember-session). */
    start: readonly { id: string; label: string; keys: string; run: () => void }[];
    /** The shortcut of New Untitled File (m1-untitled-files). */
    newKeys: string;
    onnew: () => void;
    ondismiss: () => void;
    onchange: (update: ViewUpdate) => void;
    oncursor: (cursor: Cursor) => void;
    onready: (api: EditorApi | null) => void;
    /** Where to open the menu of the text (m1-text-conversions). */
    onmenu?: (x: number, y: number) => void;
    mac?: boolean;
    onactivate?: (key: TabKey) => void;
    onclose?: (key: TabKey) => void;
    onpin?: (id: number) => void;
    oncloseothers?: (key: TabKey) => void;
    oncloseall?: () => void;
    onmove?: (key: TabKey, index: number) => void;
    /** The disk bar's Reload, and its Keep mine or Dismiss (m1-file-watching). */
    onreload?: (id: number) => void;
    onkeep?: (id: number) => void;
    /** The save-format bar (m1-suggest-save-format) and what its buttons do. */
    saveFormat?: SaveFormatBar | null;
    onsaveformat?: (action: "rename" | "keep" | "never" | "undo") => void;
    /** Content of the Settings tab (m1-settings-ui). */
    settingsPanel?: Snippet;
    /** Content of the Syntax Colors tab (m1-syntax-palettes). */
    syntaxColorsPanel?: Snippet;
    /** The find box, over the document's editor (m1-editing-essentials). */
    findBox?: Snippet;
  }
  let {
    info,
    error,
    docs,
    start,
    newKeys,
    onnew,
    ondismiss,
    onchange,
    oncursor,
    onready,
    onmenu,
    mac = false,
    onactivate = () => undefined,
    onclose = () => undefined,
    onpin = () => undefined,
    oncloseothers = () => undefined,
    oncloseall = () => undefined,
    onmove = () => undefined,
    onreload = () => undefined,
    saveFormat = null,
    onsaveformat = () => undefined,
    onkeep = () => undefined,
    settingsPanel,
    syntaxColorsPanel,
    findBox,
  }: Props = $props();

  const documents = $derived(
    docs.tabs.flatMap((tab) => (tab.kind === "document" ? [tab.doc] : [])),
  );
  // A document read again from disk keeps the replaced state until the editor shows it.
  const openIds = $derived(
    documents.flatMap((doc) => (doc.replaces === null ? [doc.id] : [doc.id, doc.replaces])),
  );
  // The document in the editor: the active one, else the one shown last (while a special
  // tab is active the editor stays mounted, hidden, with its states).
  let lastShown = $state<number | null>(null);
  const shown: OpenDocument | null = $derived(
    docs.current ?? documents.find((doc) => doc.id === lastShown) ?? documents[0] ?? null,
  );
  $effect(() => {
    if (docs.current) lastShown = docs.current.id;
  });
  const percentOf = (loaded: number, size: number) =>
    size > 0 ? Math.min(100, Math.floor((loaded / size) * 100)) : 100;

  const settingsOpen = $derived(docs.tabs.some((tab) => tab.key === "settings"));
  const syntaxColorsOpen = $derived(docs.tabs.some((tab) => tab.key === "syntaxColors"));
</script>

<main class="editor-area" aria-label={t("editor.label")}>
  {#if docs.tabs.length > 0}
    <TabStrip
      tabs={docs.tabs}
      active={docs.active}
      {onactivate}
      {onclose}
      {onpin}
      {oncloseothers}
      {oncloseall}
      {onmove}
      {onnew}
      {newKeys}
    />
  {:else}
    <div class="tabs" role="tablist" aria-label={t("editor.tabs")}>
      <button
        type="button"
        role="tab"
        aria-selected="true"
        id="editor-tab-welcome"
        aria-controls="editor-panel-welcome"
      >
        {t("editor.welcome")}
      </button>
    </div>
  {/if}
  <!-- A binary file's notice stays with its tab (below), not here. -->
  {#if docs.error || docs.notice?.kind === "tooLarge"}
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
      id="editor-panel-settings"
      aria-labelledby="editor-tab-settings"
      hidden={docs.active !== "settings"}
    >
      {@render settingsPanel?.()}
    </div>
  {/if}
  {#if syntaxColorsOpen}
    <div
      class="document"
      role="tabpanel"
      id="editor-panel-syntaxColors"
      aria-labelledby="editor-tab-syntaxColors"
      hidden={docs.active !== "syntaxColors"}
    >
      {@render syntaxColorsPanel?.()}
    </div>
  {/if}
  {#if shown}
    <div
      class="document"
      role="tabpanel"
      id="editor-panel-doc"
      aria-labelledby={`editor-tab-${shown.id}`}
      hidden={docs.current === null}
    >
      {#if saveFormat && saveFormat.id === shown.id}
        <!-- Suggest save format (m1-suggest-save-format, THINK decisions 2 and 5). -->
        <div class="banner disk save-format" role="status" data-notice="save-format">
          <span class="message">
            {saveFormat.state === "ask"
              ? t("saveFormat.ask", {
                  language: saveFormat.language,
                  name: saveFormat.name,
                  newName: saveFormat.newName,
                })
              : t("saveFormat.off", { name: saveFormat.name })}
          </span>
          <span class="actions">
            {#if saveFormat.state === "ask"}
              <button type="button" class="rename" onclick={() => onsaveformat("rename")}>
                {t("saveFormat.rename")}
              </button>
              <button type="button" class="keep" onclick={() => onsaveformat("keep")}>
                {t("saveFormat.keep")}
              </button>
              <button type="button" class="never" onclick={() => onsaveformat("never")}>
                {t("saveFormat.never")}
              </button>
            {:else}
              <button type="button" class="undo" onclick={() => onsaveformat("undo")}>
                {t("saveFormat.undo")}
              </button>
            {/if}
          </span>
        </div>
      {/if}
      {#if shown.disk && shown.diskBar}
        <!-- The file changed or was deleted on disk (m1-file-watching, THINK decision 5). -->
        <div class="banner disk" role="status" data-notice={`disk-${shown.disk}`}>
          <span class="message">
            {shown.disk === "deleted"
              ? t("disk.deleted", { name: shown.name })
              : t(shown.dirty ? "disk.changedDirty" : "disk.changed", { name: shown.name })}
          </span>
          <!-- One group at the right; under the message on a narrow window (THINK 8). -->
          <span class="actions">
            {#if shown.disk === "changed"}
              <button type="button" class="reload" onclick={() => onreload(shown.id)}>
                {t("disk.reload")}
              </button>
              <button type="button" class="keep" onclick={() => onkeep(shown.id)}>
                {t("disk.keep")}
              </button>
            {:else}
              <button type="button" class="keep" onclick={() => onkeep(shown.id)}>
                {t("editor.dismiss")}
              </button>
            {/if}
          </span>
        </div>
      {/if}
      {#if shown.readOnly}
        <div class="banner read-only" role="status" data-notice="read-only">
          <span>{noticeMessage({ kind: "binary", name: shown.name })}</span>
        </div>
      {/if}
      {#if shown.large}
        <!-- Large-file mode (m1-large-file-mode, THINK decision 4). -->
        <div class="banner large" role="status" data-notice="large">
          <span>{t("large.banner", { size: formatSize(shown.size) })}</span>
          {#if shown.large.loading}
            <span class="loading" data-large="loading">
              {t("large.loading", { percent: percentOf(shown.large.loaded, shown.size) })}
            </span>
            <progress
              max={shown.size}
              value={shown.large.loaded}
              aria-label={t("large.progress", { name: shown.name })}
            ></progress>
          {/if}
        </div>
      {/if}
      <div class="editor-wrap">
        {@render findBox?.()}
        <CodeEditor
          doc={shown}
          {openIds}
          label={t("editor.content", { name: shown.name })}
          {onchange}
          {oncursor}
          {onready}
          {onmenu}
          {mac}
        />
      </div>
    </div>
  {/if}
  {#if docs.tabs.length === 0}
    <div
      class="content"
      role="tabpanel"
      id="editor-panel-welcome"
      aria-labelledby="editor-tab-welcome"
    >
      <div class="welcome">
        <h1>{t("app.title")}</h1>
        <div class="start">
          {#each start as item (item.id)}
            <button type="button" data-start={item.id} onclick={item.run}>
              <span>{item.label}</span>
              {#if item.keys}<kbd>{item.keys}</kbd>{/if}
            </button>
          {/each}
        </div>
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
    border-top: 2px solid var(--wb-accent);
    border-radius: 6px;
    background: var(--wb-tab-active-bg);
    color: var(--wb-tab-text);
    font: inherit;
  }
  [hidden] {
    display: none !important;
  }
  .document {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }
  .editor-wrap {
    position: relative;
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
  .banner.large {
    justify-content: flex-start;
  }
  /* The disk bar (m1-file-watching, THINK 8): the message takes the width and wraps; the
     buttons stay together at the right, and wrap under the message when there is no room. */
  .banner.disk {
    flex-wrap: wrap;
    row-gap: 6px;
  }
  .banner.disk .message {
    flex: 1 1 240px;
    min-width: 0;
  }
  .banner.disk .actions {
    flex: none;
    display: flex;
    gap: 8px;
    margin-left: auto;
    white-space: nowrap;
  }
  .banner.disk .reload {
    border-color: var(--wb-accent);
  }
  .banner progress {
    flex: 1;
    max-width: 240px;
  }
  .banner .loading {
    font-variant-numeric: tabular-nums;
  }
  .banner button,
  .start button {
    padding: 3px 12px;
    border: 1px solid var(--wb-border);
    border-radius: 6px;
    background: var(--wb-tab-active-bg);
    color: var(--wb-tab-text);
    font: inherit;
    cursor: pointer;
  }
  .start button:focus-visible,
  .banner button:focus-visible {
    outline: 2px solid var(--wb-accent);
    outline-offset: 1px;
  }
  .content {
    flex: 1;
    overflow: auto;
    display: flex;
    text-align: center;
  }
  /* In the middle, and from the top when it does not fit, so that all of it can be reached. */
  .welcome {
    margin: auto;
    max-width: 100%;
  }
  h1 {
    margin: 0 0 0.5rem;
    font-size: 26px;
    font-weight: 600;
  }
  .start {
    display: flex;
    flex-direction: column;
    gap: 8px;
    width: 280px;
    max-width: 100%;
    margin: 0.5rem auto 1rem;
  }
  .start button {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: 2px 8px;
    padding: 5px 12px;
    text-align: start;
  }
  .start kbd {
    font: inherit;
    font-size: 11px;
    opacity: 0.8;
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
