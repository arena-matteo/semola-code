<script lang="ts">
  // The terminal in the bottom panel (m1-terminal-panel, THINK decision 2): xterm.js with fit,
  // unicode11, web-links and search, loaded on first mount (not at the app's start), driven by a
  // TerminalSession. Keys follow keys.ts; colors follow the theme (theme.ts).
  import { onDestroy, onMount } from "svelte";
  import { t } from "../i18n";
  import type { Binding } from "../commands/keymap";
  import { openUrl } from "../ipc/terminal";
  import { logEvent } from "../log";
  import { keyAction } from "./keys";
  import { TerminalSession, type Spawn } from "./session";
  import { terminalOptions } from "./options.svelte";
  import { createPainter, type Painter } from "./painter";
  import { currentColors, currentTextColors } from "./theme";

  interface Props {
    /** The working folder: a workspace folder, or none for the home folder. */
    cwd?: string;
    mac: boolean;
    bindings: readonly Binding[];
    /** Takes the keyboard once xterm is ready (the terminal was opened by a command). */
    autofocus?: boolean;
    /** Debug builds' e2e line (SEMOLA_E2E_TERMINAL_INPUT): typed once the shell has spoken. */
    e2eInput?: string;
    /** Its shell has ended, or a new one is starting (CR-001). */
    onended?: (ended: boolean) => void;
    /** The next (+1) or previous (-1) terminal was asked for with its keys (CR-001). */
    onstep?: (delta: 1 | -1) => void;
    /** Replaces the IPC client (tests). */
    spawn?: Spawn;
  }
  let { cwd, mac, bindings, autofocus = false, e2eInput, onended, onstep, spawn }: Props = $props();

  type XTerm = import("@xterm/xterm").Terminal;
  type Fit = import("@xterm/addon-fit").FitAddon;
  type Search = import("@xterm/addon-search").SearchAddon;

  const FONT =
    'ui-monospace, SFMono-Regular, Menlo, Consolas, "DejaVu Sans Mono", "Liberation Mono", monospace';

  let host: HTMLDivElement;
  let term: XTerm | null = null;
  let fit: Fit | null = null;
  let search: Search | null = null;
  let session: TerminalSession | null = null;
  let painter: Painter | null = null;
  let e2eTyped = false;
  let resizeObserver: ResizeObserver | null = null;
  let themeObserver: MutationObserver | null = null;
  let destroyed = false;

  let findOpen = $state(false);
  let query = $state("");
  let findInput: HTMLInputElement | undefined = $state();

  function refit(): void {
    if (!term || !fit || !host || host.clientWidth === 0 || host.clientHeight === 0) return;
    try {
      fit.fit();
    } catch {
      // Not laid out yet.
    }
  }

  function copySelection(): void {
    const text = term?.getSelection() ?? "";
    if (!text) return;
    // xterm fills the clipboard on the copy event of its text area; the API is the fallback.
    if (!document.execCommand?.("copy")) void navigator.clipboard?.writeText(text);
  }

  onMount(() => {
    void start().catch((e) => {
      // xterm could not load or start (a test page without layout, a broken install): the panel
      // stays empty rather than breaking the workbench.
      void logEvent("terminal.viewError", { error: String(e) }, "error");
    });
  });

  async function start(): Promise<void> {
    const [{ Terminal }, { FitAddon }, { SearchAddon }, { WebLinksAddon }, { Unicode11Addon }] =
      await Promise.all([
        import("@xterm/xterm"),
        import("@xterm/addon-fit"),
        import("@xterm/addon-search"),
        import("@xterm/addon-web-links"),
        import("@xterm/addon-unicode11"),
        import("@xterm/xterm/css/xterm.css"),
      ]);
    if (destroyed) return;
    term = new Terminal({
      fontFamily: FONT,
      fontSize: 13,
      cursorBlink: true,
      scrollback: 5000,
      allowProposedApi: true,
      theme: currentColors(),
      // As VS Code: a color too close to the background is moved until it can be read (CR-002).
      minimumContrastRatio: 4.5,
      macOptionIsMeta: false,
    });
    fit = new FitAddon();
    search = new SearchAddon();
    term.loadAddon(fit);
    term.loadAddon(search);
    term.loadAddon(new WebLinksAddon((_event, uri) => void openUrl(uri).catch(() => undefined)));
    term.loadAddon(new Unicode11Addon());
    term.unicode.activeVersion = "11";
    term.open(host);
    refit();

    const screen = term;
    term.attachCustomKeyEventHandler((e) => {
      if (e.type !== "keydown") return true;
      const action = keyAction(e, { mac, hasSelection: screen.hasSelection(), bindings });
      switch (action) {
        case "copy":
          copySelection();
          e.preventDefault();
          return false;
        case "find":
          openFind();
          e.preventDefault();
          return false;
        case "none":
          e.preventDefault();
          return false;
        case "next":
        case "previous":
          e.preventDefault();
          onstep?.(action === "next" ? 1 : -1);
          return false;
        case "paste":
          // The browser pastes into xterm's text area, which sends the text as input.
          return false;
        case "app":
          return false;
        default:
          return true;
      }
    });
    try {
      painter = createPainter(term, currentTextColors(), terminalOptions.colorText);
    } catch (e) {
      // Colors are a convenience: without them the terminal works all the same.
      void logEvent("terminal.colorError", { error: String(e) }, "error");
    }
    session = new TerminalSession(screen, {
      ...(cwd === undefined ? {} : { cwd }),
      exited: (code) => t("terminal.exited", { code: String(code) }),
      ready: () => {
        if (!e2eInput || e2eTyped) return;
        e2eTyped = true;
        void logEvent("terminal.testInput", { bytes: e2eInput.length });
        session?.input(e2eInput);
      },
      ended: (ended) => onended?.(ended),
      ...(spawn ? { spawn } : {}),
    });
    term.onData((data) => session?.input(data));
    term.onResize(({ cols, rows }) => session?.resize(cols, rows));
    void session.start();
    if (autofocus) term.focus();

    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(() => refit());
      resizeObserver.observe(host);
    }
    let shown = JSON.stringify(term.options.theme);
    themeObserver = new MutationObserver(() => {
      painter?.setColors(currentTextColors());
      const colors = currentColors();
      const next = JSON.stringify(colors);
      if (!term || next === shown) return;
      shown = next;
      term.options.theme = colors;
    });
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["style", "data-scheme"],
    });
    // A syntax palette is a style sheet in the head (m1-syntax-palettes).
    themeObserver.observe(document.head, { childList: true, subtree: true, characterData: true });
  }

  // The setting takes effect at once in every terminal (CR-002).
  $effect(() => {
    const on = terminalOptions.colorText;
    painter?.setEnabled(on);
  });

  onDestroy(() => {
    destroyed = true;
    painter?.dispose();
    resizeObserver?.disconnect();
    themeObserver?.disconnect();
    session?.dispose();
    term?.dispose();
  });

  /** Gives the terminal the keyboard. */
  export function focus(): void {
    term?.focus();
  }

  /** Clears the screen and the scrollback (the shell keeps running). */
  export function clear(): void {
    term?.clear();
  }

  /** Ends the shell; the end line follows and a key starts a new one. */
  export function kill(): Promise<void> {
    return session?.kill() ?? Promise.resolve();
  }

  /** Whether the terminal has the keyboard. */
  export function hasFocus(): boolean {
    return !!host && host.contains(document.activeElement);
  }

  /** Lays the terminal out again (after the panel was shown or resized). */
  export function layout(): void {
    refit();
  }

  /** Opens the find bar with the selection, if any. */
  export function openFind(): void {
    const selected = term?.getSelection() ?? "";
    if (selected && !selected.includes("\n")) query = selected;
    findOpen = true;
    queueMicrotask(() => findInput?.select());
  }

  function find(backwards: boolean): void {
    if (!search || !query) return;
    if (backwards) search.findPrevious(query);
    else search.findNext(query);
  }

  function closeFind(): void {
    findOpen = false;
    search?.clearDecorations();
    term?.focus();
  }

  function onFindKey(e: KeyboardEvent): void {
    if (e.key === "Enter") {
      e.preventDefault();
      find(e.shiftKey);
    } else if (e.key === "Escape") {
      e.preventDefault();
      closeFind();
    }
  }
