<script lang="ts">
  // The settings editor (m1-settings-ui, THINK decisions 3-7): rows generated from the schema,
  // search, changes saved at once through the settings store, reset to default, and the way to
  // settings.json for what has no control here.
  import { onMount, untrack } from "svelte";
  import Dropdown from "./Dropdown.svelte";
  import { t } from "../lib/i18n";
  import { describeIssue, showValue } from "../lib/settings/describe";
  import { buildRows, filterRows, parseInput, type SettingRow } from "../lib/settings/form";
  import { SCHEMA, type SettingsSchema } from "../lib/settings/schema";
  import { SettingsWriteError, type SettingsStore } from "../lib/settings/store";

  interface Props {
    store: SettingsStore;
    /** Injected in tests; the app uses its schema. */
    schema?: SettingsSchema;
    /** False until the data directory is known. */
    canOpenFile: boolean;
    onopenfile: () => void;
    /** Search shown when the view opens (the Full log item opens it on "log"). */
    initialQuery?: string;
    /** Opens the Syntax Colors tab, linked from editor.syntaxPalette (m1-syntax-palettes). */
    onsyntaxcolors?: () => void;
  }
  let {
    store,
    schema = SCHEMA,
    canOpenFile,
    onopenfile,
    initialQuery = "",
    onsyntaxcolors,
  }: Props = $props();

  let query = $state(untrack(() => initialQuery));
  /** Bumped on every layer change, so the rows are rebuilt. */
  let version = $state(0);
  /** Per key: why the last change was not saved. */
  let errors = $state<Record<string, string>>({});
  let search: HTMLInputElement;

  const rows = $derived.by(() => {
    void version;
    return buildRows(store, schema);
  });
  const shown = $derived(filterRows(rows, query));

  onMount(() => {
    search.focus();
    return store.onLayers(() => version++);
  });

  function writeError(error: unknown): string {
    const reason = error instanceof SettingsWriteError ? error.reason : "io";
    return t(`settingsView.error.${reason}`);
  }

  async function run(key: string, write: () => Promise<void>) {
    errors = Object.fromEntries(Object.entries(errors).filter(([k]) => k !== key));
    try {
      await write();
    } catch (error) {
      errors = { ...errors, [key]: writeError(error) };
    }
    version++;
  }

  const save = (row: SettingRow, value: unknown) =>
    run(row.key, () => store.update(row.key, value));

  function commitText(row: SettingRow, raw: string) {
    const parsed = parseInput(row.spec, raw);
    if (!parsed.ok) {
      errors = {
        ...errors,
        [row.key]: t("settingsView.invalidInput", {
          reason: t(`settings.reason.${parsed.reason}`),
        }),
      };
      return;
    }
    void save(row, parsed.value);
  }

  const id = (row: SettingRow, part: string) => `setting-${part}-${row.key}`;
</script>

