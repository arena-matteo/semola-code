<script lang="ts">
  import { onMount } from "svelte";
  import Workbench from "./app/Workbench.svelte";
  import { describeIpcError, getAppInfo, readSettings } from "./lib/ipc/app";
  import type { AppInfo } from "./lib/ipc/types";

  let info = $state<AppInfo | null>(null);
  let error = $state<string | null>(null);

  onMount(() => {
    getAppInfo()
      .then((result) => (info = result))
      .catch((e: unknown) => (error = describeIpcError(e)));
    // Settings are not used by the UI yet; reading them now records the settings.read event.
    readSettings().catch(() => undefined);
  });
</script>

<Workbench {info} {error} />

<style>
  :global(html, body) {
    margin: 0;
    height: 100%;
    overflow: hidden;
    font-family: system-ui, sans-serif;
  }
</style>