</script>

<div class="terminal">
  {#if findOpen}
    <div class="find" role="search">
      <input
        bind:this={findInput}
        bind:value={query}
        type="text"
        spellcheck="false"
        aria-label={t("terminal.find.label")}
        placeholder={t("terminal.find.label")}
        onkeydown={onFindKey}
        oninput={() => find(false)}
      />
      <button type="button" title={t("terminal.find.previous")} onclick={() => find(true)}>
        ↑
      </button>
      <button type="button" title={t("terminal.find.next")} onclick={() => find(false)}>↓</button>
      <button type="button" title={t("terminal.find.close")} onclick={closeFind}>×</button>
    </div>
  {/if}
  <div class="host" bind:this={host} data-testid="terminal-host"></div>
</div>

<style>
  .terminal {
    position: relative;
    flex: 1;
    min-height: 0;
    /* Narrower than its text at once when the panel shrinks (CR-001). */
    min-width: 0;
    display: flex;
    flex-direction: column;
    background: var(--wb-panel-bg);
  }
  .host {
    flex: 1;
    min-height: 0;
    padding: 4px 0 0 8px;
  }
  .find {
    position: absolute;
    top: 4px;
    right: 16px;
    z-index: 2;
    display: flex;
    gap: 4px;
    padding: 4px;
    background: var(--wb-panel-bg);
    border: 1px solid var(--wb-accent);
    border-radius: 4px;
  }
  .find input {
    width: 180px;
    font: inherit;
    color: var(--wb-panel-text);
    background: transparent;
    border: none;
    outline: none;
  }
  .find button {
    font: inherit;
    color: var(--wb-panel-text);
    background: transparent;
    border: none;
    cursor: pointer;
  }
</style>