<section class="settings" aria-labelledby="settings-heading">
  <header>
    <h2 id="settings-heading">{t("settingsView.tab")}</h2>
    <input
      bind:this={search}
      bind:value={query}
      type="search"
      class="search"
      aria-label={t("settingsView.search")}
      placeholder={t("settingsView.search")}
      aria-controls="settings-rows"
    />
    <button type="button" class="file" disabled={!canOpenFile} onclick={onopenfile}>
      {t("settingsView.openFile")}
    </button>
  </header>
  <p class="count" role="status">
    {#if shown.length === 0}
      {t("settingsView.empty", { query: query.trim() })}
    {:else}
      {t("settingsView.count", { shown: shown.length, total: rows.length })}
    {/if}
  </p>
  <ul id="settings-rows" class="rows">
    {#each shown as row (row.key)}
      {@const issue = row.issue ? describeIssue(row.issue) : null}
      {@const error = errors[row.key] ?? null}
      <li class="row" data-key={row.key} data-modified={row.modified}>
        <div class="heading">
          <label for={id(row, "control")} class="title">{row.title}</label>
          {#if row.modified}<span class="modified">{t("settingsView.modified")}</span>{/if}
          <code class="key">{row.key}</code>
        </div>
        <p class="description" id={id(row, "description")}>{row.description}</p>
        <div class="control">
          {#if row.control === "select"}
            <Dropdown
              id={id(row, "control")}
              describedby={id(row, "description")}
              options={row.options.map((o) => ({ value: String(o.value), label: o.label }))}
              value={String(row.value)}
              onchange={(value) =>
                void save(row, row.options.find((o) => String(o.value) === value)?.value)}
            />
          {:else if row.control === "checkbox"}
            <input
              id={id(row, "control")}
              type="checkbox"
              aria-describedby={id(row, "description")}
              checked={row.value === true}
              onchange={(event) => void save(row, event.currentTarget.checked)}
            />
          {:else if row.control === "number" || row.control === "text"}
            <input
              id={id(row, "control")}
              type="text"
              inputmode={row.control === "number" ? "decimal" : "text"}
              aria-describedby={id(row, "description")}
              aria-invalid={error ? "true" : undefined}
              value={String(row.value)}
              onchange={(event) => commitText(row, event.currentTarget.value)}
            />
            <span class="default">
              {t("settingsView.default", { value: showValue(row.spec.default) })}
            </span>
            {#if row.key === "editor.syntaxPalette" && onsyntaxcolors}
              <button type="button" class="link" onclick={onsyntaxcolors}>
                {t("settingsView.openSyntaxColors")}
              </button>
            {/if}
          {:else}
            <button
              id={id(row, "control")}
              type="button"
              aria-describedby={id(row, "description")}
              disabled={!canOpenFile}
              onclick={onopenfile}
            >
              {t("settingsView.editInFile")}
            </button>
          {/if}
          {#if row.modified}
            <button
              type="button"
              class="reset"
              aria-label={t("settingsView.resetLabel", { title: row.title })}
              onclick={() => void run(row.key, () => store.reset(row.key))}
            >
              {t("settingsView.reset")}
            </button>
          {/if}
        </div>
        {#if error}<p class="error" role="alert">{error}</p>{/if}
        {#if issue}<p class="issue">{issue}</p>{/if}
      </li>
    {/each}
  </ul>
</section>

<style>
  .settings {
    flex: 1;
    min-height: 0;
    overflow: auto;
    padding: 16px 24px;
  }
  header {
    display: flex;
    align-items: center;
    gap: 12px;
    flex-wrap: wrap;
  }
  h2 {
    margin: 0;
    font-size: 18px;
    font-weight: 600;
  }
  .search {
    flex: 1;
    min-width: 200px;
    max-width: 480px;
  }
  input,
  button {
    padding: 4px 8px;
    border: 1px solid var(--wb-border);
    border-radius: 6px;
    background: var(--wb-tab-active-bg);
    color: var(--wb-tab-text);
    font: inherit;
  }
  /* Drawn in the theme's colors: WebKitGTK's own box follows the desktop (m1-title-bar, THINK 12). */
  input[type="checkbox"] {
    appearance: none;
    -webkit-appearance: none;
    position: relative;
    width: 16px;
    height: 16px;
    margin: 0;
    padding: 0;
    border-radius: 4px;
    vertical-align: middle;
    cursor: pointer;
  }
  input[type="checkbox"]:checked {
    background: var(--wb-accent);
    border-color: var(--wb-accent);
  }
  input[type="checkbox"]:checked::after {
    content: "";
    position: absolute;
    left: 4.5px;
    top: 1.5px;
    width: 4px;
    height: 8px;
    border: solid var(--wb-tab-active-bg);
    border-width: 0 2px 2px 0;
    transform: rotate(45deg);
  }
  button:not(:disabled) {
    cursor: pointer;
  }
  input:focus-visible,
  button:focus-visible {
    outline: 2px solid var(--wb-accent);
    outline-offset: 1px;
  }
  .count {
    margin: 8px 0;
    color: var(--wb-editor-muted);
  }
  .rows {
    margin: 0;
    padding: 0;
    list-style: none;
    max-width: 760px;
  }
  .row {
    padding: 10px 0;
    border-bottom: 1px solid var(--wb-border);
  }
  .heading {
    display: flex;
    align-items: baseline;
    gap: 8px;
  }
  .title {
    font-weight: 600;
  }
  .modified {
    padding: 0 6px;
    border-radius: 4px;
    background: var(--wb-activity-active-bg);
    color: var(--wb-accent);
    font-size: 11px;
  }
  .key {
    color: var(--wb-editor-muted);
    font-size: 11px;
  }
  .description {
    margin: 4px 0 6px;
    color: var(--wb-editor-muted);
  }
  .control {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .default {
    color: var(--wb-editor-muted);
  }
  .error,
  .issue {
    margin: 6px 0 0;
    padding: 4px 8px;
    border-left: 3px solid var(--wb-warning-border);
    background: var(--wb-warning-bg);
    color: var(--wb-warning-text);
  }
</style>
