<script lang="ts">
  import { onMount } from "svelte";
  import Workbench from "./app/Workbench.svelte";
  import { SCHEME_SETTING, createSchemeController } from "./app/style/scheme";
  import { describeIpcError, getAppInfo, readSettings } from "./lib/ipc/app";
  import type { AppInfo } from "./lib/ipc/types";

  let info = $state<AppInfo | null>(null);
  let error = $state<string | null>(null);

  onMount(() => {
    // Applied before the settings arrive (follows the system), then per ui.colorScheme.
    const scheme = createSchemeController();
    getAppInfo()
      .then((result) => (info = result))
      .catch((e: unknown) => (error = describeIpcError(e)));
    readSettings()
      .then((settings) => scheme.setSetting(settings[SCHEME_SETTING]))
      .catch(() => undefined);
    return () => scheme.dispose();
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
