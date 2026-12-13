<script lang="ts">
  // The Syntax Colors tab (m1-syntax-palettes, THINK decision 5): the palettes at the left, the
  // one being edited at the right: a scope (General or one language), the 32 categories with a
  // light and a dark color each (unset: the inherited color, shown dimmed), a preview of a sample
  // in both variants and a warning where the contrast with the editor background is below 4.5:1.
  // Edits are saved after a short pause and applied at once (open files too).
  import { onDestroy, untrack } from "svelte";
  import { EditorState } from "@codemirror/state";
  import { EditorView } from "@codemirror/view";
  import { t } from "../lib/i18n";
  import {
    SYNTAX_CATEGORIES,
    categoryVariable,
    syntaxColors,
    type CategoryId,
    type SyntaxCategory,
  } from "../lib/editor/syntax";
  import {
    paletteId,
    PALETTE_VERSION,
    type SyntaxPalette,
    type Variant,
  } from "../lib/editor/palettes";
  import { applyHighlight, highlightExtensions } from "../lib/editor/highlight";
  import { sampleFor } from "../lib/editor/palette-samples";
  import type { PaletteController } from "./style/syntax-palette-controller";
  import { resolveTheme, applyPalette, type ThemeState } from "./style/scheme";
  import type { ThemeFamily } from "./style/bundled-themes";
  import type { Palette } from "./style/themes";
  import { contrast } from "./style/tokens";
  import Dropdown from "./Dropdown.svelte";
  import { exportPalette, importPalette } from "./style/palette-import";
  import {
    isLarge,
    isTooLarge,
    pickOpenFile,
    pickSaveFile,
    readFile,
    writeFile,
  } from "../lib/ipc/files";
  import type { ReadResult } from "../lib/ipc/types";
  import { parseJsonc } from "../lib/ui/jsonc";
  import { logEvent, type EventFields } from "../lib/log";
  import ColorPicker from "./ColorPicker.svelte";

  interface Theme {
    current(): ThemeState;
    families(): readonly ThemeFamily[];
    onChange(listener: (state: ThemeState) => void): () => void;
  }
  interface Props {
    controller: PaletteController;
    theme: Theme;
    /** Languages that have syntax colors, for the scope. */
    languages: readonly { id: string; name: string }[];
    /** Makes a palette the active one ("" = the theme's colors), through the setting. */
    onuse: (id: string) => Promise<void>;
    /** The setting's current value. */
    active: string;
    /** Wait before saving an edit (ms); 0 in tests. */
    saveDelay?: number;
    /** The files of export and import; the Tauri dialogs and file commands when not given. */
    files?: PaletteFiles;
    log?: (name: string, fields?: EventFields) => unknown;
  }
  interface PaletteFiles {
    pickSave(title: string, suggested: string): Promise<string | null>;
    write(path: string, text: string): Promise<unknown>;
    pickOpen(title: string): Promise<string | null>;
    read(path: string): Promise<ReadResult>;
  }
  const tauriFiles: PaletteFiles = {
    pickSave: (title, suggested) => pickSaveFile(title, suggested),
    write: (path, text) => writeFile(path, text, { encoding: "UTF-8", bom: false, eol: "lf" }),
    pickOpen: (title) => pickOpenFile(title),
    // At most 1 MB: a larger file is not read.
    read: (path) => readFile(path, "UTF-8", { largeMb: 1, maxMb: 1 }),
  };
  let {
    controller,
    theme,
    languages,
    onuse,
    active,
    saveDelay = 400,
    files = tauriFiles,
    log = logEvent,
  }: Props = $props();

  const GROUPS: [string, CategoryId[]][] = [
    ["comments", ["comment", "docComment"]],
    ["keywords", ["keyword", "controlKeyword", "definitionKeyword", "modifier", "atom"]],
    ["strings", ["string", "escape", "regexp", "number"]],
    ["types", ["type", "primitiveType", "className", "namespace"]],
    ["variables", ["variable", "variableDefinition", "constant", "property"]],
    ["functions", ["functionCall", "functionDefinition", "method"]],
    ["operators", ["operator", "derefOperator", "punctuation", "bracket"]],
    ["markup", ["tag", "attribute", "heading", "link"]],
    ["other", ["meta", "invalid"]],
  ];
  const VARIANTS: Variant[] = ["light", "dark"];
  const categories = new Map<string, SyntaxCategory>(SYNTAX_CATEGORIES.map((c) => [c.id, c]));

  // The controller and the theme are the app's, fixed for the tab's life.
  const palettes = untrack(() => controller.palettes);
  let themeState = $state(untrack(() => theme.current()));
  const stopTheme = untrack(() => theme.onChange((s) => (themeState = s)));
  let selectedId = $state(untrack(() => active || ($palettes[0]?.id ?? "")));
  let draft = $state<SyntaxPalette | null>(null);
  let scope = $state("");
  let picker = $state<{ category: CategoryId; variant: Variant } | null>(null);
  let confirmDelete = $state(false);
  let message = $state("");
  let timer: ReturnType<typeof setTimeout> | undefined;

  // The palette shown follows the selection; edits live in the draft until saved.
  $effect(() => {
    const id = selectedId;
    const found = $palettes.find((p) => p.id === id) ?? null;
    untrack(() => {
      if (draft?.id !== id) draft = found ? structuredClone($state.snapshot(found)) : null;
    });
  });

  const themePalette = (variant: Variant): Palette =>
    resolveTheme(theme.families(), themeState.family, variant).theme.palette;
  const themeColors = $derived({ light: themePalette("light"), dark: themePalette("dark") });
  const tokenKey = (token: string) =>
    `syntax${token[0]!.toUpperCase()}${token.slice(1)}` as keyof Palette;

  /** The color a category shows for a variant in the scope, and whether the scope sets it. */
  function resolve(id: CategoryId, variant: Variant): { color: string; own: boolean } {
    const own = scope ? draft?.languages[scope]?.[variant][id] : draft?.[variant][id];
    if (own) return { color: own, own: true };
    if (scope && draft?.[variant][id]) return { color: draft[variant][id]!, own: false };
    const c = categories.get(id)!;
    if (c.parent) return { color: resolve(c.parent as CategoryId, variant).color, own: false };
    return { color: themeColors[variant][tokenKey(c.token)], own: false };
  }

  function edit(change: (p: SyntaxPalette) => void) {
    if (!draft) return;
    change(draft);
    clearTimeout(timer);
    const snapshot = structuredClone($state.snapshot(draft)) as SyntaxPalette;
    timer = setTimeout(() => void save(snapshot), saveDelay);
  }
  async function save(p: SyntaxPalette) {
    try {
      await controller.save(p);
    } catch {
      message = t("syntaxColors.saveFailed");
    }
  }
  function setColor(id: CategoryId, variant: Variant, color: string | null) {
    edit((p) => {
      const target = scope ? (p.languages[scope] ??= { light: {}, dark: {} })[variant] : p[variant];
      if (color) target[id] = color;
      else delete target[id];
      if (
        scope &&
        !Object.keys(p.languages[scope]!.light).length &&
        !Object.keys(p.languages[scope]!.dark).length
      )
        delete p.languages[scope];
    });
  }

  function uniqueId(name: string) {
    const base = paletteId(name);
    const taken = new Set($palettes.map((p) => p.id));
    let id = base;
    for (let n = 2; taken.has(id); n++) id = `${base.slice(0, 60)}-${n}`;
    return id;
  }
  async function create(from: SyntaxPalette | null) {
    const name = from
      ? t("syntaxColors.copyName", { name: from.name })
      : t("syntaxColors.newName", { n: $palettes.length + 1 });
    const p: SyntaxPalette = from
      ? { ...structuredClone($state.snapshot(from)), id: uniqueId(name), name }
      : { version: PALETTE_VERSION, id: uniqueId(name), name, light: {}, dark: {}, languages: {} };
    delete p.theme;
    await save(p);
    selectedId = p.id;
  }
  async function remove() {
    if (!draft) return;
    const id = draft.id;
    confirmDelete = false;
    try {
      await controller.remove(id);
      if (active === id) await onuse("");
      selectedId = $palettes[0]?.id ?? "";
    } catch {
      message = t("syntaxColors.deleteFailed");
    }
  }
  /** Export (THINK 7): the palette's JSON to a file the user picks. */
  async function exportDraft() {
    if (!draft) return;
    const p = structuredClone($state.snapshot(draft)) as SyntaxPalette;
    try {
      const path = await files.pickSave(
        t("syntaxColors.exportTitle"),
        `${p.id}.semola-palette.json`,
      );
      if (path === null) return;
      await files.write(path, exportPalette(p));
      log("palette.export", { id: p.id, outcome: "saved" });
      message = t("syntaxColors.exported", { name: p.name });
    } catch {
      log("palette.export", { id: p.id, outcome: "failed" });
      message = t("syntaxColors.exportFailed");
    }
  }

  /** Import (THINK 7): our format or a VS Code theme's syntax colors, as a new palette. */
  async function importFile() {
    let path: string | null;
    try {
      path = await files.pickOpen(t("syntaxColors.importTitle"));
    } catch {
      message = t("syntaxColors.importFailed");
      return;
    }
    if (path === null) return;
    const fail = (reason: string) => {
      log("palette.import", { outcome: "failed", reason });
      message = t(
        reason === "tooLarge" ? "syntaxColors.importTooLarge" : "syntaxColors.importFailed",
      );
    };
    let result: ReadResult;
    try {
      result = await files.read(path);
    } catch {
      fail("unreadable");
      return;
    }
    if (isTooLarge(result) || isLarge(result)) return fail("tooLarge");
    let json: unknown;
    try {
      json = parseJsonc(result.text);
    } catch {
      return fail("json");
    }
    const name = t("syntaxColors.importedName", { n: $palettes.length + 1 });
    const known = new Set(languages.map((l) => l.id));
    const imported = importPalette(json, { id: "x", name, isLanguage: (id) => known.has(id) });
    if (!imported) return fail("format");
    const p = { ...imported.palette, id: uniqueId(imported.palette.name) };
    await save(p);
    selectedId = p.id;
    log("palette.import", {
      outcome: "imported",
      source: imported.source,
      colors: imported.colors,
      ignored: imported.ignored,
    });
    message = t("syntaxColors.imported", {
      name: p.name,
      colors: imported.colors,
      ignored: imported.ignored,
    });
  }

  function toggleAdjustments() {
    edit((p) => {
      if (p.theme === themeState.family) delete p.theme;
      else p.theme = themeState.family;
    });
    clearTimeout(timer);
    void save(structuredClone($state.snapshot(draft!)) as SyntaxPalette);
  }

  // The preview: a read-only editor per variant, with the theme of that variant and every
  // category's resolved color set on the editor itself (so the active palette does not leak in).
  let previews: Partial<Record<Variant, HTMLDivElement>> = $state({});
  const views: Partial<Record<Variant, EditorView>> = {};
  let viewsMade = $state(0);
  const sample = $derived(sampleFor(scope));
  $effect(() => {
    const { language, text } = sample;
    for (const variant of VARIANTS) {
      const parent = previews[variant];
      if (!parent) continue;
      views[variant]?.destroy();
      const view = new EditorView({
        parent,
        state: EditorState.create({
          doc: text,
          extensions: [highlightExtensions(), syntaxColors(), EditorView.editable.of(false)],
        }),
      });
      views[variant] = view;
      void applyHighlight(view, { language, large: false });
    }
    untrack(() => viewsMade++);
  });
  /** Sets the theme of each variant and every category's resolved color on its preview. */
  function paint() {
    // Every edit, the scope, the theme and new preview editors repaint.
    void viewsMade;
    void scope;
    void $state.snapshot(draft);
    for (const variant of VARIANTS) {
      const view = views[variant];
      if (!view) continue;
      applyPalette(view.dom, variant, themeColors[variant]);
      for (const c of SYNTAX_CATEGORIES)
        view.dom.style.setProperty(categoryVariable(c.id), resolve(c.id, variant).color);
    }
  }
  $effect(paint);

  onDestroy(() => {
    stopTheme();
    for (const v of Object.values(views)) v?.destroy();
    if (timer && draft) {
      clearTimeout(timer);
      void save(structuredClone($state.snapshot(draft)) as SyntaxPalette);
    }
  });

  const scopeOptions = $derived([
    { value: "", label: t("syntaxColors.general") },
    ...languages.map((l) => ({ value: l.id, label: l.name })),
  ]);
  const swatches = $derived(
    SYNTAX_CATEGORIES.map((c) => themeColors[themeState.scheme][tokenKey(c.token)]),
  );
