<script lang="ts">
  // The workbench shell: activity bar, side bar, editor area, panel and status bar,
  // with two splitters. Layout state lives in the layout store (single source of truth).
  import { onMount } from "svelte";
  import { get } from "svelte/store";
  import { t } from "../lib/i18n";
  import type { AppInfo } from "../lib/ipc/types";
  import ActivityBar from "./ActivityBar.svelte";
  import EditorArea from "./EditorArea.svelte";
  import SettingsView from "./SettingsView.svelte";
  import CommandPalette from "./CommandPalette.svelte";
  import InputBox from "./InputBox.svelte";
  import QuickPick, { type QuickPickItem } from "./QuickPick.svelte";
  import {
    EOLS,
    encodingChoices,
    encodingLabel,
    encodingStatus,
    type EncodingChoice,
  } from "../lib/editor/encodings";
  import { listEncodings } from "../lib/ipc/files";
  import { SAMPLE_CHARS } from "../lib/editor/large";
  import {
    createStatusBarItems,
    type StatusBarItemHandle,
    type StatusBarItems,
  } from "../lib/statusbar/items";
  import { INDENT_SIZES, detectIndentation, type Indentation } from "../lib/editor/indentation";
  import { gotoPrompt, parseGotoLine } from "../lib/editor/goto";
  import {
    addSelectionToNextFindMatch,
    insertCursor,
    selectHighlights,
  } from "../lib/editor/multicursor";
  import FindWidget from "./FindWidget.svelte";
  import {
    EMPTY_FIND,
    MATCH_CAP,
    currentIndex,
    findField,
    findMatches,
    nextMatch,
    previousMatch,
    regexError,
    replaceAll as replaceAllSpec,
    replaceOne as replaceOneSpec,
    setFind,
    type FindConfig,
    type FindOptions,
    type Match,
  } from "../lib/editor/find";
  import { EditorView } from "@codemirror/view";
  import type { Encoding, Eol } from "../lib/ipc/types";
  import { MAX_MARKER_LENGTH, markerDropped, markerText } from "../lib/commands/log-access";
  import { getLogInfo, openLogsFolder } from "../lib/ipc/log";
  import { describeIpcError } from "../lib/ipc/app";
  import type { LogInfo } from "../lib/ipc/types";
  import Panel from "./Panel.svelte";
  import Sidebar from "./Sidebar.svelte";
  import Explorer from "./Explorer.svelte";
  import { explorer as appExplorer, isInside, type ExplorerTree } from "../lib/explorer/tree";
  import { explorerOptions, setShowHidden } from "../lib/explorer/options.svelte";
  import {
    isWorkspaceFile,
    workspace as appWorkspace,
    type WorkspaceStore,
  } from "../lib/workspace/workspace";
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
  import {
    documents as appDocuments,
    type DocumentsStore,
    type TabKey,
  } from "../lib/editor/documents";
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
    /** Log access (m1-log-access); the Rust commands, the activity log and the web clipboard. */
    logAccess?: {
      info: () => Promise<LogInfo>;
      openFolder: () => Promise<void>;
      marker: (text: string) => unknown;
      copy: (text: string) => Promise<void>;
    };
    /** The encodings that can be picked (m1-encoding-eol); Rust's `list_encodings`. */
    encodings?: () => Promise<Encoding[]>;
    /** Status-bar items (m1-status-bar); a new registry when not given. */
    statusItems?: StatusBarItems;
    /** The workspace and the explorer tree (m1-explorer-multiroot); the app's when not given. */
    workspace?: WorkspaceStore;
    tree?: ExplorerTree;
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
    logAccess = {
      info: getLogInfo,
      openFolder: openLogsFolder,
      marker: (text: string) => logEvent("log.marker", { text }),
      copy: (text: string) => navigator.clipboard.writeText(text),
    },
    encodings = listEncodings,
    statusItems = createStatusBarItems(),
    workspace = appWorkspace,
    tree = appExplorer,
  }: Props = $props();

  const actions = $derived(createLayoutActions(store, log));

  const ACTIVITY_BAR_WIDTH = 48;
  const SPLITTER_SIZE = 1;

  let main: HTMLDivElement;
  let center: HTMLDivElement;
  let container = $state<Container>({ ...UNBOUNDED });

  // Default keymap (m1-command-palette): shortcuts and their labels come from keymap.json.
  // Linux has keys of its own (keymap.json `linux`, m1-editing-essentials).
  const bindings = $derived(bindingsFor(mac, undefined, info?.os === "linux"));
  const keys = (id: CommandId) => commandLabel(id, bindings, mac) ?? "";
  const sidebarTitle = $derived(
    t("toggle.sidebar", { keys: keys("workbench.action.toggleSidebarVisibility") }),
  );
  const panelTitle = $derived(t("toggle.panel", { keys: keys("workbench.action.togglePanel") }));

  // The open document: editor API, cursor, and edits batched for the activity log.
  const docs = $derived($documents);
  // The active file is selected in the explorer when its folder is already listed.
  $effect(() => {
    const path = docs.current?.path;
    if (path) tree.reveal(path);
  });
  let editor: EditorApi | null = null;
  let cursor = $state<Cursor | null>(null);
  // The batch belongs to one file: a change in another document hands the batch over first.
  let editsPath = "";
  const edits = createEditBatcher((changes) => {
    void content("edit", editsPath, JSON.stringify(changes));
  });

  function onchange(update: ViewUpdate) {
    const path = documents.current()?.path ?? "";
    if (path !== editsPath) {
      edits.flush();
      editsPath = path;
    }
    edits.add(update);
    // A large document reports its Text: no copy of the whole text per keystroke.
    documents.edited(documents.current()?.large ? update.state.doc : update.state.doc.toString());
  }

  // The Settings tab (m1-settings-ui): opened by the gear and Ctrl/Cmd+, ; a tab of the strip.
  let settingsStore = $state<SettingsStore | null>(null);
  const settingsTitle = $derived(
    t("activity.settings", { keys: keys("workbench.action.openSettings") }),
  );

  // The Full log item opens the Settings tab searching "log"; {#key} restarts the view with it.
  let settingsQuery = $state("");
  let settingsView = $state(0);

  function openSettings(query?: string) {
    settingsStore = settings ?? activeSettingsStore();
    if (query !== undefined) {
      settingsQuery = query;
      settingsView++;
    }
    documents.showSpecial("settings");
  }

  function activate(key: TabKey) {
    documents.activate(key);
    if (typeof key === "number") editor?.focus();
  }

  const activeKey = () => get(documents).active;
  const tabCount = () => get(documents).tabs.length;

  /** Runs a close and gives the focus to the document that is now shown. */
  async function closing(run: () => Promise<unknown>) {
    edits.flush();
    await run();
    if (documents.current()) editor?.focus();
  }

  const closeTab = (key: TabKey) => closing(() => documents.close(key));
  const closeOthers = (key: TabKey) => closing(() => documents.closeOthers(key));
  const closeAll = () => closing(() => documents.closeAll());

  function step(delta: -1 | 1) {
    if (delta === 1) documents.next();
    else documents.previous();
    if (documents.current()) editor?.focus();
  }

  const isSettingsPath = (path: string) =>
    info !== null && isSettingsFile(path, info.dataDir, info.os === "windows");

  /** Opens settings.json in the editor, creating it as {} when it does not exist yet. */
  async function openSettingsFile() {
    if (!info) return;
    const path = settingsFilePath(info.dataDir);
    if ((await documents.openPath(path, { create: () => writeSettings({}) })) === "opened") {
      editor?.focus();
    }
  }

  async function openFile() {
    if ((await documents.open()) === "opened") editor?.focus();
  }

  const canSave = () =>
    editor !== null && documents.current() !== null && !documents.current()!.readOnly;

  async function saveFile(action: "save" | "saveAs") {
    edits.flush();
    if (!editor || !documents.current()) return;
    const text = documents.current()?.large ? editor.getDoc() : editor.getText();
    const outcome = await (action === "save" ? documents.save(text) : documents.saveAs(text));
    // A hand edit of settings.json applies at once (and updates the warning).
    const path = documents.current()?.path ?? "";
    if (outcome === "saved" && isSettingsPath(path)) {
      (settings ?? activeSettingsStore())?.load().catch(() => undefined);
    }
    // So does a hand edit of the open workspace file (m1-explorer-multiroot).
    if (outcome === "saved" && isWorkspaceFile(path)) void workspace.reloadIfOpen(path);
    editor?.focus();
  }

  // The explorer (m1-explorer-multiroot, THINK decision 4).
  /** Opens a file from the explorer: a preview stays in the tree, a kept file goes to the editor. */
  async function openFromExplorer(path: string, preview: boolean) {
    const outcome = await documents.openPath(path, { preview });
    const doc = documents.current();
    if (!preview && doc?.path === path && doc.preview) documents.pin(doc.id);
    log("explorer.open", { preview, outcome });
    if (!preview) editor?.focus();
  }

  /** The workspace folder holding the explorer's selection, or the only one. */
  function selectedRoot(): string | null {
    const selected = tree.state().selected;
    const roots = tree.state().roots;
    if (selected) return roots.find((root) => isInside(selected, root)) ?? null;
    return roots.length === 1 ? roots[0]! : null;
  }

  async function explorerCommand(
    id:
      | "addFolder"
      | "openWorkspace"
      | "saveWorkspaceAs"
      | "refresh"
      | "collapseAll"
      | "removeFolder",
    path?: string,
  ) {
    switch (id) {
      case "addFolder":
        await workspace.addFolder();
        break;
      case "openWorkspace":
        await workspace.open();
        break;
      case "saveWorkspaceAs":
        await workspace.saveAs();
        break;
      case "refresh":
        await tree.refresh(path);
        break;
      case "collapseAll":
        tree.collapseAll();
        break;
      case "removeFolder": {
        const root = path ?? selectedRoot();
        if (root) await workspace.removeFolder(root);
        else say(t("message.removeFolderSelect"), true);
        break;
      }
    }
  }

  // Language switch shared by the status-bar item and the command.
  let localeError = $state<string | null>(null);
  async function runSwitchLanguage() {
    localeError = await switchLanguage();
  }

  // Log access (m1-log-access): log info for this run, status-bar messages, the marker box.
  let logInfo = $state<LogInfo | null>(null);
  let message = $state<{ text: string; warning: boolean } | null>(null);
  let messageTimer: ReturnType<typeof setTimeout> | undefined;
  const MESSAGE_MS = 6000;

  function say(text: string, warning = false) {
    clearTimeout(messageTimer);
    message = { text, warning };
    // Warnings and a shown path stay until dismissed or replaced.
    if (!warning) messageTimer = setTimeout(() => (message = null), MESSAGE_MS);
  }

  let markerOpen = $state(false);
  let markerFocus: HTMLElement | null = null;

  function openMarker() {
    markerFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    markerOpen = true;
  }

  function closeMarker() {
    markerOpen = false;
    markerFocus?.focus();
    markerFocus = null;
  }

  function addMarker(raw: string) {
    closeMarker();
    const text = markerText(raw);
    if (!text || !logInfo) return;
    if (markerDropped(logInfo.level)) {
      say(t("message.markerDropped", { level: logInfo.level }), true);
      return;
    }
    void logAccess.marker(text);
    say(t("message.markerAdded"));
  }

  async function copyLogPath() {
    const file = logInfo?.file;
    if (!file) return;
    try {
      await logAccess.copy(file);
      say(t("message.pathCopied"));
    } catch {
      // The webview refused the clipboard: show the path so it can be selected.
      clearTimeout(messageTimer);
      message = { text: t("message.pathShown", { path: file }), warning: false };
    }
  }

  async function openLogs() {
    try {
      await logAccess.openFolder();
    } catch (error) {
      say(t("message.openFolderFailed", { reason: describeIpcError(error) }), true);
    }
  }

  // Quick picks (m1-encoding-eol, THINK decision 6): one at a time; Esc gives the focus back.
  let pick = $state<{
    title: string;
    items: QuickPickItem[];
    activeId?: string;
    onpick: (id: string) => void;
  } | null>(null);
  let pickFocus: HTMLElement | null = null;

  /** Shows a quick pick; resolves to the picked id, or null when cancelled. */
  function quickPick(title: string, items: QuickPickItem[], activeId?: string) {
    if (!pick) {
      pickFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    }
    return new Promise<string | null>((resolve) => {
      pick = { title, items, activeId, onpick: (id) => resolve(id) };
      cancelPick = () => resolve(null);
    });
  }
  let cancelPick = () => {};

  function closePick() {
    pick = null;
    pickFocus?.focus();
    pickFocus = null;
  }

  const choiceId = (c: EncodingChoice) => `${c.encoding}${c.bom ? "+bom" : ""}`;

  /** Change File Encoding: Reopen or Save with Encoding, then the encoding. */
  async function changeEncoding() {
    const doc = documents.current();
    if (!doc) return;
    const actions: QuickPickItem[] = [
      {
        id: "reopen",
        label: t("encoding.pick.reopen"),
        description: t("encoding.pick.reopenDetail"),
      },
    ];
    if (!doc.readOnly) {
      actions.push({
        id: "save",
        label: t("encoding.pick.save"),
        description: t("encoding.pick.saveDetail"),
      });
    }
    const action = await quickPick(t("encoding.pick.action"), actions, "reopen");
    if (action !== "reopen" && action !== "save") return closePick();
    let names: Encoding[];
    try {
      names = await encodings();
    } catch (reason) {
      closePick();
      say(describeIpcError(reason), true);
      return;
    }
    const current = { encoding: doc.encoding, bom: doc.bom };
    const choices = encodingChoices(names, action, current);
    const items = choices.map((c) => ({
      id: choiceId(c),
      label: c.bom ? t("encoding.withBom", { name: c.encoding }) : c.encoding,
      description: [
        encodingLabel(c.encoding),
        c.encoding === doc.encoding && (action === "reopen" || c.bom === doc.bom)
          ? t("encoding.pick.current")
          : "",
      ]
        .filter(Boolean)
        .join(" · "),
    }));
    const activeId = choiceId(action === "reopen" ? { ...current, bom: false } : current);
    const picked = await quickPick(
      t(action === "reopen" ? "encoding.pick.reopenTitle" : "encoding.pick.saveTitle"),
      items,
      activeId,
    );
    closePick();
    const choice = choices.find((c) => choiceId(c) === picked);
    if (!choice) return;
    edits.flush();
    if (action === "reopen") {
      await documents.reopenWithEncoding(doc.id, choice.encoding);
    } else {
      // The editor's latest text is the document's (reported on every change).
      await documents.saveWithEncoding(doc.id, choice.encoding, choice.bom);
    }
    editor?.focus();
  }

  /** Change End of Line Sequence: LF, CRLF or CR for the next save. */
  async function changeEol() {
    const doc = documents.current();
    if (!doc || doc.readOnly) return;
    const items = EOLS.map((eol) => ({
      id: eol,
      label: t(`eol.${eol}`),
      description: eol === doc.eol ? t("encoding.pick.current") : "",
    }));
    const picked = await quickPick(t("eol.pick.title"), items, doc.eol);
    closePick();
    if (picked && (EOLS as readonly string[]).includes(picked)) {
      documents.setEol(doc.id, picked as Eol);
    }
    editor?.focus();
  }

  // Go to Line/Column (m1-status-bar, THINK decision 4): the InputBox, kept open on bad input.
  let gotoOpen = $state(false);
  let gotoError = $state<string | null>(null);
  let gotoText = $state("");

  function openGoto() {
    if (!editor || !documents.current()) return;
    const { line, lines } = editor.position();
    gotoText = gotoPrompt(line, lines);
    gotoError = null;
    gotoOpen = true;
  }

  function closeGoto() {
    gotoOpen = false;
    gotoError = null;
    editor?.focus();
  }

  function submitGoto(input: string) {
    const target = parseGotoLine(input);
    if (!target) {
      gotoError = t("goto.invalid");
      return;
    }
    gotoOpen = false;
    gotoError = null;
    editor?.goTo(target);
  }

  // Indentation (m1-status-bar, THINK decision 3): per document, never makes it modified.
  function setIndentation(change: Indentation) {
    const doc = documents.current();
    if (doc) documents.setIndentation(doc.id, change);
  }

  async function pickIndentSize(useTabs: boolean) {
    const doc = documents.current();
    if (!doc) return;
    const items = INDENT_SIZES.map((size) => ({
      id: String(size),
      label: String(size),
      description:
        doc.indentation.useTabs === useTabs && doc.indentation.size === size
          ? t("encoding.pick.current")
          : "",
    }));
    const picked = await quickPick(t("indent.pick.sizeTitle"), items, String(doc.indentation.size));
    closePick();
    const size = Number(picked);
    if (picked !== null && (INDENT_SIZES as readonly number[]).includes(size)) {
      setIndentation({ useTabs, size });
    }
    editor?.focus();
  }

  function detectIndent() {
    if (!editor || !documents.current()) return;
    // Large documents: from the first 1 MB only (m1-large-file-mode).
    const sample = documents.current()?.large
      ? editor.view().state.sliceDoc(0, SAMPLE_CHARS)
      : editor.getText();
    setIndentation(detectIndentation(sample));
    editor.focus();
  }

  /** The indentation item's click: the three actions, then what each asks. */
  async function changeIndentation() {
    const doc = documents.current();
    if (!doc) return;
    const items = [
      {
        id: "editor.action.indentUsingSpaces",
        label: t("command.editor.action.indentUsingSpaces"),
        description: t("indent.pick.spacesDetail"),
      },
      {
        id: "editor.action.indentUsingTabs",
        label: t("command.editor.action.indentUsingTabs"),
        description: t("indent.pick.tabsDetail"),
      },
      {
        id: "editor.action.detectIndentation",
        label: t("command.editor.action.detectIndentation"),
        description: t("indent.pick.detectDetail"),
      },
    ];
    const active = doc.indentation.useTabs ? items[1]!.id : items[0]!.id;
    const picked = await quickPick(t("indent.pick.title"), items, active);
    if (picked === "editor.action.indentUsingSpaces") return pickIndentSize(false);
    if (picked === "editor.action.indentUsingTabs") return pickIndentSize(true);
    closePick();
    if (picked === "editor.action.detectIndentation") detectIndent();
    else editor?.focus();
  }

  // Find and replace (m1-editing-essentials, THINK decisions 4 and 6). The search state is the
  // workbench's (one box for every tab); each editor gets it through `setFind`.
  let findOpen = $state(false);
  let findOptions = $state<FindOptions>({ ...EMPTY_FIND });
  let findReplace = $state(false);
  let findInSelection = $state(false);
  let findFocus = $state({ n: 0, replace: false });
  let findLogTimer: ReturnType<typeof setTimeout> | undefined;
  const FIND_LOG_MS = 800;

  const editorView = () => (editor ? editor.view() : null);

  /** Runs an editor command on the active view and gives the editor the focus back. */
  function withView(run: (view: EditorView) => boolean) {
    const view = editorView();
    if (!view) return;
    run(view);
    view.focus();
  }
  const findReadOnly = () => documents.current()?.readOnly === true;

  function findConfig(view: EditorView): FindConfig {
    const scope = findInSelection ? (view.state.field(findField, false)?.scope ?? null) : null;
    return { options: $state.snapshot(findOptions), scope };
  }

  /** Sends the box's state to the active editor (or clears it when closed). */
  function syncFind(scope?: FindConfig["scope"]) {
    const view = editorView();
    if (!view) return;
    const config = findOpen
      ? scope !== undefined
        ? { options: $state.snapshot(findOptions), scope }
        : findConfig(view)
      : null;
    view.dispatch({ effects: setFind.of(config) });
  }

  // Options, open state and the shown document all re-send it.
  $effect(() => {
    void $state.snapshot(findOptions);
    void findOpen;
    void docs.current?.id;
    // A document without a scope of its own searches everything.
    const view = editorView();
    if (findInSelection && view && !view.state.field(findField, false)?.scope) {
      findInSelection = false;
    }
    syncFind();
  });

  /** "3 of 12", "? of 12", "No results" or "" (nothing typed). */
  /**
   * The count and error; in a large document computed after a 300 ms pause (each count scans
   * the text), elsewhere at once (m1-large-file-mode, THINK decision 4).
   */
  let findStatus = $state<{ count: string; error: string | null }>({ count: "", error: null });
  let findStatusTimer: ReturnType<typeof setTimeout> | undefined;
  const FIND_LARGE_MS = 300;
  const findLarge = () => docs.current?.large != null;
  $effect(() => {
    void cursor;
    void docs.current;
    void $state.snapshot(findOptions);
    void findInSelection;
    void findOpen;
    clearTimeout(findStatusTimer);
    if (!findLarge()) {
      findStatus = computeFindStatus();
      return;
    }
    // Already counted for this state (e.g. right after selecting the first match).
    if (findStatusKey() === countedKey) return;
    findStatusTimer = setTimeout(() => (findStatus = computeFindStatus()), FIND_LARGE_MS);
    return () => clearTimeout(findStatusTimer);
  });

  /** What the count depends on; the last one counted. */
  let countedKey = "";
  function findStatusKey(): string {
    const view = editorView();
    const main = view?.state.selection.main;
    return JSON.stringify([
      $state.snapshot(findOptions),
      findInSelection,
      findOpen,
      docs.current?.id,
      view?.state.doc.length,
      main?.from,
      main?.to,
    ]);
  }

  function computeFindStatus(): { count: string; error: string | null } {
    countedKey = findStatusKey();
    const options = $state.snapshot(findOptions);
    const view = editorView();
    if (!findOpen || !view || options.search === "") return { count: "", error: null };
    const error = regexError(options);
    if (error) return { count: t("find.noResults"), error };
    const config = findConfig(view);
    const { matches, capped } = findMatches(view.state, config);
    if (matches.length === 0) return { count: t("find.noResults"), error: null };
    const total = capped ? `${MATCH_CAP}+` : String(matches.length);
    const index = currentIndex(view.state, matches);
    return {
      count:
        index === -1
          ? t("find.countNoCurrent", { total })
          : t("find.count", { index: index + 1, total }),
      error: null,
    };
  }

  function logSearch() {
    clearTimeout(findLogTimer);
    findLogTimer = setTimeout(() => {
      const view = editorView();
      if (!view || findOptions.search === "") return;
      const options = $state.snapshot(findOptions);
      const { matches, capped } = findMatches(view.state, findConfig(view));
      void log("find.search", {
        length: options.search.length,
        caseSensitive: options.caseSensitive,
        wholeWord: options.wholeWord,
        regexp: options.regexp,
        inSelection: findInSelection,
        count: matches.length,
        capped,
      });
      // The text typed in the box, like any typed text.
      void content(
        "edit",
        "find",
        JSON.stringify({ search: options.search, replace: options.replace }),
      );
    }, FIND_LOG_MS);
  }

  function select(view: EditorView, match: Match | null) {
    if (!match) return;
    view.dispatch({
      selection: { anchor: match.from, head: match.to },
      effects: EditorView.scrollIntoView(match.from, { y: "center" }),
    });
  }

  /** Opens the box (Ctrl/Cmd+F, or Replace with Ctrl+H): the selection seeds it. */
  function openFind(replace: boolean) {
    const view = editorView();
    if (!view) return;
    const ranges = view.state.selection.ranges.filter((r) => !r.empty);
    let scope: FindConfig["scope"] | undefined;
    if (ranges.length > 0) {
      const text = view.state.sliceDoc(ranges[0]!.from, ranges[0]!.to);
      if (ranges.length === 1 && !text.includes("\n")) {
        findOptions.search = text;
      } else {
        // Several lines or ranges: search inside them.
        findInSelection = true;
        scope = ranges.map((r) => ({ from: r.from, to: r.to }));
      }
    }
    if (replace && !findReadOnly()) findReplace = true;
    findOpen = true;
    if (scope) syncFind(scope);
    findFocus = { n: findFocus.n + 1, replace: replace && !findReadOnly() };
    logSearch();
  }

  function closeFind() {
    if (!findOpen) return;
    findOpen = false;
    clearTimeout(findLogTimer);
    syncFind();
    editor?.focus();
  }

  let findInputTimer: ReturnType<typeof setTimeout> | undefined;

  function onFindInput() {
    const view = editorView();
    if (!view) return;
    // As you type, the first match from the selection's start is selected (after a pause in a
    // large document, where the search may scan the whole text).
    const run = () => {
      const current = editorView();
      if (current && findOptions.search !== "") {
        select(
          current,
          nextMatch(current.state, findConfig(current), current.state.selection.main.from),
        );
      }
      // Counted now, not after another pause.
      if (findLarge()) findStatus = computeFindStatus();
    };
    clearTimeout(findInputTimer);
    if (findLarge()) findInputTimer = setTimeout(run, FIND_LARGE_MS);
    else run();
    logSearch();
  }

  function findStep(forward: boolean) {
    const view = editorView();
    if (!view) return;
    if (!findOpen && findOptions.search === "") return openFind(false);
    if (!findOpen) {
      findOpen = true;
      syncFind();
    }
    const config = findConfig(view);
    select(view, forward ? nextMatch(view.state, config) : previousMatch(view.state, config));
  }

  function toggleFind(
    option: "caseSensitive" | "wholeWord" | "regexp" | "preserveCase" | "inSelection",
  ) {
    const view = editorView();
    if (option !== "inSelection") {
      findOptions[option] = !findOptions[option];
      logSearch();
      return;
    }
    if (!view) return;
    if (findInSelection) {
      findInSelection = false;
      syncFind(null);
      return;
    }
    const ranges = view.state.selection.ranges.filter((r) => !r.empty);
    if (ranges.length === 0) return;
    findInSelection = true;
    syncFind(ranges.map((r) => ({ from: r.from, to: r.to })));
  }

  function replaceFind(all: boolean) {
    const view = editorView();
    if (!view || findReadOnly() || findOptions.search === "") return;
    const config = findConfig(view);
    if (all) {
      const result = replaceAllSpec(view.state, config);
      if (!result) return;
      view.dispatch(result.spec);
      void log("find.replace", { all: true, count: result.count });
    } else {
      const spec = replaceOneSpec(view.state, config);
      if (!spec) return;
      view.dispatch(spec);
      if (spec.changes) void log("find.replace", { all: false, count: 1 });
    }
    void content(
      "edit",
      "find",
      JSON.stringify({ search: findOptions.search, replace: findOptions.replace }),
    );
  }

  // Status-bar items of the active document (m1-status-bar, THINK decision 2), in VS Code's order.
  let statusHandles: StatusBarItemHandle[] = [];

  function registerStatusItems(): () => void {
    const hidden = { side: "right" as const, text: "", visible: false };
    statusHandles = [
      statusItems.register({
        id: "cursor",
        order: 10,
        command: "workbench.action.gotoLine",
        ...hidden,
      }),
      statusItems.register({
        id: "indentation",
        order: 20,
        command: "workbench.action.editor.changeIndentation",
        ...hidden,
      }),
      statusItems.register({
        id: "encoding",
        order: 30,
        command: "workbench.action.editor.changeEncoding",
        ...hidden,
      }),
      statusItems.register({
        id: "eol",
        order: 40,
        command: "workbench.action.editor.changeEOL",
        ...hidden,
      }),
      // Not clickable until m1-language-picker (owner decision).
      statusItems.register({ id: "language", order: 50, ...hidden }),
    ];
    return () => statusHandles.splice(0).forEach((handle) => handle.dispose());
  }

  // Registered at once, so the effect below fills them from the first render.
  const unregisterItems = registerStatusItems();

  // Texts follow the active document, the cursor and the UI language.
  $effect(() => {
    const doc = docs.current;
    const at = cursor;
    const [position, indent, encoding, eol, language] = statusHandles;
    const visible = doc !== null;
    position!.update({
      visible: visible && at !== null,
      text: at
        ? at.selected > 0
          ? t("status.cursor.selected", { line: at.line, col: at.col, count: at.selected })
          : t("status.cursor", { line: at.line, col: at.col })
        : "",
      tooltip: t("status.cursor.title"),
    });
    indent!.update({
      visible,
      text: doc
        ? t(doc.indentation.useTabs ? "status.indent.tabs" : "status.indent.spaces", {
            size: doc.indentation.size,
          })
        : "",
      tooltip: t("status.indent.title"),
    });
    encoding!.update({
      visible,
      text: doc ? encodingStatus(doc.encoding, doc.bom) : "",
      tooltip: t("status.encoding.title"),
    });
    eol!.update({
      visible,
      text: doc ? t(`status.eol.${doc.eol}`) : "",
      tooltip: t("status.eol.title"),
      // A read-only document cannot change its line breaks.
      command: doc?.readOnly ? undefined : "workbench.action.editor.changeEOL",
    });
    language!.update({
      visible,
      text: t("status.language.plain"),
      tooltip: t("status.language.title"),
    });
  });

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
      "workbench.action.openLogsFolder": { run: () => openLogs(), when: () => logInfo !== null },
      "workbench.action.copyLogPath": { run: () => copyLogPath(), when: () => !!logInfo?.file },
      "workbench.action.addLogMarker": { run: () => openMarker(), when: () => !!logInfo?.file },
      // Tabs (m1-tabs-documents, THINK decision 6).
      "workbench.action.closeActiveEditor": {
        run: () => activeKey() !== null && closeTab(activeKey()!),
        when: () => activeKey() !== null,
      },
      "workbench.action.closeOtherEditors": {
        run: () => closeOthers(activeKey()!),
        when: () => activeKey() !== null && tabCount() > 1,
      },
      "workbench.action.closeAllEditors": { run: () => closeAll(), when: () => tabCount() > 0 },
      "workbench.action.nextEditor": { run: () => step(1), when: () => tabCount() > 1 },
      "workbench.action.previousEditor": { run: () => step(-1), when: () => tabCount() > 1 },
      "workbench.action.moveEditorLeft": {
        run: () => documents.moveBy(activeKey()!, -1),
        when: () => activeKey() !== null && tabCount() > 1,
      },
      "workbench.action.moveEditorRight": {
        run: () => documents.moveBy(activeKey()!, 1),
        when: () => activeKey() !== null && tabCount() > 1,
      },
      "workbench.action.keepEditor": {
        run: () => documents.pin(documents.current()!.id),
        when: () => documents.current()?.preview === true,
      },
      // Encoding and line breaks (m1-encoding-eol, THINK decision 6).
      "workbench.action.editor.changeEncoding": {
        run: () => changeEncoding(),
        when: () => documents.current() !== null && !pick,
      },
      "workbench.action.editor.changeEOL": {
        run: () => changeEol(),
        when: () => documents.current() !== null && !documents.current()!.readOnly && !pick,
      },
      // Status bar, Go to Line and indentation (m1-status-bar, THINK decisions 3-5).
      "workbench.action.gotoLine": {
        run: () => openGoto(),
        when: () => editor !== null && documents.current() !== null && !gotoOpen,
      },
      "workbench.action.editor.changeIndentation": {
        run: () => changeIndentation(),
        when: () => documents.current() !== null && !pick,
      },
      "editor.action.indentUsingSpaces": {
        run: () => pickIndentSize(false),
        when: () => documents.current() !== null && !pick,
      },
      "editor.action.indentUsingTabs": {
        run: () => pickIndentSize(true),
        when: () => documents.current() !== null && !pick,
      },
      "editor.action.detectIndentation": {
        run: () => detectIndent(),
        when: () => editor !== null && documents.current() !== null,
      },
      // Find and replace (m1-editing-essentials, THINK decision 6).
      "actions.find": {
        run: () => openFind(false),
        when: () => editor !== null && documents.current() !== null,
      },
      "editor.action.startFindReplaceAction": {
        run: () => openFind(true),
        when: () => editor !== null && documents.current() !== null,
      },
      "editor.action.nextMatchFindAction": {
        run: () => findStep(true),
        when: () => editor !== null && documents.current() !== null,
      },
      "editor.action.previousMatchFindAction": {
        run: () => findStep(false),
        when: () => editor !== null && documents.current() !== null,
      },
      "editor.action.replaceOne": {
        run: () => replaceFind(false),
        when: () => findOpen && findOptions.search !== "" && !findReadOnly(),
      },
      "editor.action.replaceAll": {
        run: () => replaceFind(true),
        when: () => findOpen && findOptions.search !== "" && !findReadOnly(),
      },
      toggleFindCaseSensitive: { run: () => toggleFind("caseSensitive"), when: () => findOpen },
      toggleFindWholeWord: { run: () => toggleFind("wholeWord"), when: () => findOpen },
      toggleFindRegex: { run: () => toggleFind("regexp"), when: () => findOpen },
      togglePreserveCase: {
        run: () => toggleFind("preserveCase"),
        when: () => findOpen && !findReadOnly(),
      },
      toggleFindInSelection: { run: () => toggleFind("inSelection"), when: () => findOpen },
      closeFindWidget: { run: () => closeFind(), when: () => findOpen },
      // Multi-cursor (m1-editing-essentials, THINK decision 5).
      "editor.action.insertCursorAbove": {
        run: () => withView((view) => insertCursor(view, false)),
        when: () => editor !== null && documents.current() !== null,
      },
      "editor.action.insertCursorBelow": {
        run: () => withView((view) => insertCursor(view, true)),
        when: () => editor !== null && documents.current() !== null,
      },
      "editor.action.addSelectionToNextFindMatch": {
        run: () => withView(addSelectionToNextFindMatch),
        when: () => editor !== null && documents.current() !== null,
      },
      "editor.action.selectHighlights": {
        run: () => withView(selectHighlights),
        when: () => editor !== null && documents.current() !== null,
      },
      "workbench.action.addRootFolder": { run: () => explorerCommand("addFolder") },
      "workbench.action.removeRootFolder": {
        run: () => explorerCommand("removeFolder"),
        when: () => workspace.state().folders.length > 0,
      },
      "workbench.action.openWorkspace": { run: () => explorerCommand("openWorkspace") },
      "workbench.action.saveWorkspaceAs": {
        run: () => explorerCommand("saveWorkspaceAs"),
        when: () => workspace.state().folders.length > 0,
      },
      "workbench.action.closeFolder": {
        run: () => workspace.close(),
        when: () => workspace.state().folders.length > 0 || workspace.state().file !== null,
      },
      "workbench.files.action.refreshFilesExplorer": {
        run: () => explorerCommand("refresh"),
        when: () => workspace.state().folders.length > 0,
      },
      "workbench.files.action.collapseExplorerFolders": {
        run: () => explorerCommand("collapseAll"),
        when: () => workspace.state().folders.length > 0,
      },
    };
    const stops = Object.entries(handlers).map(([id, handler]) =>
      commands.register({ id, ...COMMANDS[id as CommandId], ...handler }),
    );
    return () => stops.forEach((stop) => stop());
  }

  function onkeydown(event: KeyboardEvent) {
    const command = commandForEvent(event, bindings);
    // Esc in the editor closes the find box, as in VS Code.
    // (CodeMirror marks Esc as handled for its Tab focus mode, so defaultPrevented is not checked.)
    if (!command && event.key === "Escape" && findOpen) {
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest(".cm-editor")) closeFind();
      return;
    }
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
    logAccess
      .info()
      .then((result) => (logInfo = result))
      .catch(() => (logInfo = null));
    window.addEventListener("keydown", onkeydown);
    afterNextPaint(() => reportReady("workbench.ready"));
    // The tree follows the workspace's folders; a single folder opens expanded, as in VS Code.
    const stopWorkspace = workspace.subscribe((state) => {
      tree.setRoots(state.folders, workspace.folderName);
      const only = state.folders.length === 1 ? state.folders[0]! : null;
      if (only?.exists && tree.state().nodes.get(only.path)?.children === null) {
        void tree.expand(only.path);
      }
    });
    // A settings store given here (tests) drives the hidden-files option directly.
    const stopHidden = settings?.onChange("explorer.showHiddenFiles", setShowHidden);
    if (settings) setShowHidden(settings.get("explorer.showHiddenFiles"));
    return () => {
      stopWorkspace();
      stopHidden?.();
      observer?.disconnect();
      window.removeEventListener("resize", measure);
      window.removeEventListener("keydown", onkeydown);
      unregister();
      unregisterItems();
      clearTimeout(messageTimer);
      clearTimeout(findLogTimer);
      clearTimeout(findStatusTimer);
      clearTimeout(findInputTimer);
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
      settingsActive={docs.active === "settings"}
      {settingsTitle}
      onsettings={() => openSettings()}
    />
    {#if current.sidebarVisible}
      <Sidebar view={current.activeView} width={current.sidebarWidth}>
        {#snippet explorer()}
          <Explorer
            {workspace}
            {tree}
            showHidden={explorerOptions.showHidden}
            onopen={(path, preview) => void openFromExplorer(path, preview)}
            oncommand={(id, path) => void explorerCommand(id, path)}
          />
        {/snippet}
      </Sidebar>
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
        onactivate={activate}
        onclose={(key) => void closeTab(key)}
        onpin={(id) => documents.pin(id)}
        oncloseothers={(key) => void closeOthers(key)}
        oncloseall={() => void closeAll()}
        onmove={(key, index) => documents.move(key, index)}
      >
        {#snippet findBox()}
          {#if findOpen && docs.current}
            <FindWidget
              bind:options={findOptions}
              bind:showReplace={findReplace}
              inSelection={findInSelection}
              count={findStatus.count}
              error={findStatus.error}
              readOnly={docs.current.readOnly}
              focusRequest={findFocus}
              keys={(id) => commandLabel(id, bindings, mac) ?? ""}
              onsearch={onFindInput}
              ontoggle={toggleFind}
              onnext={() => findStep(true)}
              onprevious={() => findStep(false)}
              onreplace={() => replaceFind(false)}
              onreplaceall={() => replaceFind(true)}
              onclose={closeFind}
            />
          {/if}
        {/snippet}
        {#snippet settingsPanel()}
          {#if settingsStore}
            {#key settingsView}
              <SettingsView
                store={settingsStore}
                canOpenFile={info !== null}
                onopenfile={() => void openSettingsFile()}
                initialQuery={settingsQuery}
              />
            {/key}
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
    items={$statusItems}
    onitem={(id) => statusItems.click(id, (command, source) => commands.run(command, source))}
    sidebarVisible={current.sidebarVisible}
    panelVisible={current.panelVisible}
    {sidebarTitle}
    {panelTitle}
    ontogglesidebar={() => actions.toggle("sidebar", "button")}
    ontogglepanel={() => actions.toggle("panel", "button")}
    bind:localeError
    {message}
    ondismissmessage={() => {
      clearTimeout(messageTimer);
      message = null;
    }}
    fullLog={logInfo?.captureContent === true && logInfo.file !== null}
    onfulllog={() => openSettings("log")}
    onswitchlocale={async () => {
      await commands.run("workbench.action.switchLanguage", "button");
      return localeError;
    }}
  />
  {#if gotoOpen}
    <InputBox
      label={t("goto.label")}
      prompt={gotoText}
      error={gotoError}
      onsubmit={submitGoto}
      oncancel={closeGoto}
    />
  {/if}
  {#if markerOpen}
    <InputBox
      label={t("marker.label")}
      prompt={t("marker.prompt")}
      maxLength={MAX_MARKER_LENGTH}
      onsubmit={addMarker}
      oncancel={closeMarker}
    />
  {/if}
  {#if pick}
    <!-- A new pick (the encoding after the action) starts with an empty box. -->
    {#key pick}
      <QuickPick
        title={pick.title}
        items={pick.items}
        activeId={pick.activeId}
        onpick={pick.onpick}
        oncancel={() => {
          cancelPick();
          closePick();
        }}
      />
    {/key}
  {/if}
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
