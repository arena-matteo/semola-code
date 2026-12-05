<script lang="ts">
  // The workbench shell: activity bar, side bar, editor area, panel and status bar,
  // with two splitters. Layout state lives in the layout store (single source of truth).
  import { onMount } from "svelte";
  import { t } from "../lib/i18n";
  import type { AppInfo } from "../lib/ipc/types";
  import ActivityBar from "./ActivityBar.svelte";
  import EditorArea from "./EditorArea.svelte";
  import Panel from "./Panel.svelte";
  import Sidebar from "./Sidebar.svelte";
  import Splitter from "./Splitter.svelte";
  import StatusBar from "./StatusBar.svelte";
  import { UNBOUNDED, panelBounds, sidebarBounds, type Container } from "./layout/model";
  import { layout as appLayout, type LayoutStore } from "./layout/store";
  import { shortcutLabel } from "./platform";

  interface Props {
    info: AppInfo | null;
    error: string | null;
    /** Injected in tests; the app uses its single layout store. */
    store?: LayoutStore;
  }
  let { info, error, store = appLayout }: Props = $props();

  const ACTIVITY_BAR_WIDTH = 48;
  const SPLITTER_SIZE = 4;

  let main: HTMLDivElement;
  let center: HTMLDivElement;
  let container = $state<Container>({ ...UNBOUNDED });

  const sidebarTitle = t("toggle.sidebar", { keys: shortcutLabel("b") });
  const panelTitle = t("toggle.panel", { keys: shortcutLabel("j") });

  const current = $derived($store);
  const sidebarLimits = $derived(sidebarBounds(container.width));
  const panelLimits = $derived(panelBounds(container.height));

  function measure() {
    const width = main.clientWidth - ACTIVITY_BAR_WIDTH - SPLITTER_SIZE;
    const height = center.clientHeight - SPLITTER_SIZE;
    // jsdom and hidden windows report 0: keep the absolute limits only.
    if (width > 0 && height > 0) {
      container = { width, height };
      store.setContainer(container);
    }
  }

  onMount(() => {
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(main);
    window.addEventListener("resize", measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
    };
  });
</script>

<div class="workbench">
  <div class="main" bind:this={main}>
    <ActivityBar
      activeView={current.activeView}
      sidebarVisible={current.sidebarVisible}
      onselect={(view) => store.selectView(view)}
    />
    {#if current.sidebarVisible}
      <Sidebar view={current.activeView} width={current.sidebarWidth} />
      <Splitter
        orientation="vertical"
        label={t("splitter.sidebar")}
        value={current.sidebarWidth}
        min={sidebarLimits.min}
        max={sidebarLimits.max}
        onresize={(size) => store.resizeSidebar(size)}
        onreset={() => store.resetSidebar()}
      />
    {/if}
    <div class="center" bind:this={center}>
      <EditorArea {info} {error} />
      {#if current.panelVisible}
        <Splitter
          orientation="horizontal"
          label={t("splitter.panel")}
          value={current.panelHeight}
          min={panelLimits.min}
          max={panelLimits.max}
          invert
          onresize={(size) => store.resizePanel(size)}
          onreset={() => store.resetPanel()}
        />
        <Panel
          tab={current.activePanelTab}
          height={current.panelHeight}
          toggleTitle={panelTitle}
          onselect={(tab) => store.selectPanelTab(tab)}
          onclose={() => store.togglePanel()}
        />
      {/if}
    </div>
  </div>
  <StatusBar
    {info}
    sidebarVisible={current.sidebarVisible}
    panelVisible={current.panelVisible}
    {sidebarTitle}
    {panelTitle}
    ontogglesidebar={() => store.toggleSidebar()}
    ontogglepanel={() => store.togglePanel()}
  />
</div>

<style>
  .workbench {
    --wb-activity-bg: #2c2c2c;
    --wb-activity-fg: #ffffff;
    --wb-activity-active: #ffffff;
    --wb-sidebar-bg: #f3f3f3;
    --wb-editor-bg: #ffffff;
    --wb-tabs-bg: #ececec;
    --wb-panel-bg: #fafafa;
    --wb-status-bg: #007acc;
    --wb-status-fg: #ffffff;
    --wb-border: #e0e0e0;
    --wb-accent: #007acc;
    --wb-muted: #616161;
    height: 100vh;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  .main {
    flex: 1;
    min-height: 0;
    display: flex;
  }
  .center {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
  }
</style>
