<script lang="ts">
  // The workbench shell: activity bar, side bar, editor area, panel and status bar,
  // with two splitters. Layout state lives in the layout store (single source of truth).
  import { onMount, tick, untrack } from "svelte";
  import { t } from "../lib/i18n";
  import type { AppInfo } from "../lib/ipc/types";
  import ActivityBar from "./ActivityBar.svelte";
  import EditorArea from "../lib/editor/EditorArea.svelte";
  import SettingsView from "./SettingsView.svelte";
  import SyntaxColorsView from "./SyntaxColorsView.svelte";
  import {
    activePaletteController,
    SYNTAX_PALETTE_SETTING,
  } from "./style/syntax-palette-controller";
  import { highlightKey } from "../lib/editor/highlight";
  import CommandPalette from "./CommandPalette.svelte";
  import InputBox from "./InputBox.svelte";
  import QuickPick, { type QuickPickItem } from "./QuickPick.svelte";
  import QuestionDialog, { type QuestionButton } from "./QuestionDialog.svelte";
  import {
    discardAndClose,
    onCloseRequested,
    questionSupport,
    setSaveAsker,
  } from "../lib/ipc/questions";
  import { confirmSave } from "../lib/ipc/files";
  import ZenityPrompt from "./ZenityPrompt.svelte";
  import {
    createNativeCheck,
    ZENITY_SETTING,
    type InstallActions,
    type InstallOutcome,
  } from "./questions";
  import type { DiscardPrompt, SaveChoice } from "../lib/ipc/types";
  import { encodingStatus } from "../lib/editor/encodings";
  import { listEncodings } from "../lib/ipc/files";
  import {
    createStatusBarItems,
    type StatusBarItemHandle,
    type StatusBarItems,
  } from "../lib/statusbar/items";
  import { gotoPrompt, parseGotoLine } from "../lib/editor/goto";
  import FindWidget from "../lib/editor/FindWidget.svelte";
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
  import type { Encoding } from "../lib/ipc/types";
  import { MAX_MARKER_LENGTH } from "../lib/commands/log-access";
  import { getLogInfo, openLogsFolder } from "../lib/ipc/log";
  import type { LogInfo } from "../lib/ipc/types";
  import Panel from "./Panel.svelte";
  import TerminalsView from "../lib/terminal/TerminalsView.svelte";
  import TerminalTabs from "../lib/terminal/TerminalTabs.svelte";
  import { terminalCommands, terminalTabCommands } from "../lib/terminal/commands";
  import { isOffInTerminal } from "../lib/terminal/keys";
  import { createTerminals } from "../lib/terminal/terminals";
  import { activeRoot } from "../lib/terminal/root";
  import OutlineView from "../lib/outline/OutlineView.svelte";
  import { OutlineController, jumpTo } from "../lib/outline/controller";
  import { outlineCommands } from "../lib/outline/commands";
  import { outlineOptions, setFollowCursor } from "../lib/outline/options.svelte";
  import EpochView from "../lib/epoch/EpochView.svelte";
  import { epochCommands } from "../lib/epoch/commands";
  import { COLOR_TEXT_SETTING, setColorText } from "../lib/terminal/options.svelte";
  import Sidebar from "./Sidebar.svelte";
  import Explorer from "../lib/explorer/Explorer.svelte";
  import { explorer as appExplorer, type ExplorerTree } from "../lib/explorer/tree";
  import {
    COLOR_NAMES_SETTING,
    explorerOptions,
    setColorNames,
    setShowHidden,
  } from "../lib/explorer/options.svelte";
  import { setWatchExclude, startWatchSync, WATCH_EXCLUDE_SETTING } from "./watch";
  import { workspace as appWorkspace, type WorkspaceStore } from "../lib/workspace/workspace";
  import Splitter from "./Splitter.svelte";
  import StatusBar from "../lib/statusbar/StatusBar.svelte";
  import { UNBOUNDED, panelBounds, sidebarBounds, type Container } from "./layout/model";
  import { createLayoutActions, type LogFn } from "./layout/actions";
  import type { CommandId } from "../lib/commands/catalog";
  import { bindingsFor, commandForEvent, commandLabel } from "../lib/commands/keymap";
  import {
    createCommandRegistry,
    type CommandRegistry,
    type CommandSource,
  } from "../lib/commands/registry";
  import { switchLocale } from "../lib/i18n/switch";
  import { activeSettingsStore } from "../lib/settings/app";
  import type { SettingsStore } from "../lib/settings/store";
  import { layout as appLayout, type LayoutStore } from "./layout/store";
  import type { SessionKeeper } from "./session.svelte";
  import { logContent, logEvent, type ContentKind } from "../lib/log";
  import {
    documents as appDocuments,
    isUntitled,
    type DocumentsStore,
  } from "../lib/editor/documents";
  import { createEditBatcher, type Cursor } from "../lib/editor/editor";
  import type { EditorApi } from "../lib/editor/CodeEditor.svelte";
  import type { ViewUpdate } from "@codemirror/view";
  import { isMacPlatform } from "./platform";
  import TitleBar from "./TitleBar.svelte";
  import {
    titleBarNext as appTitleBarNext,
    titleBarStyle as appTitleBarStyle,
    type TitleBarStyle,
  } from "./title-bar-style";
  import type { Readable } from "svelte/store";
  import { APP_TITLE } from "../lib/app-info";
  import { windowControls as tauriWindow, type WindowControls } from "../lib/ipc/window";
  import { afterNextPaint, reportReady } from "../lib/ready-events";
  import { registerHandlers, type WorkbenchContext } from "./commands/context";
  import { SHOW_COMMANDS, layoutCommands } from "./commands/layout";
  import { createFileActions, fileCommands } from "./commands/files";
  import { preferenceCommands } from "./commands/preferences";
  import { createClearLearning, languageCommands } from "./commands/languages";
  import { createChangeLanguageMode } from "./commands/language-mode";
  import { createSelectTheme, themeChoices, themeCommands } from "./commands/theme";
  import { activeThemeController, SCHEME_SETTING, THEME_SETTING } from "./style/scheme";
  import type { ThemeFamily } from "./style/bundled-themes";
  import { loadUserThemes } from "./style/user-themes";
  import { languageById, languages, learning, PLAIN_TEXT } from "../lib/languages";
  import {
    createNeverList,
    createSaveFormat,
    SAVE_FORMAT_FILE,
    SAVE_FORMAT_SETTING,
    saveFormatCommands,
    suggestSaveFormat,
  } from "../lib/editor/save-format";
  import { readSettings, writeSettings } from "../lib/ipc/app";
  import { createLogActions, logCommands } from "./commands/logs";
  import { createTabActions, tabCommands } from "../lib/editor/tab-commands";
  import { createEncodingActions, encodingCommands } from "./commands/encoding";
  import { createIndentationActions, indentationCommands } from "./commands/indentation";
  import { findCommands, type FindOption } from "../lib/editor/find-commands";
  import { suggestCommands } from "../lib/editor/completion";
  import { selectionCommands } from "./commands/selection";
  import { convertCommands, createConvertActions } from "./commands/convert";
  import { editorMenuItems } from "./commands/editor-menu";
  import ContextMenu from "../lib/ui/ContextMenu.svelte";
  import { createExplorerActions, explorerAndWorkspaceCommands } from "./commands/explorer";

  interface Props {
    info: AppInfo | null;
    error: string | null;
    /** Settles once the command line's folders and files are open (App); the terminal waits for
     * it, so it starts in their folder. */
    startup?: Promise<unknown>;
    /** Done when the layout remembered for the open project is shown (m1-layout-persistence). */
    layoutShown?: () => Promise<void>;
    /** What is remembered of the last use (m1-remember-session); tests may leave it out. */
    session?: Pick<SessionKeeper, "takeTerminals" | "followTerminals"> | null;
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
    /** The window's own controls for the title bar (m1-title-bar); Tauri's when not given. */
    windowControls?: WindowControls;
    /** `native` hides the app's bar (window.titleBarStyle); the app's setting when not given. */
    titleBarStyle?: Readable<TitleBarStyle>;
    /** The title bar of the next start, when the setting changed (m1-title-bar, THINK 13). */
    titleBarNext?: Readable<TitleBarStyle | null>;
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
    windowControls = tauriWindow,
    titleBarStyle = appTitleBarStyle,
    titleBarNext = appTitleBarNext,
    startup = Promise.resolve(),
    layoutShown = async () => undefined,
    session = null,
  }: Props = $props();
  const customTitleBar = $derived($titleBarStyle === "custom");
  // A changed title bar applies at the next start: said once per change.
  $effect(() => {
    if ($titleBarNext !== null) untrack(() => say(t("titleBar.nextStart")));
  });

  // The title bar drawn by the app (m1-title-bar, THINK decisions 2, 4 and 7): the window's
  // maximized and focused state, and the buttons, logged as window.control.
  let maximized = $state(false);
  let focused = $state(true);
  $effect(() => {
    const controls = windowControls;
    let alive = true;
    const unlisten: (() => void)[] = [];
    const refresh = () =>
      void controls.isMaximized().then((value) => {
        if (alive) maximized = value;
      });
    refresh();
    void controls.onResized(refresh).then((off) => (alive ? unlisten.push(off) : off()));
    void controls
      .onFocusChanged((value) => (focused = value))
      .then((off) => (alive ? unlisten.push(off) : off()));
    return () => {
      alive = false;
      for (const off of unlisten) off();
    };
  });
  function windowAction(action: "minimize" | "maximize" | "restore" | "close") {
    log("window.control", { action });
    if (action === "minimize") void windowControls.minimize();
    else if (action === "close") void windowControls.close();
    else void windowControls.toggleMaximize();
  }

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
  // What the empty explorer and Welcome offer, each with its key (m1-remember-session, THINK 17 and
  // the owner's check).
  const startItems = $derived.by(() => {
    const item = (id: CommandId, label: string, run = () => void commands.run(id, "button")) => ({
      id,
      label,
      keys: keys(id),
      run,
    });
    return [
      item("workbench.action.files.openFolder", t("explorer.openFolder"), () => {
        void openFolderInView();
      }),
      item("workbench.action.files.openFile", t("explorer.start.openFile")),
      item("workbench.action.files.newUntitledFile", t("explorer.start.newFile")),
      item(SHOW_COMMANDS, t("explorer.start.commands")),
    ];
  });
  /** From Welcome the explorer may be out of sight: it shows the folder, or why it did not open. */
  async function openFolderInView() {
    if ((await workspace.openFolder()) === "cancelled") return;
    // After the layout remembered for that folder, which may have it hidden.
    await layoutShown().catch(() => undefined);
    actions.showView("explorer", "button");
  }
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
  // The batch belongs to one file: a change in another document hands the batch over first. An
  // untitled document, which has no path, goes by its name (m1-untitled-files).
  let editsSource = "";
  const edits = createEditBatcher((changes) => {
    void content("edit", editsSource, JSON.stringify(changes));
  });

  function onchange(update: ViewUpdate) {
    const doc = documents.current();
    const source = doc?.path || doc?.name || "";
    if (source !== editsSource) {
      edits.flush();
      editsSource = source;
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

  // The themes to choose from in Settings, the user's read again each time it opens.
  let families = $state.raw<readonly ThemeFamily[]>([]);
  async function listThemes() {
    const themes = activeThemeController();
    if (!themes) return;
    families = themes.families();
    await loadUserThemes(themes);
    families = themes.families();
  }

  function openSettings(query?: string) {
    void listThemes();
    settingsStore = settings ?? activeSettingsStore();
    if (query !== undefined) {
      settingsQuery = query;
      settingsView++;
    }
    documents.showSpecial("settings");
  }

  // The Syntax Colors tab (m1-syntax-palettes): the app's palette and theme controllers.
  const syntaxLanguages = languages
    .filter((l) => highlightKey(l) !== null)
    .map((l) => ({ id: l.id, name: l.name }))
    .sort((a, b) => a.name.localeCompare(b.name));
  let syntaxActive = $state("");
  function openSyntaxColors() {
    settingsStore = settings ?? activeSettingsStore();
    syntaxActive = String(settingsStore?.get(SYNTAX_PALETTE_SETTING) ?? "");
    documents.showSpecial("syntaxColors");
  }
  /** Light/Dark in the Syntax Colors tab is the app's Color scheme (CR-002, THINK r4 23). */
  async function saveScheme(scheme: "light" | "dark") {
    const store = settings ?? activeSettingsStore();
    if (!store) throw new Error("no settings");
    await store.update(SCHEME_SETTING, scheme);
  }
  async function usePalette(id: string) {
    const store = settings ?? activeSettingsStore();
    try {
      await store?.update(SYNTAX_PALETTE_SETTING, id);
      syntaxActive = id;
    } catch {
      say(t("syntaxColors.useFailed"), true);
    }
  }

  // What the command modules need from the workbench (src/app/commands/context.ts).
  const ctx: WorkbenchContext = {
    get documents() {
      return documents;
    },
    get workspace() {
      return workspace;
    },
    get tree() {
      return tree;
    },
    get log() {
      return log;
    },
    editor: () => editor,
    info: () => info,
    settings: () => settings,
    flushEdits: () => edits.flush(),
    say: (text, warning) => say(text, warning),
    show: (text) => {
      clearTimeout(messageTimer);
      message = { text, warning: false };
    },
    quickPick: (title, items, activeId, onactive) => quickPick(title, items, activeId, onactive),
    closePick: () => closePick(),
    pickOpen: () => pick !== null,
    logInfo: () => logInfo,
    get logAccess() {
      return logAccess;
    },
    get encodings() {
      return encodings;
    },
  };
  const tabs = createTabActions(ctx);
  const { activate, closeTab, closeOthers, closeAll } = tabs;
  // Suggest save format (m1-suggest-save-format, THINK decisions 1-5).
  const neverList = createNeverList(
    {
      read: () => readSettings(SAVE_FORMAT_FILE),
      write: (json) => writeSettings(json, SAVE_FORMAT_FILE),
    },
    (error) => void log("saveFormat.never", { action: "writeFailed", error: String(error) }),
  );
  const docById = (id: number) => {
    for (const tab of docs.tabs) if (tab.kind === "document" && tab.doc.id === id) return tab.doc;
    return null;
  };
  const saveFormat = createSaveFormat({
    document: (id) => {
      const doc = docById(id);
      return doc
        ? {
            id: doc.id,
            path: doc.path,
            name: doc.name,
            language: languageById(doc.language),
            languageBy: doc.languageBy,
            languageOverride: doc.languageOverride,
            large: doc.large !== null,
            readOnly: doc.readOnly,
          }
        : null;
    },
    never: neverList,
    rename: (id, newName, replace) => documents.renameDocument(id, newName, replace),
    confirmReplace: async (newName) =>
      (await askInApp(
        t("saveFormat.replace.title"),
        t("saveFormat.replace.message", { name: newName }),
        [
          { id: "replace", label: t("saveFormat.replace.replace") },
          { id: "cancel", label: t("saveFormat.cancel") },
        ],
        "cancel",
      )) === "replace",
    log: (name, fields) => void log(name, fields),
  });
  $effect(() => {
    const id = docs.current?.id ?? null;
    void docs.current?.name;
    void docs.current?.language;
    untrack(() => saveFormat.refresh(id));
  });
  const files = createFileActions(ctx, saveFormat);
  const { openSettingsFile } = files;
  const explorer = createExplorerActions(ctx, () => actions.showView("explorer", "palette"));
  const { openFromExplorer, explorerCommand, creation: explorerCreation } = explorer;
  const logs = createLogActions(ctx);
  const encoding = createEncodingActions(ctx);
  const indent = createIndentationActions(ctx);
  const conversions = createConvertActions(ctx, { ask: askInApp });
  /** The menu of the editor's text, when it is open. */
  let editorMenu = $state<{ x: number; y: number; tab: unknown } | null>(null);
  // Its entries are those of one document: a shortcut that shows another tab closes it.
  $effect(() => {
    if (editorMenu && editorMenu.tab !== docs.active) editorMenu = null;
  });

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
    logs.addMarker(raw);
  }

  // Quick picks (m1-encoding-eol, THINK decision 6): one at a time; Esc gives the focus back.
  let pick = $state<{
    title: string;
    items: QuickPickItem[];
    activeId?: string;
    onpick: (id: string) => void;
    onactive?: (id: string) => void;
  } | null>(null);
  let pickFocus: HTMLElement | null = null;

  /** Shows a quick pick; resolves to the picked id, or null when cancelled. */
  function quickPick(
    title: string,
    items: QuickPickItem[],
    activeId?: string,
    onactive?: (id: string) => void,
  ) {
    if (!pick) {
      pickFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    }
    return new Promise<string | null>((resolve) => {
      pick = { title, items, activeId, onpick: (id) => resolve(id), onactive };
      cancelPick = () => resolve(null);
    });
  }
  let cancelPick = () => {};

  function closePick() {
    pick = null;
    pickFocus?.focus();
    pickFocus = null;
  }

  // Questions inside the app (xdg-portal-dialogs, THINK decision 3): where the OS cannot ask them
  // (Linux without zenity, AppInfo.nativeQuestions false), Save / Don't Save / Cancel is asked
  // here, with the texts the OS's question would show. The focus goes back when it is answered.
  let question = $state<{
    title: string;
    message: string;
    buttons: QuestionButton[];
    cancelId: string;
    onanswer: (id: string) => void;
  } | null>(null);

  // The install question for zenity (THINK decisions 6-8), before an in-app question.
  let install = $state<{
    actions: InstallActions;
    onclose: (outcome: InstallOutcome) => void;
  } | null>(null);

  function showInstall(actions: InstallActions): Promise<InstallOutcome> {
    const focus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    return new Promise((resolve) => {
      install = {
        actions,
        onclose: (outcome) => {
          install = null;
          focus?.focus();
          resolve(outcome);
        },
      };
    });
  }

  const nativeNow = createNativeCheck({
    support: questionSupport,
    setting: () => (settings ?? activeSettingsStore())?.get(ZENITY_SETTING) ?? "ask",
    decline: async () => {
      await (settings ?? activeSettingsStore())?.update(ZENITY_SETTING, "declined");
    },
    copy: (text) => navigator.clipboard.writeText(text),
    log: (name, fields) => void log(name, fields),
    showInstall,
  });

  function askInApp(
    title: string,
    message: string,
    buttons: QuestionButton[],
    cancelId: string,
  ): Promise<string> {
    // One question at a time: the open one is cancelled, and gives the focus back first.
    question?.onanswer(question.cancelId);
    const focus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    return new Promise((resolve) => {
      question = {
        title,
        message,
        buttons,
        cancelId,
        onanswer: (id) => {
          question = null;
          focus?.focus();
          resolve(id);
        },
      };
    });
  }

  $effect(() => {
    if (!info || info.nativeQuestions) return;
    setSaveAsker(async (prompt) =>
      (await nativeNow())
        ? confirmSave(prompt)
        : (askInApp(
            prompt.title,
            prompt.message,
            [
              { id: "save", label: prompt.save },
              { id: "discard", label: prompt.discard },
              { id: "cancel", label: prompt.cancel },
            ],
            "cancel",
          ) as Promise<SaveChoice>),
    );
    return () => setSaveAsker(null);
  });

  // The window close with unsaved changes where the OS cannot ask (THINK decision 3): Rust keeps
  // the window open and sends the texts; the install question, then Discard / Cancel here.
  let closing = false;
  async function askClose(prompt: DiscardPrompt) {
    if (closing) return;
    closing = true;
    try {
      await nativeNow();
      const answer = await askInApp(
        prompt.title,
        prompt.message,
        [
          { id: "discard", label: prompt.discard },
          { id: "cancel", label: prompt.cancel },
        ],
        "cancel",
      );
      if (answer === "discard") await discardAndClose();
      else void log("app.closeGuard", { choice: "cancel", question: "inApp" });
    } catch {
      // The window stays open; closing it again asks again.
    } finally {
      closing = false;
    }
  }

  onMount(() => {
    let stop: (() => void) | null = null;
    let gone = false;
    onCloseRequested((prompt) => void askClose(prompt))
      .then((unlisten) => (gone ? unlisten() : (stop = unlisten)))
      .catch(() => undefined);
    return () => {
      gone = true;
      stop?.();
    };
  });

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

  function toggleFind(option: FindOption) {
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
    // The detected language's name (m1-language-registry); Linguist's names are not translated,
    // plain text is.
    const lang = doc ? languageById(doc.language) : undefined;
    language!.update({
      visible,
      text: !lang || lang.id === PLAIN_TEXT ? t("status.language.plain") : lang.name,
      tooltip: t("status.language.title", {
        how: t(`status.language.by.${doc?.languageBy ?? "plain"}`),
      }),
      // Change Language Mode (m1-language-picker).
      command: doc ? "workbench.action.editor.changeLanguageMode" : undefined,
    });
  });

  // Command palette (m1-command-palette, THINK decision 6): gives the focus back when it closes.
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

  // The handlers live in src/app/commands, one module per area (A4, THINK decision 5); the
  // workbench gives them its context, and keeps the state its views are bound to.
  // The terminal (m1-terminal-panel, THINK decision 3): started the first time the panel shows
  // the Terminal tab, in the active root, and kept mounted (its shell running) while the panel is
  // hidden or shows Output. More can be opened, each in its tab (CR-001, THINK r3 2-4).
  const terminals = createTerminals((remembered) => {
    const { folders } = workspace.state();
    const open = folders.some((folder) => folder.exists && folder.path === remembered);
    return open ? remembered : terminalFolder();
  });
  const terminalOpened = $derived($terminals.list.length > 0);
  let terminalFocus = $state(false);
  let terminalsView: ReturnType<typeof TerminalsView> | undefined = $state();
  let terminalTabs: ReturnType<typeof TerminalTabs> | undefined = $state();
  // Not before the first paint (xterm and the shell stay out of the start: startup budget) and the
  // command line's folders and files (the working folder is theirs), even when the panel opens on
  // the Terminal tab.
  let painted = $state(false);

  $effect(() => {
    if (!painted || terminalOpened) return;
    if (!current.panelVisible || current.activePanelTab !== "terminal") return;
    untrack(() => {
      if (!restoreTerminals()) terminals.open(terminalFolder());
    });
  });

  /**
   * The terminals of the last time, when the first one is asked for (m1-remember-session, THINK
   * 9-12): a folder that is not of the open project is the one a new terminal gets. With `another`
   * one more is about to open, and none of them is shown. False: there are none.
   */
  function restoreTerminals(another = false): boolean {
    const saved = terminalOpened ? null : session?.takeTerminals();
    if (!saved) return false;
    terminals.restore(saved.tabs, another ? null : saved.active);
    return true;
  }

  const terminalFolder = () => activeRoot(workspace.state().folders, documents.current()?.path);

  function showTerminal(): void {
    terminalFocus = true;
    actions.selectPanelTab("terminal");
    void tick().then(() => terminalsView?.active()?.focus());
  }

  /**
   * The folder of a new terminal (CR-001, THINK r3 5): asked when the workspace has several, the
   * active file's first. Null: cancelled.
   */
  async function pickTerminalFolder(): Promise<{ cwd: string | undefined } | null> {
    const folders = workspace.state().folders.filter((folder) => folder.exists);
    const active = terminalFolder();
    if (folders.length < 2) return { cwd: active };
    if (pick) return null;
    const picked = await quickPick(
      t("terminal.folder"),
      folders
        .sort((a, b) => Number(b.path === active) - Number(a.path === active))
        .map((folder) => ({
          id: folder.path,
          label: workspace.folderName(folder),
          description: folder.path,
        })),
      active,
    );
    closePick();
    return picked === null ? null : { cwd: picked };
  }

  async function newTerminal(source: CommandSource): Promise<void> {
    // Not before the project and the terminals of the last time are known.
    await startup.catch(() => undefined);
    const folder = await pickTerminalFolder();
    if (!folder) return;
    restoreTerminals(true);
    terminals.open(folder.cwd);
    void log("terminal.new", { source, count: terminals.state().list.length });
    showTerminal();
  }

  function selectTerminal(key: number): void {
    terminals.activate(key);
    showTerminal();
  }

  /** The next or previous terminal; from inside the terminal also with one (nothing moves). */
  function stepTerminal(delta: 1 | -1): void {
    terminals.step(delta);
    showTerminal();
  }

  function renameActiveTerminal(): void {
    const key = terminals.state().active;
    if (key === null) return;
    actions.selectPanelTab("terminal");
    void tick().then(() => terminalTabs?.startRename(key));
  }

  /** Ends a terminal's shell and removes its tab; without terminals the panel hides. */
  function closeTerminal(key: number): void {
    const last = terminals.state().list.length === 1;
    const shown = current.panelVisible && current.activePanelTab === "terminal";
    // Hidden first: an empty Terminal tab on screen opens a new terminal.
    if (last && shown) actions.toggle("panel", "button");
    terminals.close(key);
    void log("terminal.close", { count: terminals.state().list.length });
    if (last) editor?.focus();
    else if (shown) void tick().then(() => terminalsView?.active()?.focus());
  }

  // The Outline view of the side bar (m1-outline-json-xml, THINK decisions 3 and 7): built from
  // the shown editor while the view is shown.
  let outlineView: ReturnType<typeof OutlineView> | undefined = $state();
  const outlineModel = new OutlineController(() => {
    const doc = documents.current();
    if (!editor || !doc || typeof docs.active !== "number") return null;
    return {
      key: doc.id,
      state: editor.view().state,
      language: doc.language,
      large: doc.large !== null,
    };
  });
  $effect(() => {
    outlineModel.setEnabled(current.sidebarVisible && current.activeView === "outline");
  });

  async function focusOutline(): Promise<void> {
    actions.showView("outline", "keyboard");
    await tick();
    await outlineView?.focus();
  }

  async function saveFollowCursor(on: boolean): Promise<void> {
    const store = settings ?? activeSettingsStore();
    try {
      await store?.update("outline.followCursor", on);
    } catch {
      setFollowCursor(on);
    }
  }

  function registerCommands(): () => void {
    return registerHandlers(commands, [
      outlineCommands({
        focusOutline: () => void focusOutline(),
        view: () =>
          current.sidebarVisible && current.activeView === "outline" ? (outlineView ?? null) : null,
        followCursor: () => outlineOptions.followCursor,
        setFollowCursor: (on) => void saveFollowCursor(on),
      }),
      epochCommands({
        open: () => {
          actions.selectPanelTab("epoch");
          void log("epoch.open", {});
        },
      }),
      layoutCommands(() => actions, openPalette),
      terminalCommands({
        terminalShown: () => current.panelVisible && current.activePanelTab === "terminal",
        showTerminal,
        hidePanel: () => {
          if (current.panelVisible) actions.toggle("panel", "keyboard");
        },
        terminal: () => terminalsView?.active() ?? null,
      }),
      terminalTabCommands({
        any: () => terminalOpened,
        openNew: newTerminal,
        closeActive: () => {
          const key = terminals.state().active;
          if (key !== null) closeTerminal(key);
        },
        renameActive: renameActiveTerminal,
        step: stepTerminal,
      }),
      fileCommands(files),
      saveFormatCommands({
        controller: saveFormat,
        never: neverList,
        active: () => {
          const doc = documents.current();
          return doc && !isUntitled(doc) ? { path: doc.path, name: doc.name } : null;
        },
        confirmResetAll: async (count) =>
          (await askInApp(
            t("saveFormat.resetAll.title"),
            t("saveFormat.resetAll.message", { n: String(count) }),
            [
              { id: "confirm", label: t("saveFormat.resetAll.confirm") },
              { id: "cancel", label: t("saveFormat.cancel") },
            ],
            "cancel",
          )) === "confirm",
        done: (what, value) =>
          say(
            what === "file"
              ? t("saveFormat.resetFile.done", { name: value })
              : t("saveFormat.resetAll.done", { n: value }),
          ),
      }),
      preferenceCommands(ctx, openSettings, files, runSwitchLanguage, openSyntaxColors),
      languageCommands(
        ctx,
        createClearLearning(ctx, learning, languageById),
        createChangeLanguageMode(ctx, { learning, languages, languageById }),
      ),
      themeCommands(
        ctx,
        createSelectTheme(ctx, activeThemeController, () =>
          loadUserThemes(activeThemeController()),
        ),
      ),
      logCommands(ctx, logs, openMarker),
      tabCommands(ctx, tabs),
      encodingCommands(ctx, encoding),
      selectionCommands(ctx, { open: openGoto, isOpen: () => gotoOpen }),
      indentationCommands(ctx, indent),
      suggestCommands(ctx),
      convertCommands(conversions),
      findCommands(ctx, {
        isOpen: () => findOpen,
        canReplace: () => findOpen && findOptions.search !== "" && !findReadOnly(),
        readOnly: findReadOnly,
        open: openFind,
        step: findStep,
        replace: replaceFind,
        toggle: toggleFind,
        close: closeFind,
      }),
      ...explorerAndWorkspaceCommands(ctx, explorer),
    ]);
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
    // A question is answered, and the menu closed, first: a command acts on what is under them.
    if (question || editorMenu) return;
    const target = event.target instanceof Element ? event.target : null;
    if (isOffInTerminal(command, mac) && target?.closest(".terminal, .terminal-tabs")) return;
    void commands.run(command, "keyboard");
  }

  const current = $derived($store);

  // The explorer makes room for Settings and Syntax Colors (m1-syntax-palettes CR-002, THINK r4
  // 24): it closes when one of them becomes the active tab, and opens again when a file tab (or
  // no tab) is active, if the workbench closed it. A toggle by the user in between wins: the
  // layout store tells the two apart.
  const isWide = (key: unknown) => key === "settings" || key === "syntaxColors";
  let shownBefore: unknown = null;
  $effect(() => {
    const shown = docs.active;
    untrack(() => {
      const closes = isWide(shown) && !isWide(shownBefore) && current.sidebarVisible;
      const opens = !isWide(shown) && isWide(shownBefore) && store.hiddenForTab();
      if (closes || opens) actions.toggle("sidebar", "tab");
      shownBefore = shown;
    });
  });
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
    const paint = new Promise<void>((resolve) =>
      afterNextPaint(() => {
        reportReady("workbench.ready");
        resolve();
      }),
    );
    void Promise.all([paint, startup.catch(() => undefined)]).then(() => {
      painted = true;
      // Debug builds' e2e check (THINK decision 4): the terminal is shown at start.
      if (info?.e2eTerminalInput) showTerminal();
    });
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
    const stopNames = settings?.onChange(COLOR_NAMES_SETTING, setColorNames);
    const stopFollow = settings?.onChange("outline.followCursor", setFollowCursor);
    const stopColorText = settings?.onChange(COLOR_TEXT_SETTING, setColorText);
    // The save-format setting: from the app (App.svelte) or a settings store given here (tests).
    const stopSuggest = suggestSaveFormat.subscribe((on) => saveFormat.setEnabled(on));
    const stopSuggestSetting = settings?.onChange(SAVE_FORMAT_SETTING, (on) =>
      suggestSaveFormat.set(on === true),
    );
    if (settings) suggestSaveFormat.set(settings.get(SAVE_FORMAT_SETTING) === true);
    if (settings) setFollowCursor(settings.get("outline.followCursor"));
    if (settings) setColorText(settings.get(COLOR_TEXT_SETTING));
    if (settings) setShowHidden(settings.get("explorer.showHiddenFiles"));
    if (settings) setColorNames(settings.get(COLOR_NAMES_SETTING));
    // File watching (m1-file-watching): Rust watches the open folders and files.
    const stopExclude = settings?.onChange(WATCH_EXCLUDE_SETTING, setWatchExclude);
    if (settings) setWatchExclude(settings.get(WATCH_EXCLUDE_SETTING));
    const stopSession = session?.followTerminals(terminals);
    const stopWatch = startWatchSync({
      workspace,
      documents,
      tree,
      onBatch: (batch) => documents.filesChanged(batch.changes, batch.rescan),
    });
    return () => {
      stopWorkspace();
      stopHidden?.();
      stopNames?.();
      stopFollow?.();
      stopColorText?.();
      stopSuggest();
      stopSuggestSetting?.();
      outlineModel.dispose();
      stopExclude?.();
      stopWatch();
      stopSession?.();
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

<div class="workbench" class:framed={customTitleBar && !mac && !maximized}>
  {#if customTitleBar}
    <TitleBar
      title={APP_TITLE}
      {mac}
      {maximized}
      {focused}
      onminimize={() => windowAction("minimize")}
      ontogglemaximize={() => windowAction(maximized ? "restore" : "maximize")}
      onclose={() => windowAction("close")}
    />
  {/if}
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
            creation={explorerCreation}
            showHidden={explorerOptions.showHidden}
            colorNames={explorerOptions.colorNames}
            icons={explorerOptions.icons}
            start={startItems}
            onopen={(path, preview) => void openFromExplorer(path, preview)}
            oncommand={(id, path) => void explorerCommand(id, path)}
          />
        {/snippet}
        {#snippet outline()}
          <OutlineView
            bind:this={outlineView}
            snapshot={$outlineModel}
            followCursor={outlineOptions.followCursor}
            onjump={(node, focus) => {
              const view = editor?.view();
              if (view) jumpTo(view, node, focus);
            }}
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
        start={startItems}
        newKeys={keys("workbench.action.files.newUntitledFile")}
        onnew={() => void commands.run("workbench.action.files.newUntitledFile", "button")}
        ondismiss={() => documents.dismissError()}
        onchange={(update) => {
          onchange(update);
          outlineModel.changed();
        }}
        oncursor={(c) => {
          cursor = c;
          outlineModel.cursor();
        }}
        onready={(api) => {
          editor = api;
          outlineModel.changed();
        }}
        onmenu={(x, y) => (editorMenu = { x, y, tab: docs.active })}
        {mac}
        onactivate={activate}
        onclose={(key) => void closeTab(key)}
        onpin={(id) => documents.pin(id)}
        oncloseothers={(key) => void closeOthers(key)}
        oncloseall={() => void closeAll()}
        onmove={(key, index) => documents.move(key, index)}
        onreload={(id) => void documents.reload(id)}
        saveFormat={$saveFormat}
        onsaveformat={(action) => {
          if (action === "rename") void saveFormat.renameNow();
          else if (action === "keep") saveFormat.keep();
          else if (action === "never") void saveFormat.never();
          else void saveFormat.undo();
        }}
        onkeep={(id) => documents.keepMine(id)}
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
                choices={{ [THEME_SETTING]: themeChoices(families) }}
                canOpenFile={info !== null}
                onopenfile={() => void openSettingsFile()}
                initialQuery={settingsQuery}
                onsyntaxcolors={openSyntaxColors}
              />
            {/key}
          {/if}
        {/snippet}
        {#snippet syntaxColorsPanel()}
          {@const palettes = activePaletteController()}
          {@const themeController = activeThemeController()}
          {#if palettes && themeController}
            <SyntaxColorsView
              controller={palettes}
              theme={themeController}
              languages={syntaxLanguages}
              active={syntaxActive}
              onuse={usePalette}
              onscheme={saveScheme}
            />
          {:else}
            <p class="unavailable">{t("syntaxColors.unavailable")}</p>
          {/if}
        {/snippet}
      </EditorArea>
      {#snippet terminalSnippet()}
        <TerminalsView
          bind:this={terminalsView}
          {terminals}
          {mac}
          {bindings}
          autofocus={terminalFocus}
          onstep={stepTerminal}
          e2eInput={info?.e2eTerminalInput}
        />
      {/snippet}
      {#snippet epochSnippet()}
        <EpochView
          active={current.panelVisible && current.activePanelTab === "epoch"}
          copy={(text) => navigator.clipboard.writeText(text)}
          say={(text, error) => say(text, error)}
          pickZone={async (zones, current) => {
            const picked = await quickPick(
              t("epoch.zone"),
              zones.map((zone) => ({ id: zone, label: zone })),
              current,
            );
            closePick();
            return picked;
          }}
        />
      {/snippet}
      {#snippet terminalTabsSnippet()}
        <TerminalTabs
          bind:this={terminalTabs}
          terminals={$terminals}
          newKeys={keys("workbench.action.terminal.new")}
          onselect={selectTerminal}
          onclose={closeTerminal}
          onrename={(key, name) => {
            terminals.rename(key, name);
            void log("terminal.rename", {});
          }}
          onnew={() => void commands.run("workbench.action.terminal.new", "button")}
        />
      {/snippet}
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
      {/if}
      {#if current.panelVisible || terminalOpened}
        <Panel
          tab={current.activePanelTab}
          height={current.panelHeight}
          toggleTitle={panelTitle}
          hidden={!current.panelVisible}
          terminal={terminalOpened ? terminalSnippet : undefined}
          terminalTabs={terminalOpened ? terminalTabsSnippet : undefined}
          epoch={epochSnippet}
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
  {#if install}
    <ZenityPrompt actions={install.actions} onclose={install.onclose} />
  {/if}
  {#if editorMenu}
    <ContextMenu
      label={t("editor.menu")}
      items={editorMenuItems(ctx, commands, mac)}
      x={editorMenu.x}
      y={editorMenu.y}
      onclose={() => {
        editorMenu = null;
        editor?.focus();
      }}
    />
  {/if}
  {#if question}
    {#key question}
      <QuestionDialog
        title={question.title}
        message={question.message}
        buttons={question.buttons}
        cancelId={question.cancelId}
        onanswer={question.onanswer}
      />
    {/key}
  {/if}
  {#if pick}
    <!-- A new pick (the encoding after the action) starts with an empty box. -->
    {#key pick}
      <QuickPick
        title={pick.title}
        items={pick.items}
        activeId={pick.activeId}
        onpick={pick.onpick}
        onactive={pick.onactive}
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
  /* Without the system's decorations the window has no edge of its own (m1-title-bar, THINK 4). */
  .workbench.framed {
    box-sizing: border-box;
    border: 1px solid var(--wb-border);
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
