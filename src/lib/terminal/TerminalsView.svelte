<script lang="ts">
  // Every open terminal, the active one shown (m1-terminal-panel CR-001, THINK r3 2): each keeps
  // its own view mounted while hidden, so its shell, text and scroll position stay.
  import type { Binding } from "../commands/keymap";
  import type { TerminalViewApi } from "./commands";
  import type { Spawn } from "./session";
  import TerminalView from "./TerminalView.svelte";
  import type { Terminals } from "./terminals";

  interface Props {
    terminals: Terminals;
    mac: boolean;
    bindings: readonly Binding[];
    /** A terminal takes the keyboard once it is ready (it was opened by a command). */
    autofocus?: boolean;
    /** Debug builds' e2e line, typed in the first terminal only. */
    e2eInput?: string;
    /** The next (+1) or previous (-1) terminal was asked for from inside one. */
    onstep?: (delta: 1 | -1) => void;
    /** Replaces the IPC client (tests). */
    spawn?: Spawn;
  }
  let { terminals, mac, bindings, autofocus = false, e2eInput, onstep, spawn }: Props = $props();

  const first = 1;
  const views: Record<number, TerminalViewApi | undefined> = $state({});

  /** The active terminal's view, once it is mounted. */
  export function active(): TerminalViewApi | null {
    const key = terminals.state().active;
    return (key === null ? null : views[key]) ?? null;
  }
</script>

{#each $terminals.list as entry (entry.key)}
  <div
    class="item"
    class:hidden={entry.key !== $terminals.active}
    role="tabpanel"
    id={`terminal-panel-${entry.key}`}
    aria-labelledby={`terminal-tab-${entry.key}`}
  >
    <!-- One brought back at start has no shell until it is shown. -->
    {#if !entry.waiting}
      <TerminalView
        bind:this={views[entry.key]}
        cwd={entry.cwd}
        {mac}
        {bindings}
        {autofocus}
        e2eInput={entry.key === first ? e2eInput : undefined}
        onended={(ended) => terminals.setEnded(entry.key, ended)}
        {onstep}
        {spawn}
      />
    {/if}
  </div>
{/each}

<style>
  .item {
    flex: 1;
    min-width: 0;
    min-height: 0;
    display: flex;
  }
  .hidden {
    display: none;
  }
</style>
