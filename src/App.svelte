<script lang="ts">
  import { onMount } from "svelte";
  import Workbench from "./app/Workbench.svelte";
  import { SCHEME_SETTING, createSchemeController } from "./app/style/scheme";
  import { LOCALE_SETTING, createLocaleController } from "./lib/i18n";
  import { describeIpcError, getAppInfo } from "./lib/ipc/app";
  import type { AppInfo } from "./lib/ipc/types";
  import { connectSettings, realSettingsIo, setActiveSettingsStore } from "./lib/settings/app";
  import { createSettingsStore } from "./lib/settings/store";

  let info = $state<AppInfo | null>(null);
  let error = $state<string | null>(null);

  onMount(() => {
    // Applied before the settings arrive (follows the system), then per ui.colorScheme.
    const scheme = createSchemeController();
    // Same for the UI language: the system's until the settings arrive, then per ui.locale.
    const locale = createLocaleController();
    getAppInfo()
      .then((result) => (info = result))
      .catch((e: unknown) => (error = describeIpcError(e)));
    // Layered settings (m1-settings-layering): defaults until settings.json is read, then the
    // user layer; the scheme and the language follow the store's change events. An unreadable
    // settings.json keeps the defaults, as before.
    const settings = createSettingsStore(realSettingsIo);
    setActiveSettingsStore(settings);
    const disconnect = connectSettings(settings, {
      [SCHEME_SETTING]: scheme,
      [LOCALE_SETTING]: locale,
    });
    settings.load().catch(() => undefined);
    return () => {
      disconnect();
      setActiveSettingsStore(null);
      scheme.dispose();
      locale.dispose();
    };
  });
</script>

<Workbench {info} {error} />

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
