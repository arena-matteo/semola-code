<script lang="ts">
  // The Epoch tab of the bottom panel (m1-epoch-converter, THINK 4-9): epoch to date, date to
  // epoch and the live "now", in a time zone chosen for the session. Values are never logged.
  import { onDestroy } from "svelte";
  import { getLocale, t } from "../i18n";
  import { logEvent } from "../log";
  import Dropdown from "../ui/Dropdown.svelte";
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

  const local = localZone();
  const zones = zoneList(local);
  let zone = $state(local);

  let epochText = $state("");
  let unitChoice = $state<UnitChoice>("auto");
  let dateText = $state("");

  let paused = $state(false);
  // The effect below sets it from `now` as soon as the tab is shown.
  let present = $state(nowNs(Date.now()));
  let timer: ReturnType<typeof setInterval> | undefined;

  $effect(() => {
    if (!active || paused) return;
    present = nowNs(now());
    timer = setInterval(() => (present = nowNs(now())), 1000);
    return () => clearInterval(timer);
  });
  onDestroy(() => clearInterval(timer));

  const unitLabel = (unit: Unit): string => t(`epoch.unit.${unit}`);
  const unitName = (unit: Unit): string => t(`epoch.unit.name.${unit}`);

  const parsed = $derived(parseEpoch(epochText, unitChoice));
  const forward = $derived.by(() => {
    if (!parsed.ok) return null;
    const { ns, unit } = parsed;
    const units = inUnits(ns);
    if (!hasDate(ns)) return { units, rows: null };
    return {
      units,
      rows: [
        { id: "isoUtc", label: t("epoch.isoUtc"), value: isoUtc(ns, unit) },
        { id: "isoZone", label: t("epoch.isoZone", { zone }), value: isoInZone(ns, unit, zone) },
        { id: "rfc", label: t("epoch.rfc", { zone }), value: rfc2822InZone(ns, zone) },
        { id: "relative", label: t("epoch.relative"), value: relative(ns, present, getLocale()) },
      ],
    };
  });

  const reverse = $derived(parseDate(dateText, zone));
  const reverseNote = $derived.by(() => {
    if (!reverse.ok) return null;
    if (reverse.ownOffset) return t("epoch.ownOffset");
    if (reverse.kind === "gap") {
      return t("epoch.gap", { zone, time: isoInZone(reverse.ns, "s", zone) });
    }
    if (reverse.kind === "overlap") return t("epoch.overlap", { zone });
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

{#snippet unitRows(units: Record<Unit, bigint>, prefix: string)}
  {#each UNITS as unit (unit)}
    <div class="row" data-row="{prefix}-{unit}">
      <span class="label">{unitName(unit)}</span>
      <output class="value">{units[unit].toString()}</output>
      {@render copyButton(unitName(unit), units[unit].toString())}
    </div>
  {/each}
{/snippet}

<div class="epoch" role="region" aria-label={t("epoch.label")}>
  <div class="bar">
    <label for="epoch-zone">{t("epoch.zone")}</label>
    <div class="zone">
      <Dropdown
        id="epoch-zone"
        options={zones.map((name) => ({ value: name, label: name }))}
        value={zone}
        onchange={(next) => (zone = next)}
      />
    </div>
  </div>
  <div class="columns">
    <section aria-labelledby="epoch-to-date">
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
          bind:value={epochText}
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
            value={unitChoice}
            onchange={(next) => (unitChoice = next as UnitChoice)}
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
              <output class="value">{row.value}</output>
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

    <section aria-labelledby="epoch-from-date">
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
        bind:value={dateText}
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

    <section aria-labelledby="epoch-now">
      <div class="heading">
        <h3 id="epoch-now">{t("epoch.now")}</h3>
        <button
          type="button"
          class="pause"
          aria-pressed={paused}
          onclick={() => (paused = !paused)}
        >
          {paused ? t("epoch.resume") : t("epoch.pause")}
        </button>
      </div>
      {@render unitRows(presentUnits, "now")}
    </section>
  </div>
</div>

<style>
  .epoch {
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-height: 100%;
    color: var(--wb-panel-text);
    font-size: 12px;
  }
  .bar {
    display: flex;
    align-items: center;
    gap: 6px;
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
    grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
    gap: 12px 20px;
  }
  section {
    min-width: 0;
  }
  h3 {
    margin: 0 0 4px;
    font-size: 11px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--wb-panel-muted);
  }
  .heading {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .inputs {
    display: flex;
    gap: 6px;
  }
  .field {
    padding: 3px 6px;
    border: 1px solid rgb(128 128 128 / 0.35);
    border-radius: 4px;
    background: var(--wb-input-bg, transparent);
    color: inherit;
    font: inherit;
  }
  .field {
    flex: 1;
    min-width: 0;
    width: 100%;
    box-sizing: border-box;
    font-family: var(--wb-font-mono, ui-monospace, monospace);
  }
  .zone {
    width: 240px;
  }
  .unit {
    flex: none;
    width: 90px;
  }
  .field:focus-visible,
  button:focus-visible {
    outline: 1px solid var(--wb-focus, #0a84ff);
    outline-offset: -1px;
  }
  .note {
    min-height: 1.4em;
    margin: 2px 0 4px;
    color: var(--wb-panel-muted);
  }
  .note.error {
    color: var(--wb-warning-text, inherit);
  }
  .row {
    display: grid;
    grid-template-columns: minmax(90px, max-content) minmax(0, 1fr) auto;
    align-items: center;
    gap: 8px;
    min-height: 22px;
  }
  .label {
    color: var(--wb-panel-muted);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .value {
    font-family: var(--wb-font-mono, ui-monospace, monospace);
    overflow-wrap: anywhere;
    user-select: text;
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
    padding: 1px 8px;
    border: 1px solid rgb(128 128 128 / 0.35);
    font: inherit;
  }
  .copy:hover,
  .pause:hover {
    background: var(--wb-segment-bg);
    color: var(--wb-panel-text);
  }
</style>
