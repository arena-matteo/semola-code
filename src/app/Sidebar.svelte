<script lang="ts">
  import type { Snippet } from "svelte";
  import { t } from "../lib/i18n";
  import type { ActivityView } from "./layout/model";

  interface Props {
    view: ActivityView;
    width: number;
    /** The Explorer view's content (m1-explorer-multiroot); a placeholder when not given. */
    explorer?: Snippet;
    /** The Outline section under the Explorer view's tree (m1-outline-json-xml). */
    outlineSection?: Snippet;
  }
  let { view, width, explorer, outlineSection }: Props = $props();
</script>

<aside class="sidebar" aria-label={t("sidebar.label")} style:width="{width}px" data-view={view}>
  {#if view === "explorer" && explorer}
    <div class="column">
      <div class="files">{@render explorer()}</div>
      {#if outlineSection}{@render outlineSection()}{/if}
    </div>
  {:else}
    <h2>{t(view === "explorer" ? "activity.explorer" : "activity.search")}</h2>
    <p class="empty">
      {t(view === "explorer" ? "sidebar.explorer.empty" : "sidebar.search.empty")}
    </p>
  {/if}
</aside>

<style>
  .sidebar {
    flex: none;
    overflow: auto;
    background: var(--wb-sidebar-bg);
    color: var(--wb-sidebar-text);
  }
  .column {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
  }
  .files {
    flex: 1;
    min-height: 0;
    overflow: auto;
  }
  h2 {
    margin: 0;
    padding: 10px 12px 6px;
    font-size: 11px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--wb-sidebar-muted);
  }
  .empty {
    margin: 0;
    padding: 4px 12px;
    color: var(--wb-sidebar-muted);
  }
</style>
