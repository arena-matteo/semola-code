<script lang="ts" module>
  export interface QuestionButton {
    id: string;
    label: string;
  }
</script>

<script lang="ts">
  // A question inside the app (xdg-portal-dialogs, THINK decision 3), used where the OS cannot
  // ask it (Linux without zenity): the same title, message and buttons as the OS's question.
  // The first button has the focus; Esc or a click outside answers `cancelId`; Tab stays inside.
  import { onMount } from "svelte";

  interface Props {
    title: string;
    message: string;
    buttons: QuestionButton[];
    /** The answer for Esc and a click outside. */
    cancelId: string;
    onanswer: (id: string) => void;
  }
  let { title, message, buttons, cancelId, onanswer }: Props = $props();

  let box: HTMLDivElement;

  onMount(() => box.querySelector<HTMLButtonElement>("button")?.focus());

  function onkeydown(event: KeyboardEvent) {
    if (event.key === "Escape") {
      onanswer(cancelId);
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
<div class="backdrop" onmousedown={(e) => (e.preventDefault(), onanswer(cancelId))}></div>
<div
  class="question"
  role="alertdialog"
  tabindex="-1"
  aria-modal="true"
  aria-labelledby="question-title"
  aria-describedby="question-message"
  bind:this={box}
  {onkeydown}
>
  <h2 id="question-title">{title}</h2>
  <p id="question-message">{message}</p>
  <div class="buttons">
    {#each buttons as button (button.id)}
      <button type="button" data-answer={button.id} onclick={() => onanswer(button.id)}>
        {button.label}
      </button>
    {/each}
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
    width: min(440px, calc(100vw - 32px));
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
    margin: 0 0 14px;
    color: var(--wb-editor-muted);
    font-size: 12px;
    overflow-wrap: anywhere;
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
