<script lang="ts">
  // The workbench shell: activity bar, side bar, editor area, panel and status bar,
  // with two splitters. Layout state lives in the layout store (single source of truth).
  import { onMount } from "svelte";
  import { t } from "../lib/i18n";
  import type { AppInfo } from "../lib/ipc/types";
  import ActivityBar from "./ActivityBar.svelte";
  import EditorArea from "./EditorArea.svelte";
  import Panel from "./Panel.svelte";
  import Sidebar from "./Sidebar.svelte";
  import Splitter from "./Splitter.svelte";
  import StatusBar from "./StatusBar.svelte";
  import { UNBOUNDED, panelBounds, sidebarBounds, type Container } from "./layout/model";
  import { createLayoutActions, type LogFn } from "./layout/actions";
  import { matchShortcut } from "./layout/shortcuts";
  import { layout as appLayout, type LayoutStore } from "./layout/store";
  import { logContent, logEvent, type ContentKind } from "../lib/log";
  import { documents as appDocuments, type DocumentsStore } from "../lib/editor/documents";
  import {
    createEditBatcher,
    matchFileShortcut,
    type Cursor,
    type FileShortcut,
  } from "../lib/editor/editor";
  import type { EditorApi } from "./CodeEditor.svelte";
  import type { ViewUpdate } from "@codemirror/view";
  import { isMacPlatform, shortcutLabel } from "./platform";
  import { afterNextPaint, reportReady } from "./ready-events";

  interface Props {
    info: AppInfo | null;
    error: string | null;
    /** Injected in tests; the app uses its single layout store, the activity log and the real platform. */
    store?: LayoutStore;
    log?: LogFn;
    mac?: boolean;
    documents?: DocumentsStore;
    content?: (kind: ContentKind, source: string, text: string) => unknown;
  }
  let {
    info,
    error,
    store = appLayout,
    log = logEvent,
    mac = isMacPlatform(),
    documents = appDocuments,
    content = logContent,
  }: Props = $props();

  const actions = $derived(createLayoutActions(store, log));

  const ACTIVITY_BAR_WIDTH = 48;
  const SPLITTER_SIZE = 1;

  let main: HTMLDivElement;
  let center: HTMLDivElement;
  let container = $state<Container>({ ...UNBOUNDED });

  const sidebarTitle = $derived(t("toggle.sidebar", { keys: shortcutLabel("b", mac) }));
  const panelTitle = $derived(t("toggle.panel", { keys: shortcutLabel("j", mac) }));

  // The open document: editor API, cursor, and edits batched for the activity log.
  const docs = $derived($documents);
  let editor: EditorApi | null = null;
  let cursor = $state<Cursor | null>(null);
  const edits = createEditBatcher((changes) => {
    const path = documents.current()?.path ?? "";
    void content("edit", path, JSON.stringify(changes));
  });

  function onchange(update: ViewUpdate) {
    edits.add(update);
    documents.edited(update.state.doc.toString());
  }

  async function runFile(action: FileShortcut) {
    edits.flush();
    if (action === "open") {
      await documents.open();
      return;
    }
    if (!editor) return;
    const text = editor.getText();
    await (action === "save" ? documents.save(text) : documents.saveAs(text));
    editor?.focus();
  }

  function onkeydown(event: KeyboardEvent) {
    const file = matchFileShortcut(event, mac);
    if (file) {
      event.preventDefault();
      void runFile(file);
      return;
    }
    const shortcut = matchShortcut(event, mac);
    if (!shortcut) return;
    event.preventDefault();
    actions.toggle(shortcut === "toggleSidebar" ? "sidebar" : "panel", "keyboard");
  }

  const current = $derived($store);
  const sidebarLimits = $derived(sidebarBounds(container.width));
  const panelLimits = $derived(panelBounds(container.height));

  function measure() {
    const width = main.clientWidth - ACTIVITY_BAR_WIDTH - SPLITTER_SIZE;
    const height = center.clientHeight - SPLITTER_SIZE;
    // jsdom and hidden windows report 0: keep the absolute limits only.
    if (width > 0 && height > 0) {
      container = { width, height };
      store.setContainer(container);
    }
  }

  onMount(() => {
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(main);
    window.addEventListener("resize", measure);
    window.addEventListener("keydown", onkeydown);
    afterNextPaint(() => reportReady("workbench.ready"));
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
      window.removeEventListener("keydown", onkeydown);
      edits.flush();
    };
  });
</script>

<div class="workbench">
  <div class="main" bind:this={main}>
    <ActivityBar
      activeView={current.activeView}
      sidebarVisible={current.sidebarVisible}
      onselect={(view) => actions.selectView(view)}
    />
    {#if current.sidebarVisible}
      <Sidebar view={current.activeView} width={current.sidebarWidth} />
      <Splitter
        orientation="vertical"
        label={t("splitter.sidebar")}
        value={current.sidebarWidth}
        min={sidebarLimits.min}
        max={sidebarLimits.max}
        onresize={(size) => store.resizeSidebar(size)}
        oncommit={() => actions.commitResize("sidebar")}
        onreset={() => store.resetSidebar()}
      />
    {/if}
    <div class="center" bind:this={center}>
      <EditorArea
        {info}
        {error}
        {docs}
        openKeys={shortcutLabel("o", mac)}
        onopen={() => void runFile("open")}
        ondismiss={() => documents.dismissError()}
        {onchange}
        oncursor={(c) => (cursor = c)}
        onready={(api) => (editor = api)}
      />
      {#if current.panelVisible}
        <Splitter
          orientation="horizontal"
          label={t("splitter.panel")}
          value={current.panelHeight}
          min={panelLimits.min}
          max={panelLimits.max}
          invert
          onresize={(size) => store.resizePanel(size)}
          oncommit={() => actions.commitResize("panel")}
          onreset={() => store.resetPanel()}
        />
        <Panel
          tab={current.activePanelTab}
          height={current.panelHeight}
          toggleTitle={panelTitle}
          onselect={(tab) => actions.selectPanelTab(tab)}
          onclose={() => actions.toggle("panel", "button")}
        />
      {/if}
    </div>
  </div>
  <StatusBar
    {info}
    eol={docs.current?.eol ?? null}
    cursor={docs.current ? cursor : null}
    sidebarVisible={current.sidebarVisible}
    panelVisible={current.panelVisible}
    {sidebarTitle}
    {panelTitle}
    ontogglesidebar={() => actions.toggle("sidebar", "button")}
    ontogglepanel={() => actions.toggle("panel", "button")}
  />
</div>

<style>
  .workbench {
    height: 100vh;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  .main {
    flex: 1;
    min-height: 0;
    display: flex;
  }
  .center {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
  }
</style>
