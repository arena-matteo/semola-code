<script lang="ts">
  import { t } from "../lib/i18n";
  import type { ActivityView } from "./layout/model";

  interface Props {
    activeView: ActivityView;
    sidebarVisible: boolean;
    onselect: (view: ActivityView) => void;
    /** The gear at the bottom (m1-settings-ui): opens the Settings tab. */
    settingsActive?: boolean;
    settingsTitle?: string;
    onsettings?: () => void;
  }
  let {
    activeView,
    sidebarVisible,
    onselect,
    settingsActive = false,
    settingsTitle = "",
    onsettings = () => undefined,
  }: Props = $props();

  // Eight teeth and a hole; generated, no icon library.
  const GEAR =
    "M18.95 10.14 L21.48 10.5 L21.48 13.5 L18.95 13.86 L18.24 15.6 L19.77 17.64 L17.64 19.77 L15.6 18.24 L13.86 18.95 L13.5 21.48 L10.5 21.48 L10.14 18.95 L8.4 18.24 L6.36 19.77 L4.23 17.64 L5.76 15.6 L5.05 13.86 L2.52 13.5 L2.52 10.5 L5.05 10.14 L5.76 8.4 L4.23 6.36 L6.36 4.23 L8.4 5.76 L10.14 5.05 L10.5 2.52 L13.5 2.52 L13.86 5.05 L15.6 5.76 L17.64 4.23 L19.77 6.36 L18.24 8.4Z M15 12a3 3 0 1 1-6 0a3 3 0 1 1 6 0Z";

  const views: {
    id: ActivityView;
    label: "activity.explorer" | "activity.search" | "activity.outline";
    icon: string;
  }[] = [
    { id: "explorer", label: "activity.explorer", icon: "M4 3h7l3 3h6v15H4z" },
    {
      id: "search",
      label: "activity.search",
      icon: "M10 4a6 6 0 1 1 0 12a6 6 0 0 1 0-12zM14.5 14.5L20 20",
    },
    // A list with indented lines: the structure of the file (m1-outline-json-xml).
    {
      id: "outline",
      label: "activity.outline",
      icon: "M4 5h2M9 5h11M7 10h2M12 10h8M7 15h2M12 15h8M4 20h2M9 20h11",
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
  <button
    type="button"
    class="settings"
    class:active={settingsActive}
    aria-pressed={settingsActive}
    title={settingsTitle}
    aria-label={settingsTitle}
    data-view="settings"
    style:--tint="var(--wb-accent)"
    onclick={onsettings}
  >
    <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
      <path
        d={GEAR}
        fill="none"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
  </button>
</nav>

<style>
  .activity-bar {
    flex: none;
    width: 48px;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 4px;
    padding: 8px 0;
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
  button.settings {
    margin-top: auto;
  }
  button.active {
    color: var(--tint);
    background: var(--wb-activity-active-bg);
  }
</style>
