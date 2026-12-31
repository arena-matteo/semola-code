<script lang="ts" module>
  /** One row of a quick pick. */
  export interface QuickPickItem {
    id: string;
    label: string;
    /** Shown after the label, muted; also searched. */
    description?: string;
  }
</script>

<script lang="ts">
  // A palette-style list to pick one item (m1-encoding-eol, THINK decision 6): a text box that
  // filters with the palette's fuzzy matcher, a listbox, the keyboard (arrows, Page Up/Down,
  // Home/End, Enter) and Esc or a click outside to cancel. The focus stays in the text box; the
  // active row is announced through aria-activedescendant. The caller gives the focus back.
  import { onMount } from "svelte";
  import { t } from "../lib/i18n";
  import { rank } from "../lib/commands/fuzzy";

  interface Props {
    /** Accessible name of the box and its placeholder. */
    title: string;
    items: readonly QuickPickItem[];
    /** The row active when the pick opens (the current value). */
    activeId?: string;
    onpick: (id: string) => void;
    oncancel: () => void;
    /** Told the active row's id whenever it changes (m1-themes: the theme preview). */
    onactive?: (id: string) => void;
  }
  let { title, items, activeId, onpick, oncancel, onactive }: Props = $props();

  const PAGE = 8;
  let query = $state("");
  let input: HTMLInputElement;
  let list: HTMLUListElement;

  const rows = $derived.by(() => {
    // An empty query keeps the caller's order (common encodings first).
    if (query.trim() === "") return items;
    const byId = new Map(items.map((item) => [item.id, item]));
    const ranked = rank(
      items.map((item) => ({ id: item.id, labels: [item.label, item.description ?? ""] })),
      query,
    );
    return ranked.map((r) => byId.get(r.id)!);
  });

  // The current value's row with an empty query, else the best match; the keys move it.
  let active = $derived(
    query.trim() === ""
      ? Math.max(
          0,
          items.findIndex((item) => item.id === activeId),
        )
      : 0,
  );

  $effect(() => {
    const id = rows[active]?.id;
    if (id !== undefined) onactive?.(id);
  });

  $effect(() => {
    const row = list?.querySelector<HTMLElement>(`#quick-pick-option-${active}`);
    row?.scrollIntoView?.({ block: "nearest" });
  });

  onMount(() => input.focus());

  function move(to: number) {
    if (rows.length === 0) return;
    active = Math.max(0, Math.min(rows.length - 1, to));
  }

  function onkeydown(event: KeyboardEvent) {
    const count = rows.length;
    switch (event.key) {
      case "ArrowDown":
        if (count) active = (active + 1) % count;
        break;
      case "ArrowUp":
        if (count) active = (active - 1 + count) % count;
        break;
      case "PageDown":
        move(active + PAGE);
        break;
      case "PageUp":
        move(active - PAGE);
        break;
      case "Home":
        move(0);
        break;
      case "End":
        move(count - 1);
        break;
      case "Enter": {
        const row = rows[active];
        if (row) onpick(row.id);
        break;
      }
      case "Escape":
        oncancel();
        break;
      default:
        return;
    }
    event.preventDefault();
    event.stopPropagation();
  }
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="backdrop" onmousedown={(e) => (e.preventDefault(), oncancel())}></div>
<div class="quick-pick" role="dialog" aria-label={title}>
  <input
    bind:this={input}
    bind:value={query}
    type="text"
    role="combobox"
    aria-label={title}
    placeholder={title}
    aria-expanded="true"
    aria-controls="quick-pick-list"
    aria-autocomplete="list"
    aria-activedescendant={rows.length ? `quick-pick-option-${active}` : undefined}
    autocomplete="off"
    spellcheck="false"
    {onkeydown}
  />
  <span class="visually-hidden" role="status">
    {t(rows.length === 1 ? "quickpick.count.one" : "quickpick.count.other", {
      count: rows.length,
    })}
  </span>
  <ul id="quick-pick-list" role="listbox" aria-label={title} bind:this={list}>
    {#each rows as row, index (row.id)}
      <!-- Keyboard use goes through the text box (combobox); the mouse can click a row. -->
      <!-- svelte-ignore a11y_click_events_have_key_events -->
      <li
        id="quick-pick-option-{index}"
        role="option"
        aria-selected={index === active}
        data-item={row.id}
        onmousemove={() => (active = index)}
        onclick={() => onpick(row.id)}
      >
        <span class="label">{row.label}</span>
        {#if row.description}<span class="description">{row.description}</span>{/if}
      </li>
    {:else}
      <li class="empty" role="presentation">{t("quickpick.empty")}</li>
    {/each}
  </ul>
</div>

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 50;
  }
  .quick-pick {
    position: fixed;
    z-index: 51;
    top: 48px;
    left: 50%;
    transform: translateX(-50%);
    width: min(600px, calc(100vw - 32px));
    display: flex;
    flex-direction: column;
    padding: 6px;
    border: 1px solid var(--wb-border);
    border-radius: 10px;
    background: var(--wb-editor-bg);
    color: var(--wb-editor-text);
    box-shadow: 0 10px 30px rgb(0 0 0 / 0.25);
  }
  input {
    padding: 6px 10px;
    border: 1px solid var(--wb-accent);
    border-radius: 6px;
    background: var(--wb-editor-bg);
    color: inherit;
    font: inherit;
    outline: none;
  }
  ul {
    margin: 6px 0 0;
    padding: 0;
    list-style: none;
    max-height: min(360px, 60vh);
    overflow: auto;
  }
  li {
    display: flex;
    align-items: baseline;
    gap: 8px;
    padding: 5px 10px;
    border-radius: 6px;
    cursor: pointer;
  }
  li[aria-selected="true"] {
    background: var(--wb-activity-active-bg);
  }
  .label {
    white-space: nowrap;
  }
  .description {
    flex: 1;
    overflow: hidden;
    color: var(--wb-editor-muted);
    font-size: 12px;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .empty {
    color: var(--wb-editor-muted);
    cursor: default;
  }
  .visually-hidden {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
</style>
