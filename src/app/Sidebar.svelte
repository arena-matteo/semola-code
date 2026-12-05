<script lang="ts">
  import { t } from "../lib/i18n";
  import type { ActivityView } from "./layout/model";

  interface Props {
    view: ActivityView;
    width: number;
  }
  let { view, width }: Props = $props();
</script>

<aside class="sidebar" aria-label={t("sidebar.label")} style:width="{width}px" data-view={view}>
  <h2>{t(view === "explorer" ? "activity.explorer" : "activity.search")}</h2>
  <p class="empty">
    {t(view === "explorer" ? "sidebar.explorer.empty" : "sidebar.search.empty")}
  </p>
</aside>

<style>
  .sidebar {
    flex: none;
    overflow: auto;
    background: var(--wb-sidebar-bg);
  }
  h2 {
    margin: 0;
    padding: 8px 12px;
    font-size: 0.75rem;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }
  .empty {
    margin: 0;
    padding: 4px 12px;
    font-size: 0.85rem;
    color: var(--wb-muted);
  }
</style>
