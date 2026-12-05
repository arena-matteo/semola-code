<script lang="ts">
  import { t } from "../lib/i18n";
  import type { ActivityView } from "./layout/model";

  interface Props {
    activeView: ActivityView;
    sidebarVisible: boolean;
    onselect: (view: ActivityView) => void;
  }
  let { activeView, sidebarVisible, onselect }: Props = $props();

  const views: {
    id: ActivityView;
    label: "activity.explorer" | "activity.search";
    icon: string;
  }[] = [
    { id: "explorer", label: "activity.explorer", icon: "M4 3h7l3 3h6v15H4z" },
    {
      id: "search",
      label: "activity.search",
      icon: "M10 4a6 6 0 1 1 0 12a6 6 0 0 1 0-12zM14.5 14.5L20 20",
    },
  ];
</script>

<nav class="activity-bar" aria-label={t("activity.label")}>
  {#each views as view (view.id)}
    {@const active = view.id === activeView && sidebarVisible}
    <button
      type="button"
      class:active
      aria-pressed={active}
      title={t(view.label)}
      aria-label={t(view.label)}
      data-view={view.id}
      onclick={() => onselect(view.id)}
    >
      <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true">
        <path d={view.icon} fill="none" stroke="currentColor" stroke-width="1.6" />
      </svg>
    </button>
  {/each}
</nav>

<style>
  .activity-bar {
    flex: none;
    width: 48px;
    display: flex;
    flex-direction: column;
    align-items: center;
    padding-top: 4px;
    background: var(--wb-activity-bg);
  }
  button {
    width: 48px;
    height: 48px;
    border: 0;
    border-left: 2px solid transparent;
    background: none;
    color: var(--wb-activity-fg);
    opacity: 0.6;
    cursor: pointer;
  }
  button:hover,
  button:focus-visible {
    opacity: 1;
    outline: none;
  }
  button.active {
    opacity: 1;
    border-left-color: var(--wb-activity-active);
  }
</style>
