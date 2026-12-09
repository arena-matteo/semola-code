<script lang="ts">
  // The find box (m1-editing-essentials, THINK decision 4; owner decision: VS Code style). It
  // floats at the top right of the editor; the workbench owns the search state and runs the
  // actions, this component shows the fields and the buttons and handles their keys.
  import { onMount, tick, untrack } from "svelte";
  import { t } from "../lib/i18n";
  import type { FindOptions } from "../lib/editor/find";

  type Toggle = "caseSensitive" | "wholeWord" | "regexp" | "preserveCase";

  interface Props {
    options: FindOptions;
    showReplace: boolean;
    inSelection: boolean;
    /** "3 of 12", "No results", or "" with nothing to search. */
    count: string;
    /** A translated regex error, or null. */
    error: string | null;
    /** No Replace for read-only documents. */
    readOnly: boolean;
    /** Changes when the box is asked to take the focus (again): Find, or Replace when true. */
    focusRequest: { n: number; replace: boolean };
    /** Shortcut label of a command, "" when unbound. */
    keys: (command: string) => string;
    onsearch: () => void;
    ontoggle: (option: Toggle | "inSelection") => void;
    onnext: () => void;
    onprevious: () => void;
    onreplace: () => void;
    onreplaceall: () => void;
    onclose: () => void;
  }
  let {
    options = $bindable(),
    showReplace = $bindable(),
    inSelection,
    count,
    error,
    readOnly,
    focusRequest,
    keys,
    onsearch,
    ontoggle,
    onnext,
    onprevious,
    onreplace,
    onreplaceall,
    onclose,
  }: Props = $props();

  let findInput: HTMLInputElement;
  let replaceInput: HTMLInputElement | undefined = $state();

  const hint = (key: string, command: string) => t(key, { keys: keys(command) });

  async function focusField(replace: boolean) {
    await tick();
    const input = replace && replaceInput ? replaceInput : findInput;
    input.focus();
    input.select();
  }

  onMount(() => void focusField(untrack(() => focusRequest.replace)));

  let lastRequest = untrack(() => focusRequest.n);
  $effect(() => {
    if (focusRequest.n !== lastRequest) {
      lastRequest = focusRequest.n;
      void focusField(focusRequest.replace);
    }
  });

  function onFindKey(event: KeyboardEvent) {
    if (event.key === "Enter") {
      if (event.shiftKey) onprevious();
      else onnext();
    } else if (event.key === "Escape") {
      onclose();
    } else return;
    event.preventDefault();
    event.stopPropagation();
  }

  function onReplaceKey(event: KeyboardEvent) {
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && event.altKey) onreplaceall();
    else if (event.key === "Enter") onreplace();
    else if (event.key === "Escape") onclose();
    else return;
    event.preventDefault();
    event.stopPropagation();
  }
</script>

