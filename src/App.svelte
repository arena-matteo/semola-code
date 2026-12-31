<script lang="ts">
  import { onMount } from "svelte";
  import Workbench from "./app/Workbench.svelte";
  import {
    SCHEME_SETTING,
    THEME_SETTING,
    createSchemeController,
    setActiveThemeController,
  } from "./app/style/scheme";
  import { loadUserThemes } from "./app/style/user-themes";
  import {
    createPaletteController,
    setActivePaletteController,
    SYNTAX_PALETTE_SETTING,
  } from "./app/style/syntax-palette-controller";
  import { LOCALE_SETTING, createLocaleController } from "./lib/i18n";
  import { describeIpcError, getAppInfo } from "./lib/ipc/app";
  import type { AppInfo } from "./lib/ipc/types";
  import { logEvent } from "./lib/log";
  import { createTitleBarController, TITLE_BAR_SETTING } from "./app/title-bar-style";
  import { isMacPlatform } from "./app/platform";
  import { windowControls } from "./lib/ipc/window";

  import { connectSettings, realSettingsIo, setActiveSettingsStore } from "./lib/settings/app";
  import { createSettingsStore } from "./lib/settings/store";
  import { documents } from "./lib/editor/documents";
  import { openStartupFiles, openStartupWorkspace } from "./app/startup";
  import { workspace } from "./lib/workspace/workspace";
  import { createLayoutKeeper, type LayoutKeeper } from "./app/layout/keeper";
  import { layout } from "./app/layout/store";
  import { createSessionKeeper } from "./app/session.svelte";
  import {
    COLOR_NAMES_SETTING,
    refreshIcons,
    setColorNames,
    setShowHidden,
  } from "./lib/explorer/options.svelte";
  import { setFollowCursor } from "./lib/outline/options.svelte";
  import { COLOR_TEXT_SETTING, setColorText } from "./lib/terminal/options.svelte";
  import { setWatchExclude, WATCH_EXCLUDE_SETTING } from "./app/watch";
  import { associations, ASSOCIATIONS_SETTING, learning, LEARNING_SETTING } from "./lib/languages";
  import { setCompletionSettings } from "./lib/editor/completion-options";
  import { SAVE_FORMAT_SETTING, suggestSaveFormat } from "./lib/editor/save-format";
  import { afterNextPaint } from "./lib/ready-events";

  // The title bar: the app's or the system's, chosen at start (m1-title-bar, THINK 6 and 13).
  const titleBar = createTitleBarController({ log: logEvent, mac: isMacPlatform() });
  void windowControls
    .isDecorated()
    .then((decorated) => titleBar.setStart(decorated ? "native" : "custom"));
  let info = $state<AppInfo | null>(null);
  let error = $state<string | null>(null);

  // The workspace of the start is open and its layout is shown, the command line's files too (the
  // terminal starts in their folder, and not at all in a hidden panel).
  let startupDone: () => void = () => {};
  const startup = new Promise<void>((resolve) => (startupDone = resolve));

  // The terminals and the epoch converter as they were left (m1-remember-session).
  const session = createSessionKeeper();
  let keeper: LayoutKeeper | null = null;
  const layoutShown = async () => keeper?.shown();

  onMount(() => {
    // Applied before the settings arrive (follows the system), then per ui.colorScheme.
    const scheme = createSchemeController();
    // The theme family (m1-themes) follows ui.theme; Color Theme… reaches the controller.
    setActiveThemeController(scheme);
    // Same for the UI language: the system's until the settings arrive, then per ui.locale.
    const locale = createLocaleController();
    getAppInfo()
      .then((result) => {
        info = result;
        // The title bar in use (m1-title-bar, THINK decision 7).
        titleBar.setPlatform(result.os);
      })
      .catch((e: unknown) => (error = describeIpcError(e)));
    // Layered settings (m1-settings-layering): defaults until settings.json is read, then the
    // user layer; the scheme and the language follow the store's change events. An unreadable
    // settings.json keeps the defaults, as before.
    // The memory of language corrections, read once for detection (m1-language-registry).
    void learning.load();
    // The user's themes in <data>/themes (m1-themes): their families join the bundled ones.
    void loadUserThemes(scheme);
    // Syntax color palettes over the theme (m1-syntax-palettes).
    const palettes = createPaletteController({ theme: scheme });
    setActivePaletteController(palettes);
    void palettes.load();
    // The layout of each workspace (m1-layout-persistence).
    const layoutKeeper = (keeper = createLayoutKeeper({ store: layout, workspace }));
    const settings = createSettingsStore(realSettingsIo);
    setActiveSettingsStore(settings);
    // Suggestions while typing, per language (m1-autocomplete-basic).
    setCompletionSettings((key, language) => settings.getFor(key, language));
    const disconnect = connectSettings(settings, {
      [SCHEME_SETTING]: scheme,
      [THEME_SETTING]: { setSetting: (value) => scheme.setFamily(value) },
      [SYNTAX_PALETTE_SETTING]: palettes,
      [TITLE_BAR_SETTING]: titleBar,
      [LOCALE_SETTING]: locale,
      // Size limits for opening files (m1-large-file-mode).
      "files.largeFileThresholdMB": {
        setSetting: (value) => documents.setLimits({ largeMb: value as number }),
      },
      "files.maxFileSizeMB": {
        setSetting: (value) => documents.setLimits({ maxMb: value as number }),
      },
      // Hidden files in the explorer (m1-explorer-multiroot).
      "explorer.showHiddenFiles": { setSetting: setShowHidden },
      // The names in the color of their icon (m1-file-icons).
      [COLOR_NAMES_SETTING]: { setSetting: setColorNames },
      // The Outline follows the cursor (m1-outline-json-xml).
      "outline.followCursor": { setSetting: setFollowCursor },
      // The terminal colors its text (m1-terminal-panel CR-002).
      [COLOR_TEXT_SETTING]: { setSetting: setColorText },
      // Folders file watching skips (m1-file-watching).
      [WATCH_EXCLUDE_SETTING]: { setSetting: setWatchExclude },
      // Learning from language corrections (m1-language-registry).
      [LEARNING_SETTING]: { setSetting: (value) => learning.setEnabled(value) },
      // Suggest save format (m1-suggest-save-format).
      [SAVE_FORMAT_SETTING]: { setSetting: (value) => suggestSaveFormat.set(value === true) },
      // Languages chosen per file or extension (m1-language-picker): open documents follow.
      [ASSOCIATIONS_SETTING]: {
        setSetting: (value) => {
          associations.set(value);
          documents.redetectLanguages();
          refreshIcons();
        },
      },
    });
    // Files named on the command line open once the settings (their size limits) are read,
    // after the first paint so the workbench is there to show them.
    void settings
      .load()
      .catch(() => undefined)
      .finally(() =>
        afterNextPaint(async () => {
          // The command line's workspace and folders first (their settings apply), then files.
          try {
            await openStartupWorkspace(workspace, undefined, () => workspace.showOpening());
            await Promise.all([layoutKeeper.start(), session.start()]);
            await openStartupFiles(documents);
          } finally {
            startupDone();
          }
        }),
      );
    return () => {
      disconnect();
      layoutKeeper.dispose();
      session.dispose();
      setActiveSettingsStore(null);
      setCompletionSettings(null);
      scheme.dispose();
      setActiveThemeController(null);
      palettes.dispose();
      setActivePaletteController(null);
      locale.dispose();
    };
  });
</script>

<Workbench {info} {error} {startup} {session} {layoutShown} />

<style>
  :global(html, body) {
    margin: 0;
    height: 100%;
    overflow: hidden;
    font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, sans-serif;
    font-size: 13px;
    -webkit-font-smoothing: antialiased;
  }
</style>
