<script lang="ts">
  // The Epoch tab of the bottom panel (m1-epoch-converter, THINK 4-9): epoch to date, date to
  // epoch and the live "now", in a time zone chosen for the session. Values are never logged.
  import { onDestroy } from "svelte";
  import { getLocale, t } from "../i18n";
  import { logEvent } from "../log";
  import Dropdown from "../ui/Dropdown.svelte";
  import { fileColorStyle, followTheme, type Surface } from "../ui/file-colors";
  import {
    hasDate,
    inUnits,
    isoInZone,
    isoUtc,
    localZone,
    nowNs,
    parseDate,
    parseEpoch,
    relative,
    rfc2822InZone,
    UNITS,
    zoneList,
    type Unit,
    type UnitChoice,
  } from "./epoch";
  import { epochState } from "./state.svelte";
  import { isoParts, numberParts, rfcParts, type Part } from "./parts";

  interface Props {
    /** Whether the tab is shown: the clock runs only then. */
    active: boolean;
    /** Writes text to the clipboard; rejects when the webview refuses. */
    copy: (text: string) => Promise<void>;
    /** A short message in the status bar. */
    say: (text: string, error?: boolean) => void;
    /** The present in milliseconds (tests pass a fixed clock). */
    now?: () => number;
  }
  let { active, copy, say, now = Date.now }: Props = $props();

  /** The panel, for the palette's colors made readable on it (owner's check S4). */
  const PANEL: Surface = { background: "--wb-panel-bg", text: "--wb-panel-text", overlays: [] };

  const s = epochState;
  let colors = $state("");
  $effect(() => {
    colors = fileColorStyle(PANEL);
    return followTheme(() => (colors = fileColorStyle(PANEL)));
  });
  const zones = zoneList(localZone());

  // The effect below sets it from `now` as soon as the tab is shown.
  let present = $state(nowNs(Date.now()));
  let timer: ReturnType<typeof setInterval> | undefined;

  $effect(() => {
    if (!active || s.paused) return;
    present = nowNs(now());
    timer = setInterval(() => (present = nowNs(now())), 1000);
    return () => clearInterval(timer);
  });
  onDestroy(() => clearInterval(timer));

  const unitLabel = (unit: Unit): string => t(`epoch.unit.${unit}`);
  const unitName = (unit: Unit): string => t(`epoch.unit.name.${unit}`);

  function row(id: string, label: string, value: string, split: (text: string) => Part[]) {
    return { id, label, value, parts: split(value) };
  }

  const parsed = $derived(parseEpoch(s.epochText, s.unitChoice));
  const forward = $derived.by(() => {
    if (!parsed.ok) return null;
    const { ns, unit } = parsed;
    const units = inUnits(ns);
    if (!hasDate(ns)) return { units, rows: null };
    return {
      units,
      rows: [
        row("isoUtc", t("epoch.isoUtc"), isoUtc(ns, unit), isoParts),
        row("isoZone", t("epoch.isoZone", { zone: s.zone }), isoInZone(ns, unit, s.zone), isoParts),
        row("rfc", t("epoch.rfc", { zone: s.zone }), rfc2822InZone(ns, s.zone), rfcParts),
        row("relative", t("epoch.relative"), relative(ns, present, getLocale()), (text) => [
          { text, kind: "name" },
        ]),
      ],
    };
  });

  const reverse = $derived(parseDate(s.dateText, s.zone));
  const reverseNote = $derived.by(() => {
    if (!reverse.ok) return null;
    if (reverse.ownOffset) return t("epoch.ownOffset");
    if (reverse.kind === "gap") {
      return t("epoch.gap", { zone: s.zone, time: isoInZone(reverse.ns, "s", s.zone) });
    }
    if (reverse.kind === "overlap") return t("epoch.overlap", { zone: s.zone });
    return null;
  });

  const presentUnits = $derived(inUnits(present));

  async function copyValue(what: string, text: string): Promise<void> {
    try {
      await copy(text);
      say(t("epoch.copied", { what }));
    } catch {
      say(t("epoch.copyFailed"), true);
    }
  }

  /** Logs a conversion once the field is left or Enter is pressed, never the value. */
  function logConvert(direction: "toDate" | "fromDate"): void {
    if (direction === "toDate" && parsed.ok) {
      void logEvent("epoch.convert", { direction, unit: parsed.unit });
    } else if (direction === "fromDate" && reverse.ok) {
      void logEvent("epoch.convert", { direction, unit: "ns" });
    }
  }
