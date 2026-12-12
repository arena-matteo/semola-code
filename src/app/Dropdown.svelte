<script lang="ts">
  // A drop-down drawn by the app (m1-title-bar, THINK decision 12): WebKitGTK draws the list of a
  // native select element in the desktop's GTK colors, which CSS cannot change, so the list would stay
  // light in a dark theme. This one is a button and a listbox in the theme's colors, with the
  // keyboard of a native select: Enter, Space, Alt+Down or Down open; Up, Down, Home, End move;
  // Enter or Space picks; Esc and Tab close without picking; a letter jumps to the next option
  // starting with it; a click outside closes. ARIA: the select-only combobox pattern.

  interface Option {
    value: string;
    label: string;
  }
  interface Props {
    id: string;
    options: Option[];
    value: string;
    describedby?: string;
    onchange: (value: string) => void;
  }
  let { id, options, value, describedby, onchange }: Props = $props();

  let open = $state(false);
  let active = $state(0);
  let root: HTMLDivElement;
  let button: HTMLButtonElement;

  const current = $derived(options.findIndex((o) => o.value === value));
  const listId = $derived(`${id}-list`);
  const optionId = (index: number) => `${id}-option-${index}`;

  function show() {
    active = Math.max(0, current);
    open = true;
  }
  function hide(focus = true) {
    open = false;
    if (focus) button.focus();
  }
  function pick(index: number) {
    const option = options[index];
    hide();
    if (option && option.value !== value) onchange(option.value);
  }
  function jump(letter: string) {
    const n = options.length;
    const from = open ? active : Math.max(0, current);
    for (let step = 1; step <= n; step++) {
      const index = (from + step) % n;
      if (options[index]!.label.toLocaleLowerCase().startsWith(letter)) return index;
    }
    return -1;
  }

  function onkeydown(event: KeyboardEvent) {
    const last = options.length - 1;
    if (!open) {
      if (["Enter", " ", "ArrowDown", "ArrowUp"].includes(event.key)) {
        event.preventDefault();
        show();
      } else if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
        // A closed native select changes its value on a letter.
        const index = jump(event.key.toLocaleLowerCase());
        if (index >= 0) pick(index);
      }
      return;
    }
    switch (event.key) {
      case "ArrowDown":
        active = Math.min(last, active + 1);
        break;
      case "ArrowUp":
        if (event.altKey) {
          pick(active);
          break;
        }
        active = Math.max(0, active - 1);
        break;
      case "Home":
        active = 0;
        break;
      case "End":
        active = last;
        break;
      case "Enter":
      case " ":
        pick(active);
        break;
      case "Escape":
        hide();
        break;
      case "Tab":
        hide(false);
        return;
      default:
        if (event.key.length === 1 && !event.ctrlKey && !event.metaKey) {
          const index = jump(event.key.toLocaleLowerCase());
          if (index >= 0) active = index;
        }
        return;
    }
    event.preventDefault();
    event.stopPropagation();
  }

  $effect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (!root.contains(event.target as Node)) hide(false);
    };
    document.addEventListener("pointerdown", outside, true);
    return () => document.removeEventListener("pointerdown", outside, true);
  });
  $effect(() => {
    if (open) document.getElementById(optionId(active))?.scrollIntoView?.({ block: "nearest" });
  });
</script>

<div class="dropdown" bind:this={root}>
  <button
    bind:this={button}
    {id}
    type="button"
    class="current"
    role="combobox"
    aria-haspopup="listbox"
    aria-expanded={open}
    aria-controls={open ? listId : undefined}
    aria-activedescendant={open ? optionId(active) : undefined}
    aria-describedby={describedby}
    data-value={value}
    onclick={() => (open ? hide() : show())}
    {onkeydown}
  >
    <span class="label">{options[current]?.label ?? value}</span>
    <svg viewBox="0 0 10 10" aria-hidden="true"><path d="M2 3.5l3 3 3-3" /></svg>
  </button>
  {#if open}
    <ul id={listId} class="list" role="listbox" aria-labelledby={id}>
      {#each options as option, index (option.value)}
        <!-- The keyboard is on the combobox (aria-activedescendant), as in the ARIA select-only combobox pattern. -->
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <li
          id={optionId(index)}
          role="option"
          class:active={index === active}
          aria-selected={index === current}
          data-value={option.value}
          onpointerenter={() => (active = index)}
          onpointerdown={(event) => event.preventDefault()}
          onclick={() => pick(index)}
        >
          {option.label}
        </li>
      {/each}
    </ul>
  {/if}
</div>

<style>
  .dropdown {
    position: relative;
    display: inline-block;
  }
  .current {
    display: inline-flex;
    align-items: center;
    gap: 12px;
    min-width: 120px;
    justify-content: space-between;
    padding: 4px 8px;
    border: 1px solid var(--wb-border);
    border-radius: 6px;
    background: var(--wb-tab-active-bg);
    color: var(--wb-tab-text);
    font: inherit;
    cursor: pointer;
  }
  .current:focus-visible {
    outline: 2px solid var(--wb-accent);
    outline-offset: 1px;
  }
  .current svg {
    width: 10px;
    height: 10px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.4;
  }
  .list {
    position: absolute;
    z-index: 20;
    top: calc(100% + 2px);
    left: 0;
    min-width: 100%;
    max-height: 240px;
    overflow-y: auto;
    margin: 0;
    padding: 4px;
    list-style: none;
    box-sizing: border-box;
    border: 1px solid var(--wb-border);
    border-radius: 6px;
    background: var(--wb-panel-bg);
    color: var(--wb-panel-text);
    box-shadow: 0 4px 14px rgb(0 0 0 / 0.25);
  }
  li {
    padding: 4px 8px;
    border-radius: 4px;
    white-space: nowrap;
    cursor: pointer;
  }
  li[aria-selected="true"] {
    font-weight: 600;
  }
  li.active {
    background: var(--wb-selection-bg);
    color: var(--wb-editor-text);
  }
</style>
