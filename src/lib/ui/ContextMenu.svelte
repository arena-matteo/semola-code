<script lang="ts">
  // A context menu (m1-tabs-documents, THINK decision 4; a platform component since
  // feature-views, used by the tab strip and the explorer): opened by a right click,
  // Shift+F10 or the Menu key. Up/Down/Home/End move, Enter or Space runs, Esc, Tab or a click
  // outside close it and give the focus back to the tab.
  import { onMount } from "svelte";

  export interface MenuItem {
    id: string;
    label: string;
    disabled?: boolean;
    run: () => void;
  }

  interface Props {
    label: string;
    items: MenuItem[];
    x: number;
    y: number;
    onclose: () => void;
  }
  let { label, items, x, y, onclose }: Props = $props();

  let menu: HTMLUListElement;
  const enabled = () => [
    ...menu.querySelectorAll<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])'),
  ];

  /** Moved in when the menu would end outside the window. */
  let place = $state<{ x: number; y: number } | null>(null);

  onMount(() => {
    const { width, height } = menu.getBoundingClientRect();
    const inside = (at: number, size: number, room: number) =>
      Math.max(0, Math.min(at, room - size - 4));
    place = { x: inside(x, width, innerWidth), y: inside(y, height, innerHeight) };
    enabled()[0]?.focus();
  });

  function run(item: MenuItem) {
    if (item.disabled) return;
    onclose();
    item.run();
  }

  function onkeydown(event: KeyboardEvent) {
    const list = enabled();
    const index = list.indexOf(document.activeElement as HTMLElement);
    const go = (i: number) => list[(i + list.length) % list.length]?.focus();
    if (event.key === "ArrowDown") go(index + 1);
    else if (event.key === "ArrowUp") go(index - 1);
    else if (event.key === "Home") go(0);
    else if (event.key === "End") go(list.length - 1);
    else if (event.key === "Escape" || event.key === "Tab") onclose();
    else return;
    event.preventDefault();
    event.stopPropagation();
  }
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  class="backdrop"
  onmousedown={(e) => (e.preventDefault(), onclose())}
  oncontextmenu={(e) => (e.preventDefault(), onclose())}
></div>
<ul
  class="menu"
  role="menu"
  aria-label={label}
  bind:this={menu}
  oncontextmenu={(e) => e.preventDefault()}
  style:left="{place?.x ?? x}px"
  style:top="{place?.y ?? y}px"
  {onkeydown}
>
  {#each items as item (item.id)}
    <li
      role="menuitem"
      tabindex="-1"
      aria-disabled={item.disabled ? "true" : undefined}
      data-action={item.id}
      onclick={() => run(item)}
      onkeydown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          run(item);
        }
      }}
    >
      {item.label}
    </li>
  {/each}
</ul>

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 60;
  }
  .menu {
    position: fixed;
    z-index: 61;
    min-width: 180px;
    margin: 0;
    padding: 4px;
    list-style: none;
    border: 1px solid var(--wb-border);
    border-radius: 8px;
    background: var(--wb-editor-bg);
    color: var(--wb-editor-text);
    box-shadow: 0 8px 24px rgb(0 0 0 / 0.2);
  }
  li {
    padding: 4px 10px;
    border-radius: 5px;
    cursor: default;
    white-space: nowrap;
  }
  li:hover:not([aria-disabled="true"]),
  li:focus {
    outline: none;
    background: var(--wb-activity-active-bg);
  }
  li[aria-disabled="true"] {
    opacity: 0.45;
  }
</style>
