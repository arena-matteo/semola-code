<script lang="ts">
  // The install question for zenity (xdg-portal-dialogs, THINK decision 6), inside the app since
  // the OS cannot ask it: what zenity is for, the command for this system (or a generic sentence),
  // Copy, Check again, No. Esc or a click outside means "not now". Tab stays inside.
  import { onMount } from "svelte";
  import { t } from "../lib/i18n";
  import type { InstallActions, InstallOutcome } from "./questions";

  interface Props {
    actions: InstallActions;
    onclose: (outcome: InstallOutcome) => void;
  }
  let { actions, onclose }: Props = $props();

  let box: HTMLDivElement;
  let note = $state("");

  onMount(() => box.querySelector<HTMLButtonElement>("button")?.focus());

  async function copy() {
    try {
      await actions.copy();
      note = t("question.zenity.copied");
    } catch {
      note = t("question.zenity.copyFailed");
    }
  }

  async function check() {
    if (await actions.check()) onclose("installed");
    else note = t("question.zenity.notFound");
  }

  function onkeydown(event: KeyboardEvent) {
    if (event.key === "Escape") {
      onclose("later");
    } else if (event.key === "Tab") {
      const all = [...box.querySelectorAll<HTMLButtonElement>("button")];
      const at = all.indexOf(document.activeElement as HTMLButtonElement);
      const next = (at + (event.shiftKey ? all.length - 1 : 1)) % all.length;
      all[next]?.focus();
    } else {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
  }
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="backdrop" onmousedown={(e) => (e.preventDefault(), onclose("later"))}></div>
<div
  class="question"
  role="alertdialog"
  tabindex="-1"
  aria-modal="true"
  aria-labelledby="zenity-title"
  aria-describedby="zenity-message"
  bind:this={box}
  {onkeydown}
>
  <h2 id="zenity-title">{t("question.zenity.title")}</h2>
  <p id="zenity-message">{t("question.zenity.message")}</p>
  {#if actions.command}
    <code class="command">{actions.command}</code>
  {:else}
    <p class="generic">{t("question.zenity.generic")}</p>
  {/if}
  <p class="hint">{t("question.zenity.settings")}</p>
  <p class="note" role="status">{note}</p>
  <div class="buttons">
    {#if actions.command}
      <button type="button" data-action="copy" onclick={copy}>{t("question.zenity.copy")}</button>
    {/if}
    <button type="button" data-action="check" onclick={check}>{t("question.zenity.check")}</button>
    <button type="button" data-action="decline" onclick={() => onclose("declined")}>
      {t("question.zenity.no")}
    </button>
  </div>
</div>

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 60;
  }
  .question {
    position: fixed;
    z-index: 61;
    top: 48px;
    left: 50%;
    transform: translateX(-50%);
    width: min(480px, calc(100vw - 32px));
    padding: 14px 16px 12px;
    border: 1px solid var(--wb-border);
    border-radius: 10px;
    background: var(--wb-editor-bg);
    color: var(--wb-editor-text);
    box-shadow: 0 10px 30px rgb(0 0 0 / 0.25);
  }
  h2 {
    margin: 0 0 6px;
    font-size: 13px;
    font-weight: 600;
  }
  p {
    margin: 0 0 10px;
    color: var(--wb-editor-muted);
    font-size: 12px;
    overflow-wrap: anywhere;
  }
  .command {
    display: block;
    margin: 0 0 10px;
    padding: 6px 8px;
    border: 1px solid var(--wb-border);
    border-radius: 6px;
    font-family: var(--wb-mono, monospace);
    font-size: 12px;
    user-select: all;
  }
  .note {
    min-height: 1em;
    color: var(--wb-editor-text);
  }
  .buttons {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }
  button {
    padding: 4px 12px;
    border: 1px solid var(--wb-border);
    border-radius: 6px;
    background: var(--wb-editor-bg);
    color: inherit;
    font: inherit;
    font-size: 12px;
    cursor: pointer;
  }
  button:first-child {
    border-color: var(--wb-accent);
  }
  button:focus-visible {
    outline: 2px solid var(--wb-accent);
    outline-offset: 1px;
  }
</style>
