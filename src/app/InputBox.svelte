<script lang="ts">
  // A one-line input in the command palette's overlay (m1-log-access, owner decision: the marker
  // is typed here). Enter submits, Esc or a click outside cancels; the caller gives the focus back.
  import { onMount } from "svelte";

  interface Props {
    /** Accessible name of the box. */
    label: string;
    /** Shown inside the empty box and as its description. */
    prompt: string;
    maxLength?: number;
    onsubmit: (text: string) => void;
    oncancel: () => void;
  }
  let { label, prompt, maxLength, onsubmit, oncancel }: Props = $props();

  let value = $state("");
  let input: HTMLInputElement;

  onMount(() => input.focus());

  function onkeydown(event: KeyboardEvent) {
    if (event.key === "Enter") onsubmit(value);
    else if (event.key === "Escape") oncancel();
    else return;
    event.preventDefault();
    event.stopPropagation();
  }
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="backdrop" onmousedown={oncancel}></div>
<div class="box" role="dialog" aria-label={label}>
  <input
    bind:this={input}
    bind:value
    type="text"
    aria-label={label}
    aria-describedby="input-box-prompt"
    placeholder={prompt}
    maxlength={maxLength}
    autocomplete="off"
    spellcheck="false"
    {onkeydown}
  />
  <p id="input-box-prompt">{prompt}</p>
</div>

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 50;
  }
  .box {
    position: fixed;
    z-index: 51;
    top: 48px;
    left: 50%;
    transform: translateX(-50%);
    width: min(600px, calc(100vw - 32px));
    padding: 6px;
    border: 1px solid var(--wb-border);
    border-radius: 10px;
    background: var(--wb-editor-bg);
    color: var(--wb-editor-text);
    box-shadow: 0 10px 30px rgb(0 0 0 / 0.25);
  }
  input {
    box-sizing: border-box;
    width: 100%;
    padding: 6px 10px;
    border: 1px solid var(--wb-accent);
    border-radius: 6px;
    background: var(--wb-editor-bg);
    color: inherit;
    font: inherit;
    outline: none;
  }
  p {
    margin: 6px 4px 2px;
    color: var(--wb-editor-muted);
    font-size: 12px;
  }
</style>
