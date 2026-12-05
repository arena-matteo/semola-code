<script lang="ts">
  import { onMount } from "svelte";
  import { APP_TITLE as title } from "./lib/app-info";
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

<main class="workbench">
  <h1>{title}</h1>
  <p>Workbench placeholder: layout arrives with m0-workbench-layout.</p>

  <!-- Data-directory notice; moves to the status bar with m1-status-bar. -->
  {#if info}
    <p class="data-dir">
      Data directory: <code>{info.dataDir}</code>
      ({info.dataDirIsPortable ? "portable" : "not portable"})
    </p>
    {#if info.dataDirWarnings.length > 0}
      <ul class="warnings" role="status">
        {#each info.dataDirWarnings as warning (warning)}
          <li>{warning}</li>
        {/each}
      </ul>
    {/if}
  {:else if error}
    <p class="warnings" role="alert">Could not read app info: {error}</p>
  {/if}
</main>

<style>
  :global(html, body) {
    margin: 0;
    height: 100%;
    font-family: system-ui, sans-serif;
  }
  .workbench {
    display: grid;
    place-content: center;
    height: 100vh;
    text-align: center;
  }
  h1 {
    margin: 0 0 0.5rem;
    font-weight: 600;
  }
  .data-dir {
    font-size: 0.9rem;
    color: #555;
  }
  .warnings {
    margin: 0.5rem auto 0;
    padding: 0.5rem 1rem;
    list-style: none;
    border-left: 3px solid #c77700;
    background: #fff4e0;
    color: #5c3700;
    text-align: left;
  }
</style>
