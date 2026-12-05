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
      style:--tint="var(--wb-icon-{view.id})"
      onclick={() => onselect(view.id)}
    >
      <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
        <path
          d={view.icon}
          fill="none"
          stroke="currentColor"
          stroke-width="1.8"
          stroke-linecap="round"
          stroke-linejoin="round"
        />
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
    gap: 4px;
    padding-top: 8px;
    background: var(--wb-activity-bg);
    border-right: 1px solid var(--wb-border);
  }
  button {
    width: 36px;
    height: 36px;
    display: grid;
    place-items: center;
    border: 0;
    border-radius: 8px;
    background: none;
    color: var(--wb-activity-icon);
    cursor: pointer;
    transition:
      background-color 120ms,
      color 120ms;
  }
  button:hover,
  button:focus-visible {
    color: var(--tint);
    outline: none;
  }
  button:focus-visible {
    box-shadow: 0 0 0 2px var(--wb-accent);
  }
  button.active {
    color: var(--tint);
    background: var(--wb-activity-active-bg);
  }
</style>