<div class="find-widget" role="dialog" aria-label={t("find.label")}>
  <button
    type="button"
    class="expand"
    aria-expanded={showReplace}
    aria-label={t("find.toggleReplace")}
    title={t("find.toggleReplace")}
    disabled={readOnly}
    onclick={() => (showReplace = !showReplace)}
  >
    <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true" class:open={showReplace}>
      <path d="M6 4l4 4-4 4" fill="none" stroke="currentColor" stroke-width="1.5" />
    </svg>
  </button>
  <div class="rows">
    <div class="row">
      <div class="field" class:invalid={error !== null}>
        <input
          bind:this={findInput}
          bind:value={options.search}
          type="text"
          aria-label={t("find.find")}
          placeholder={t("find.find")}
          aria-invalid={error ? "true" : undefined}
          aria-describedby={error ? "find-error" : undefined}
          autocomplete="off"
          spellcheck="false"
          oninput={onsearch}
          onkeydown={onFindKey}
        />
        <button
          type="button"
          class="option"
          aria-pressed={options.caseSensitive}
          aria-label={hint("find.matchCase", "toggleFindCaseSensitive")}
          title={hint("find.matchCase", "toggleFindCaseSensitive")}
          data-option="caseSensitive"
          onclick={() => ontoggle("caseSensitive")}
        >
          {t("find.glyph.case")}
        </button>
        <button
          type="button"
          class="option word"
          aria-pressed={options.wholeWord}
          aria-label={hint("find.wholeWord", "toggleFindWholeWord")}
          title={hint("find.wholeWord", "toggleFindWholeWord")}
          data-option="wholeWord"
          onclick={() => ontoggle("wholeWord")}
        >
          {t("find.glyph.word")}
        </button>
        <button
          type="button"
          class="option"
          aria-pressed={options.regexp}
          aria-label={hint("find.regex", "toggleFindRegex")}
          title={hint("find.regex", "toggleFindRegex")}
          data-option="regexp"
          onclick={() => ontoggle("regexp")}
        >
          .*
        </button>
      </div>
      <span class="count" role="status" aria-live="polite" data-find="count">{count}</span>
      <button
        type="button"
        class="icon"
        aria-label={hint("find.previous", "editor.action.previousMatchFindAction")}
        title={hint("find.previous", "editor.action.previousMatchFindAction")}
        data-find="previous"
        onclick={onprevious}
      >
        ↑
      </button>
      <button
        type="button"
        class="icon"
        aria-label={hint("find.next", "editor.action.nextMatchFindAction")}
        title={hint("find.next", "editor.action.nextMatchFindAction")}
        data-find="next"
        onclick={onnext}
      >
        ↓
      </button>
      <button
        type="button"
        class="icon"
        aria-pressed={inSelection}
        aria-label={hint("find.inSelection", "toggleFindInSelection")}
        title={hint("find.inSelection", "toggleFindInSelection")}
        data-option="inSelection"
        onclick={() => ontoggle("inSelection")}
      >
        ≡
      </button>
      <button
        type="button"
        class="icon"
        aria-label={t("find.close")}
        title={t("find.close")}
        data-find="close"
        onclick={onclose}
      >
        ×
      </button>
    </div>
    {#if error}
      <div class="error" id="find-error" role="alert">{error}</div>
    {/if}
    {#if showReplace && !readOnly}
      <div class="row">
        <div class="field">
          <input
            bind:this={replaceInput}
            bind:value={options.replace}
            type="text"
            aria-label={t("find.replace")}
            placeholder={t("find.replace")}
            autocomplete="off"
            spellcheck="false"
            onkeydown={onReplaceKey}
          />
          <button
            type="button"
            class="option"
            aria-pressed={options.preserveCase}
            aria-label={hint("find.preserveCase", "togglePreserveCase")}
            title={hint("find.preserveCase", "togglePreserveCase")}
            data-option="preserveCase"
            onclick={() => ontoggle("preserveCase")}
          >
            {t("find.glyph.preserve")}
          </button>
        </div>
        <button
          type="button"
          class="icon"
          aria-label={t("find.replaceOne")}
          title={t("find.replaceOne")}
          data-find="replace"
          onclick={onreplace}
        >
          ⇥
        </button>
        <button
          type="button"
          class="icon"
          aria-label={hint("find.replaceAllButton", "editor.action.replaceAll")}
          title={hint("find.replaceAllButton", "editor.action.replaceAll")}
          data-find="replaceAll"
          onclick={onreplaceall}
        >
          ⇶
        </button>
      </div>
    {/if}
  </div>
</div>

<style>
  .find-widget {
    position: absolute;
    top: 0;
    right: 18px;
    z-index: 10;
    display: flex;
    gap: 2px;
    padding: 4px 6px 4px 2px;
    border: 1px solid var(--wb-border);
    border-top: none;
    border-radius: 0 0 6px 6px;
    background: var(--wb-editor-bg);
    color: var(--wb-editor-text);
    box-shadow: 0 4px 12px rgb(0 0 0 / 0.2);
    font-size: 12px;
  }
  .rows {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 2px;
  }
  .field {
    display: flex;
    align-items: center;
    width: 260px;
    padding-right: 2px;
    border: 1px solid var(--wb-border);
    border-radius: 4px;
    background: var(--wb-editor-bg);
  }
  .field:focus-within {
    border-color: var(--wb-accent);
  }
  .field.invalid {
    border-color: var(--wb-warning-border);
  }
  input {
    flex: 1;
    min-width: 0;
    padding: 3px 6px;
    border: none;
    background: transparent;
    color: inherit;
    font: inherit;
    outline: none;
  }
  button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 22px;
    height: 22px;
    padding: 0 3px;
    border: 1px solid transparent;
    border-radius: 4px;
    background: none;
    color: inherit;
    font: inherit;
    cursor: pointer;
  }
  button:hover:not(:disabled),
  button:focus-visible {
    background: var(--wb-activity-active-bg);
    outline: none;
  }
  button[aria-pressed="true"] {
    border-color: var(--wb-accent);
    background: var(--wb-activity-active-bg);
  }
  button:disabled {
    opacity: 0.4;
    cursor: default;
  }
  .option {
    min-width: 20px;
    height: 18px;
    font-size: 11px;
  }
  .word {
    text-decoration: underline;
  }
  .expand {
    align-self: stretch;
    height: auto;
    min-width: 16px;
  }
  .expand svg {
    transition: transform 0.1s;
  }
  .expand svg.open {
    transform: rotate(90deg);
  }
  .count {
    min-width: 64px;
    padding: 0 4px;
    color: var(--wb-editor-muted);
    white-space: nowrap;
  }
  .error {
    max-width: 260px;
    padding: 2px 6px;
    border: 1px solid var(--wb-warning-border);
    border-radius: 4px;
    font-size: 11px;
  }
</style>