</script>

{#snippet copyButton(what: string, text: string)}
  <button
    type="button"
    class="copy"
    title={t("epoch.copy", { what })}
    aria-label={t("epoch.copy", { what })}
    onclick={() => void copyValue(what, text)}
  >
    <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
      <path
        d="M9 9h10v10H9zM5 15V5h10"
        fill="none"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linejoin="round"
      />
    </svg>
  </button>
{/snippet}

{#snippet partsOf(parts: Part[])}
  {#each parts as part, i (i)}<span class="p-{part.kind}" class:spaced={part.spaced}>
      {part.text}
    </span>{/each}
{/snippet}

{#snippet unitRows(units: Record<Unit, bigint>, prefix: string)}
  {#each UNITS as unit (unit)}
    <div class="row" data-row="{prefix}-{unit}">
      <span class="label">{unitName(unit)}</span>
      <output class="value">{@render partsOf(numberParts(units[unit].toString()))}</output>
      {@render copyButton(unitName(unit), units[unit].toString())}
    </div>
  {/each}
{/snippet}

<div class="epoch" role="region" aria-label={t("epoch.label")} style={colors}>
  <div class="bar">
    <label for="epoch-zone">{t("epoch.zone")}</label>
    <div class="zone">
      <Dropdown
        id="epoch-zone"
        options={zones.map((name) => ({ value: name, label: name }))}
        value={s.zone}
        onchange={(next) => (s.zone = next)}
      />
    </div>
  </div>
  <div class="columns">
    <section class="card" aria-labelledby="epoch-to-date">
      <h3 id="epoch-to-date">{t("epoch.toDate")}</h3>
      <div class="inputs">
        <input
          class="field"
          type="text"
          spellcheck="false"
          autocomplete="off"
          aria-label={t("epoch.value")}
          placeholder={t("epoch.value.placeholder")}
          aria-invalid={!parsed.ok && parsed.error === "invalid"}
          aria-describedby="epoch-to-date-note"
          bind:value={s.epochText}
          onchange={() => logConvert("toDate")}
        />
        <label class="hidden-label" for="epoch-unit">{t("epoch.unit")}</label>
        <div class="unit">
          <Dropdown
            id="epoch-unit"
            options={[
              { value: "auto", label: t("epoch.unit.auto") },
              ...UNITS.map((unit) => ({ value: unit, label: unitLabel(unit) })),
            ]}
            value={s.unitChoice}
            onchange={(next) => (s.unitChoice = next as UnitChoice)}
          />
        </div>
      </div>
      <p
        class="note"
        id="epoch-to-date-note"
        class:error={!parsed.ok && parsed.error === "invalid"}
      >
        {#if !parsed.ok}
          {parsed.error === "invalid" ? t("epoch.error.invalid") : ""}
        {:else if parsed.detected}
          {t("epoch.detected", { unit: unitLabel(parsed.unit) })}
        {/if}
      </p>
      {#if forward}
        {#if forward.rows}
          {#each forward.rows as row (row.id)}
            <div class="row" data-row={row.id}>
              <span class="label">{row.label}</span>
              <output class="value">{@render partsOf(row.parts)}</output>
              {@render copyButton(row.label, row.value)}
            </div>
          {/each}
        {:else}
          <p class="note">{t("epoch.noDate")}</p>
        {/if}
        {@render unitRows(forward.units, "to")}
        <p class="note">{t("epoch.truncated")}</p>
      {/if}
    </section>

    <section class="card" aria-labelledby="epoch-from-date">
      <h3 id="epoch-from-date">{t("epoch.fromDate")}</h3>
      <input
        class="field"
        type="text"
        spellcheck="false"
        autocomplete="off"
        aria-label={t("epoch.date")}
        placeholder={t("epoch.date.placeholder")}
        aria-invalid={!reverse.ok && reverse.error !== "empty"}
        aria-describedby="epoch-from-date-note"
        bind:value={s.dateText}
        onchange={() => logConvert("fromDate")}
      />
      <p
        class="note"
        id="epoch-from-date-note"
        class:error={!reverse.ok && reverse.error !== "empty"}
      >
        {#if !reverse.ok}
          {#if reverse.error === "invalid"}{t("epoch.error.date")}{/if}
          {#if reverse.error === "range"}{t("epoch.error.range")}{/if}
        {:else if reverseNote}
          {reverseNote}
        {/if}
      </p>
      {#if reverse.ok}
        {@render unitRows(inUnits(reverse.ns), "from")}
      {/if}
    </section>

    <section class="card" aria-labelledby="epoch-now">
      <div class="heading">
        <h3 id="epoch-now">{t("epoch.now")}</h3>
        <button
          type="button"
          class="pause"
          aria-pressed={s.paused}
          onclick={() => (s.paused = !s.paused)}
        >
          {s.paused ? t("epoch.resume") : t("epoch.pause")}
        </button>
      </div>
      {@render unitRows(presentUnits, "now")}
    </section>
  </div>
</div>

<style>
  /* Colors: the syntax palette's, made readable on the panel (--file-*), else the panel's text. */
  .epoch {
    display: flex;
    flex-direction: column;
    gap: 8px;
    min-height: 100%;
    padding: 4px 0 8px;
    color: var(--wb-panel-text);
    font-size: 12px;
  }
  .bar {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .hidden-label {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
  .columns {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(380px, 1fr));
    gap: 10px;
    align-items: start;
  }
  .card {
    min-width: 0;
    padding: 8px 10px 6px;
    border: 1px solid var(--wb-border);
    border-radius: 6px;
    overflow-x: auto;
  }
  h3 {
    margin: 0 0 6px;
    font-size: 11px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--wb-panel-muted);
  }
  .heading {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 6px;
  }
  .heading h3 {
    margin: 0;
  }
  .inputs {
    display: flex;
    align-items: stretch;
    gap: 6px;
  }
  .field {
    flex: 1;
    min-width: 0;
    width: 100%;
    box-sizing: border-box;
    padding: 4px 8px;
    border: 1px solid var(--wb-border);
    border-radius: 6px;
    background: var(--wb-input-bg, transparent);
    color: inherit;
    font-family: var(--wb-font-mono, ui-monospace, monospace);
    font-size: 13px;
  }
  .field[aria-invalid="true"] {
    border-color: var(--file-invalid, #d33);
  }
  .unit {
    flex: none;
  }
  .field:focus-visible,
  button:focus-visible {
    outline: 2px solid var(--wb-accent, #0a84ff);
    outline-offset: -1px;
  }
  .note {
    min-height: 1.4em;
    margin: 3px 0 6px;
    color: var(--wb-panel-muted);
  }
  .note.error {
    color: var(--file-invalid, #d33);
    font-weight: 600;
  }
  .row {
    display: grid;
    grid-template-columns: 9.5em max-content 22px;
    align-items: center;
    column-gap: 10px;
    min-height: 24px;
    border-top: 1px solid rgb(128 128 128 / 0.15);
  }
  .label {
    color: var(--wb-panel-muted);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .value {
    font-family: var(--wb-font-mono, ui-monospace, monospace);
    font-size: 13px;
    white-space: nowrap;
    user-select: text;
  }
  .p-date {
    color: var(--file-string, inherit);
  }
  .p-time {
    color: var(--file-function, inherit);
  }
  .p-fraction {
    color: var(--file-type, inherit);
  }
  .p-zone,
  .p-sign {
    color: var(--file-keyword, inherit);
  }
  .p-name {
    color: var(--file-property, inherit);
  }
  .p-digits {
    color: var(--file-number, inherit);
  }
  .p-sep {
    color: var(--wb-panel-muted);
  }
  .spaced {
    margin-left: 0.35ch;
  }
  .copy,
  .pause {
    border: 0;
    border-radius: 4px;
    background: none;
    color: var(--wb-panel-muted);
    cursor: pointer;
  }
  .copy {
    width: 22px;
    height: 22px;
    display: grid;
    place-items: center;
    padding: 0;
  }
  .pause {
    padding: 2px 10px;
    border: 1px solid var(--wb-border);
    font: inherit;
  }
  .copy:hover,
  .pause:hover {
    background: var(--wb-segment-bg);
    color: var(--wb-panel-text);
  }
</style>
