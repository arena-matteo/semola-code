<script lang="ts">
  // Command palette (m1-command-palette, THINK decision 6; owner decision: VS Code style). Lists
  // the enabled commands as "Category: Title" with their shortcut, ranked by the fuzzy matcher on
  // the shown text and on the English one; with an empty query the commands run in this session
  // come first. It is a combobox with a listbox: the focus stays in the text box and the active
  // row is announced through aria-activedescendant.
  import { onMount, untrack } from "svelte";
  import { CATALOGS, t } from "../lib/i18n";
  import { rank } from "../lib/commands/fuzzy";
  import { commandLabel, type Binding } from "../lib/commands/keymap";
  import type { CommandRegistry } from "../lib/commands/registry";

  interface Props {
    commands: CommandRegistry;
    bindings: readonly Binding[];
    mac: boolean;
    /** Ids not to list (the palette's own command). */
    hidden?: readonly string[];
    onrun: (id: string) => void;
    onclose: () => void;
  }
  let { commands, bindings, mac, hidden = [], onrun, onclose }: Props = $props();

  const PAGE = 8;
  let query = $state("");
  let active = $state(0);
  let input: HTMLInputElement;
  let list: HTMLUListElement;

  const english = (key: string) => (CATALOGS.en as Record<string, string>)[key] ?? key;

  // Taken once when the palette opens, as in VS Code: commands do not change while it is open.
  const { available, recent } = untrack(() => ({
    available: commands.list().filter((c) => !hidden.includes(c.id) && commands.enabled(c.id)),
    recent: commands.recent(),
  }));

  const items = $derived(
    available.map((c) => ({
      id: c.id,
      labels: [`${t(c.category)}: ${t(c.title)}`, `${english(c.category)}: ${english(c.title)}`],
    })),
  );
  const rows = $derived.by(() => {
    const shown = new Map(items.map((item) => [item.id, item.labels[0]!]));
    return rank(items, query, recent).map((ranked) => {
      const text = shown.get(ranked.id)!;
      const marks = new Set(ranked.label === 0 ? ranked.positions : []);
      // Runs of matched and unmatched characters, for highlighting.
      const parts: { text: string; match: boolean }[] = [];
      [...text].forEach((char, index) => {
        const match = marks.has(index);
        const last = parts.at(-1);
        if (last && last.match === match) last.text += char;
        else parts.push({ text: char, match });
      });
      return {
        id: ranked.id,
        text,
        parts,
        keys: commandLabel(ranked.id, bindings, mac),
        recent: query.trim() === "" && recent.includes(ranked.id),
      };
    });
  });

  $effect(() => {
    void query;
    active = 0;
  });

  $effect(() => {
    const row = list?.querySelector<HTMLElement>(`#palette-option-${active}`);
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
        if (row) onrun(row.id);
        break;
      }
      case "Escape":
        onclose();
        break;
      default:
        return;
    }
    event.preventDefault();
    event.stopPropagation();
  }
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="backdrop" onmousedown={(e) => (e.preventDefault(), onclose())}></div>
<div class="palette" role="dialog" aria-label={t("palette.label")}>
  <input
    bind:this={input}
    bind:value={query}
    type="text"
    role="combobox"
    aria-label={t("palette.placeholder")}
    placeholder={t("palette.placeholder")}
    aria-expanded="true"
    aria-controls="palette-list"
    aria-autocomplete="list"
    aria-activedescendant={rows.length ? `palette-option-${active}` : undefined}
    autocomplete="off"
    spellcheck="false"
    {onkeydown}
  />
  <span class="visually-hidden" role="status">
    {t(rows.length === 1 ? "palette.count.one" : "palette.count.other", { count: rows.length })}
  </span>
  <ul id="palette-list" role="listbox" aria-label={t("palette.label")} bind:this={list}>
    {#each rows as row, index (row.id)}
      <!-- Keyboard use goes through the text box (combobox); the mouse can click a row. -->
      <!-- svelte-ignore a11y_click_events_have_key_events -->
      <li
        id="palette-option-{index}"
        role="option"
        aria-selected={index === active}
        data-command={row.id}
        onmousemove={() => (active = index)}
        onclick={() => onrun(row.id)}
      >
        <span class="title">
          {#each row.parts as part, i (i)}{#if part.match}<mark>
                {part.text}
              </mark>{:else}{part.text}{/if}{/each}
        </span>
        {#if row.recent}<span class="recent">{t("palette.recent")}</span>{/if}
        {#if row.keys}<kbd>{row.keys}</kbd>{/if}
      </li>
    {:else}
      <li class="empty" role="presentation">{t("palette.empty")}</li>
    {/each}
  </ul>
</div>

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 50;
  }
  .palette {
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
    align-items: center;
    gap: 8px;
    padding: 5px 10px;
    border-radius: 6px;
    cursor: pointer;
  }
  li[aria-selected="true"] {
    background: var(--wb-activity-active-bg);
  }
  .title {
    flex: 1;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  mark {
    background: none;
    color: var(--wb-accent);
    font-weight: 600;
  }
  .recent {
    color: var(--wb-editor-muted);
    font-size: 11px;
  }
  kbd {
    padding: 1px 6px;
    border: 1px solid var(--wb-border);
    border-radius: 4px;
    color: var(--wb-editor-muted);
    font: inherit;
    font-size: 11px;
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