</script>

<div class="syntax-colors">
  <aside class="list" aria-label={t("syntaxColors.palettes")}>
    <h2>{t("syntaxColors.title")}</h2>
    <ul role="listbox" aria-label={t("syntaxColors.palettes")}>
      <li>
        <button
          type="button"
          class="palette"
          class:active={active === ""}
          aria-current={active === "" ? "true" : undefined}
          onclick={() => void onuse("")}
        >
          {t("syntaxColors.themeColors")}
          {#if active === ""}<span class="badge">{t("syntaxColors.inUse")}</span>{/if}
        </button>
      </li>
      {#each $palettes as p (p.id)}
        <li role="option" aria-selected={p.id === selectedId}>
          <button
            type="button"
            class="palette"
            class:selected={p.id === selectedId}
            data-id={p.id}
            onclick={() => {
              selectedId = p.id;
              confirmDelete = false;
            }}
          >
            {p.name}
            {#if p.id === active}<span class="badge">{t("syntaxColors.inUse")}</span>{/if}
            {#if p.theme}<span class="badge">
                {t("syntaxColors.adjusts", { theme: p.theme })}
              </span>{/if}
          </button>
        </li>
      {/each}
    </ul>
    <div class="actions">
      <button type="button" onclick={() => void create(null)}>{t("syntaxColors.new")}</button>
      <button type="button" disabled={!draft} onclick={() => draft && void create(draft)}>
        {t("syntaxColors.duplicate")}
      </button>
      <button type="button" onclick={() => void importFile()}>{t("syntaxColors.import")}</button>
    </div>
    {#if message}<p class="message" role="status">{message}</p>{/if}
  </aside>

  {#if draft}
    <section class="editor" aria-label={draft.name}>
      <div class="head">
        <input
          class="name"
          type="text"
          aria-label={t("syntaxColors.name")}
          value={draft.name}
          onchange={(e) => {
            const name = e.currentTarget.value.trim().slice(0, 80);
            if (name) edit((p) => (p.name = name));
          }}
        />
        <button
          type="button"
          class="use"
          disabled={active === draft.id}
          onclick={() => void onuse(draft!.id)}
        >
          {active === draft.id ? t("syntaxColors.inUse") : t("syntaxColors.use")}
        </button>
        <button
          type="button"
          aria-pressed={draft.theme === themeState.family}
          onclick={toggleAdjustments}
        >
          {t("syntaxColors.adjustmentsOf", { theme: themeState.family })}
        </button>
        <button type="button" onclick={() => void exportDraft()}>{t("syntaxColors.export")}</button>
        {#if confirmDelete}
          <span class="confirm" role="group" aria-label={t("syntaxColors.deleteAsk")}>
            {t("syntaxColors.deleteAsk")}
            <button type="button" class="danger" onclick={() => void remove()}>
              {t("syntaxColors.delete")}
            </button>
            <button type="button" onclick={() => (confirmDelete = false)}>
              {t("syntaxColors.keep")}
            </button>
          </span>
        {:else}
          <button type="button" onclick={() => (confirmDelete = true)}>
            {t("syntaxColors.delete")}
          </button>
        {/if}
      </div>
      <div class="scope">
        <span id="syntax-scope-label">{t("syntaxColors.scope")}</span>
        <Dropdown
          id="syntax-scope"
          options={scopeOptions}
          value={scope}
          describedby="syntax-scope-label"
          onchange={(value) => (scope = value)}
        />
      </div>

      <div class="body">
        <div class="categories">
          <div class="columns" aria-hidden="true">
            <span></span><span>{t("syntaxColors.light")}</span><span>{t("syntaxColors.dark")}</span>
          </div>
          {#each GROUPS as [group, ids] (group)}
            <h3>{t(`syntaxColors.group.${group}`)}</h3>
            {#each ids as id (id)}
              <div class="category" data-category={id}>
                <span class="label">{t(`syntaxColors.category.${id}`)}</span>
                {#each VARIANTS as variant (variant)}
                  {@const r = resolve(id, variant)}
                  {@const ratio = contrast(r.color, themeColors[variant].editorBg)}
                  <span class="cell">
                    <button
                      type="button"
                      class="swatch"
                      class:inherited={!r.own}
                      data-variant={variant}
                      style:background-color={r.color}
                      aria-label={t("syntaxColors.colorOf", {
                        category: t(`syntaxColors.category.${id}`),
                        variant: t(`syntaxColors.${variant}`),
                        color: r.color,
                      })}
                      title={r.own ? r.color : t("syntaxColors.inherited", { color: r.color })}
                      onclick={() => (picker = { category: id, variant })}
                    ></button>
                    {#if ratio < 4.5}
                      <span
                        class="warn"
                        role="img"
                        aria-label={t("syntaxColors.lowContrast", { ratio: ratio.toFixed(1) })}
                        title={t("syntaxColors.lowContrast", { ratio: ratio.toFixed(1) })}
                      >
                        ⚠
                      </span>
                    {/if}
                    {#if r.own}
                      <button
                        type="button"
                        class="reset"
                        aria-label={t("syntaxColors.reset")}
                        title={t("syntaxColors.reset")}
                        onclick={() => setColor(id, variant, null)}
                      >
                        ↺
                      </button>
                    {/if}
                    {#if picker?.category === id && picker.variant === variant}
                      <ColorPicker
                        value={r.color}
                        {swatches}
                        label={t("syntaxColors.colorOf", {
                          category: t(`syntaxColors.category.${id}`),
                          variant: t(`syntaxColors.${variant}`),
                          color: r.color,
                        })}
                        onpick={(color) => {
                          setColor(id, variant, color);
                          picker = null;
                        }}
                        oncancel={() => (picker = null)}
                      />
                    {/if}
                  </span>
                {/each}
              </div>
            {/each}
          {/each}
        </div>
        <div class="preview" aria-label={t("syntaxColors.preview")}>
          {#each VARIANTS as variant (variant)}
            <figure>
              <figcaption>{t(`syntaxColors.${variant}`)}</figcaption>
              <div class="sample" data-variant={variant} bind:this={previews[variant]}></div>
            </figure>
          {/each}
        </div>
      </div>
    </section>
  {:else}
    <section class="empty">
      <p>{t("syntaxColors.empty")}</p>
    </section>
  {/if}
</div>

<style>
  .syntax-colors {
    display: flex;
    height: 100%;
    min-height: 0;
    background: var(--wb-editor-bg);
    color: var(--wb-editor-text);
  }
  .list {
    width: 220px;
    flex: none;
    padding: 12px;
    border-right: 1px solid var(--wb-border);
    background: var(--wb-sidebar-bg);
    color: var(--wb-sidebar-text);
    overflow-y: auto;
  }
  h2 {
    margin: 0 0 8px;
    font-size: 15px;
  }
  h3 {
    margin: 12px 0 4px;
    font-size: 12px;
    text-transform: uppercase;
    color: var(--wb-editor-muted);
  }
  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .palette {
    width: 100%;
    text-align: left;
    display: flex;
    gap: 6px;
    align-items: center;
    flex-wrap: wrap;
    padding: 5px 8px;
    margin: 1px 0;
    border: none;
    border-radius: 5px;
    background: transparent;
    color: inherit;
    font: inherit;
    cursor: pointer;
  }
  .palette.selected {
    background: var(--wb-selection-bg);
  }
  .badge {
    font-size: 11px;
    padding: 0 5px;
    border-radius: 8px;
    border: 1px solid var(--wb-border);
    color: var(--wb-sidebar-muted);
  }
  .actions,
  .head,
  .scope {
    display: flex;
    gap: 6px;
    flex-wrap: wrap;
    align-items: center;
    margin-top: 8px;
  }
  .editor {
    flex: 1;
    min-width: 0;
    padding: 12px 16px;
    overflow-y: auto;
  }
  .empty {
    flex: 1;
    padding: 24px;
    color: var(--wb-editor-muted);
  }
  button,
  .name {
    padding: 4px 8px;
    border: 1px solid var(--wb-border);
    border-radius: 6px;
    background: var(--wb-tab-active-bg);
    color: var(--wb-tab-text);
    font: inherit;
  }
  button:not(:disabled) {
    cursor: pointer;
  }
  button[aria-pressed="true"] {
    border-color: var(--wb-accent);
  }
  button:focus-visible,
  .name:focus-visible {
    outline: 2px solid var(--wb-accent);
    outline-offset: 1px;
  }
  .danger:hover {
    background: #c42b1c;
    color: #fff;
  }
  .name {
    font-weight: 600;
    min-width: 200px;
  }
  .body {
    display: flex;
    gap: 16px;
    align-items: flex-start;
    flex-wrap: wrap;
  }
  .categories {
    min-width: 340px;
  }
  .columns,
  .category {
    display: grid;
    grid-template-columns: 180px 80px 80px;
    align-items: center;
    gap: 6px;
  }
  .columns {
    font-size: 11px;
    color: var(--wb-editor-muted);
    margin-top: 8px;
  }
  .cell {
    position: relative;
    display: flex;
    align-items: center;
    gap: 3px;
  }
  .swatch {
    width: 32px;
    height: 20px;
    padding: 0;
    border-radius: 4px;
  }
  .swatch.inherited {
    opacity: 0.55;
    border-style: dashed;
  }
  .reset {
    padding: 0 4px;
    border: none;
    background: transparent;
    color: var(--wb-editor-muted);
  }
  .warn {
    color: var(--wb-warning-text);
    font-size: 12px;
  }
  .preview {
    flex: 1;
    min-width: 300px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  figure {
    margin: 0;
  }
  figcaption {
    font-size: 11px;
    color: var(--wb-editor-muted);
    margin-bottom: 2px;
  }
  .sample {
    border: 1px solid var(--wb-border);
    border-radius: 6px;
    overflow: hidden;
    font-size: 12px;
  }
  .message {
    color: var(--wb-warning-text);
  }
</style>
