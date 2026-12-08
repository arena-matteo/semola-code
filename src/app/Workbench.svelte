<script lang="ts">
  // The workbench shell: activity bar, side bar, editor area, panel and status bar,
  // with two splitters. Layout state lives in the layout store (single source of truth).
  import { onMount } from "svelte";
  import { t } from "../lib/i18n";
  import type { AppInfo } from "../lib/ipc/types";
  import ActivityBar from "./ActivityBar.svelte";
  import EditorArea, { type EditorTab } from "./EditorArea.svelte";
  import SettingsView from "./SettingsView.svelte";
  import CommandPalette from "./CommandPalette.svelte";
  import Panel from "./Panel.svelte";
  import Sidebar from "./Sidebar.svelte";
  import Splitter from "./Splitter.svelte";
  import StatusBar from "./StatusBar.svelte";
  import { UNBOUNDED, panelBounds, sidebarBounds, type Container } from "./layout/model";
  import { createLayoutActions, type LogFn } from "./layout/actions";
  import { COMMANDS, type CommandId } from "../lib/commands/catalog";
  import { bindingsFor, commandForEvent, commandLabel } from "../lib/commands/keymap";
  import {
    createCommandRegistry,
    type CommandRegistry,
    type CommandSource,
  } from "../lib/commands/registry";
  import { switchLocale } from "../lib/i18n/switch";
  import { activeSettingsStore } from "../lib/settings/app";
  import { isSettingsFile, settingsFilePath } from "../lib/settings/file";
  import type { SettingsStore } from "../lib/settings/store";
  import { writeSettings } from "../lib/ipc/app";
  import { layout as appLayout, type LayoutStore } from "./layout/store";
  import { logContent, logEvent, type ContentKind } from "../lib/log";
  import { documents as appDocuments, type DocumentsStore } from "../lib/editor/documents";
  import { createEditBatcher, type Cursor } from "../lib/editor/editor";
  import type { EditorApi } from "./CodeEditor.svelte";
  import type { ViewUpdate } from "@codemirror/view";
  import { isMacPlatform } from "./platform";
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
    /** The settings store; the app's active one when not given. */
    settings?: SettingsStore | null;
    /** Commands (m1-command-palette); a new registry when not given. */
    commands?: CommandRegistry;
    /** Switches the UI language and saves it; resolves to an error message, or null. */
    switchLanguage?: () => Promise<string | null>;
  }
  let {
    info,
    error,
    store = appLayout,
    log = logEvent,
    mac = isMacPlatform(),
    documents = appDocuments,
    content = logContent,
    settings = null,
    commands = createCommandRegistry(),
    switchLanguage = () => switchLocale(),
  }: Props = $props();

  const actions = $derived(createLayoutActions(store, log));

  const ACTIVITY_BAR_WIDTH = 48;
  const SPLITTER_SIZE = 1;

  let main: HTMLDivElement;
  let center: HTMLDivElement;
  let container = $state<Container>({ ...UNBOUNDED });

  // Default keymap (m1-command-palette): shortcuts and their labels come from keymap.json.
  const bindings = $derived(bindingsFor(mac));
  const keys = (id: CommandId) => commandLabel(id, bindings, mac) ?? "";
  const sidebarTitle = $derived(
    t("toggle.sidebar", { keys: keys("workbench.action.toggleSidebarVisibility") }),
  );
  const panelTitle = $derived(t("toggle.panel", { keys: keys("workbench.action.togglePanel") }));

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

  // The Settings tab (m1-settings-ui): opened by the gear and Ctrl/Cmd+, , next to the document.
  let settingsOpen = $state(false);
  let activeTab = $state<EditorTab>("document");
  let settingsStore = $state<SettingsStore | null>(null);
  const settingsTitle = $derived(
    t("activity.settings", { keys: keys("workbench.action.openSettings") }),
  );

  function openSettings() {
    settingsStore = settings ?? activeSettingsStore();
    settingsOpen = true;
    activeTab = "settings";
  }

  function activate(tab: EditorTab) {
    activeTab = tab;
    if (tab === "document") editor?.focus();
  }

  function closeSettings() {
    settingsOpen = false;
    activate("document");
  }

  const isSettingsPath = (path: string) =>
    info !== null && isSettingsFile(path, info.dataDir, info.os === "windows");

  /** Opens settings.json in the editor, creating it as {} when it does not exist yet. */
  async function openSettingsFile() {
    if (!info) return;
    edits.flush();
    const path = settingsFilePath(info.dataDir);
    if (!isSettingsPath(documents.current()?.path ?? "")) {
      await documents.openPath(path, { create: () => writeSettings({}) });
    }
    if (isSettingsPath(documents.current()?.path ?? "")) activate("document");
  }

  async function openFile() {
    edits.flush();
    if ((await documents.open()) === "opened") activeTab = "document";
  }

  const canSave = () => editor !== null && showingDocument && documents.current() !== null;

  async function saveFile(action: "save" | "saveAs") {
    edits.flush();
    if (!editor || !showingDocument) return;
    const text = editor.getText();
    const outcome = await (action === "save" ? documents.save(text) : documents.saveAs(text));
    // A hand edit of settings.json applies at once (and updates the warning).
    const path = documents.current()?.path ?? "";
    if (outcome === "saved" && isSettingsPath(path)) {
      (settings ?? activeSettingsStore())?.load().catch(() => undefined);
    }
    editor?.focus();
  }

  const showingDocument = $derived(!settingsOpen || activeTab === "document");

  // Language switch shared by the status-bar item and the command.
  let localeError = $state<string | null>(null);
  async function runSwitchLanguage() {
    localeError = await switchLanguage();
  }

  // Command palette (m1-command-palette, THINK decision 6): gives the focus back when it closes.
  const SHOW_COMMANDS = "workbench.action.showCommands";
  let paletteOpen = $state(false);
  let returnFocus: HTMLElement | null = null;

  function openPalette() {
    if (paletteOpen) return;
    returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    paletteOpen = true;
  }

  function closePalette() {
    paletteOpen = false;
    returnFocus?.focus();
    returnFocus = null;
  }

  function runFromPalette(id: string) {
    closePalette();
    void commands.run(id, "palette");
  }

  const via = (source: CommandSource) => (source === "palette" ? "palette" : "keyboard");

  /** The workbench's commands (m1-command-palette, THINK decision 4): every user action. */
  function registerCommands(): () => void {
    const handlers: Partial<
      Record<CommandId, { run: (source: CommandSource) => unknown; when?: () => boolean }>
    > = {
      [SHOW_COMMANDS]: { run: () => openPalette() },
      "workbench.action.toggleSidebarVisibility": {
        run: (source) => actions.toggle("sidebar", via(source)),
      },
      "workbench.action.togglePanel": { run: (source) => actions.toggle("panel", via(source)) },
      "workbench.view.explorer": { run: (source) => actions.showView("explorer", via(source)) },
      "workbench.view.search": { run: (source) => actions.showView("search", via(source)) },
      "workbench.action.files.openFile": { run: () => openFile() },
      "workbench.action.files.save": { run: () => saveFile("save"), when: canSave },
      "workbench.action.files.saveAs": { run: () => saveFile("saveAs"), when: canSave },
      "workbench.action.openSettings": { run: () => openSettings() },
      "workbench.action.openSettingsJson": {
        run: () => openSettingsFile(),
        when: () => info !== null,
      },
      "workbench.action.switchLanguage": { run: () => runSwitchLanguage() },
    };
    const stops = Object.entries(handlers).map(([id, handler]) =>
      commands.register({ id, ...COMMANDS[id as CommandId], ...handler }),
    );
    return () => stops.forEach((stop) => stop());
  }

  function onkeydown(event: KeyboardEvent) {
    const command = commandForEvent(event, bindings);
    if (!command) return;
    // Bound keys never reach the webview's own handling (e.g. Ctrl+S, Ctrl+O), even when the
    // command cannot run right now.
    event.preventDefault();
    void commands.run(command, "keyboard");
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
    const unregister = registerCommands();
    window.addEventListener("keydown", onkeydown);
    afterNextPaint(() => reportReady("workbench.ready"));
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
      window.removeEventListener("keydown", onkeydown);
      unregister();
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
      settingsActive={settingsOpen && activeTab === "settings"}
      {settingsTitle}
      onsettings={openSettings}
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
        openKeys={keys("workbench.action.files.openFile")}
        onopen={() => void commands.run("workbench.action.files.openFile", "button")}
        ondismiss={() => documents.dismissError()}
        {onchange}
        oncursor={(c) => (cursor = c)}
        onready={(api) => (editor = api)}
        {settingsOpen}
        active={activeTab}
        onactivate={activate}
        onclosesettings={closeSettings}
      >
        {#snippet settingsPanel()}
          {#if settingsStore}
            <SettingsView
              store={settingsStore}
              canOpenFile={info !== null}
              onopenfile={() => void openSettingsFile()}
            />
          {/if}
        {/snippet}
      </EditorArea>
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
    bind:localeError
    onswitchlocale={async () => {
      await commands.run("workbench.action.switchLanguage", "button");
      return localeError;
    }}
  />
  {#if paletteOpen}
    <CommandPalette
      {commands}
      {bindings}
      {mac}
      hidden={[SHOW_COMMANDS]}
      onrun={runFromPalette}
      onclose={closePalette}
    />
  {/if}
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
