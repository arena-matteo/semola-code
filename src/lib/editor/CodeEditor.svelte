<script lang="ts">
  // CodeMirror view for the open documents (m1-tabs-documents, THINK decision 3): one view,
  // one EditorState per document. A switch keeps the outgoing state and its scroll position
  // and restores the incoming ones, so selection, scroll and undo history survive; a closed
  // document's state is dropped.
  import { onMount } from "svelte";
  import { EditorView, type ViewUpdate } from "@codemirror/view";
  import type { EditorState, StateEffect, Text } from "@codemirror/state";
  import type { OpenDocument } from "./documents";
  import { createEditorState, cursorOf, relocalize, type Cursor } from "./editor";
  import { gotoOffset, type GotoTarget } from "./goto";
  import { applyIndentation, indentationOf, sameIndentation } from "./indentation";
  import { applyHighlight } from "./highlight";
  import { applyCompletion, closeSuggestions } from "./completion";
  import { getLocale } from "../i18n";
  import { reportReady } from "../ready-events";

  export interface EditorApi {
    getText(): string;
    /** The text as CodeMirror keeps it (large documents are saved from it, never copied). */
    getDoc(): Text;
    focus(): void;
    /** The main cursor's line and the number of lines. */
    position(): { line: number; lines: number };
    /** Moves the cursor to a line (and column), clamped, and centres it. */
    goTo(target: GotoTarget): void;
    /** The CodeMirror view, for the find box (m1-editing-essentials). */
    view(): EditorView;
  }

  interface Props {
    /** The document shown. */
    doc: OpenDocument;
    /** Ids of every open document; states of the others are dropped. */
    openIds: number[];
    label: string;
    onchange: (update: ViewUpdate) => void;
    oncursor: (cursor: Cursor) => void;
    onready: (api: EditorApi | null) => void;
    /** A right click in the text, Shift+F10 or the menu key: where to open the menu. */
    onmenu?: (x: number, y: number) => void;
    /** On macOS Ctrl+click is a right click. */
    mac?: boolean;
  }
  let { doc, openIds, label, onchange, oncursor, onready, onmenu, mac = false }: Props = $props();

  interface Kept {
    state: EditorState;
    scroll: StateEffect<unknown>;
  }

  let host: HTMLDivElement;
  let view: EditorView | null = null;
  let loadedId = -1;
  /** States of the documents not shown; plain data, nothing renders from it. */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  const kept = new Map<number, Kept>();
  // Language and label the editor's translated parts were built for.
  let localizedFor = "";
  const localeKey = () => `${getLocale()}\u0000${label}`;

  function show(document: OpenDocument) {
    if (view && loadedId !== -1 && openIds.includes(loadedId)) {
      closeSuggestions(view);
      kept.set(loadedId, { state: view.state, scroll: view.scrollSnapshot() });
    }
    const saved = kept.get(document.id);
    kept.delete(document.id);
    // Read again from disk (m1-file-watching): the cursor and scroll of the replaced state.
    const before = !saved && document.replaces !== null ? kept.get(document.replaces) : undefined;
    if (document.replaces !== null) kept.delete(document.replaces);
    const state =
      saved?.state ??
      createEditorState(
        document.content ?? document.text,
        { onDocChanged: (u) => onchange(u), onCursor: (c) => oncursor(c) },
        label,
        // A large file stays read-only until its last chunk is in (m1-large-file-mode).
        document.readOnly || document.large?.loading === true,
        document.indentation,
        document.large !== null,
      );
    if (view) view.setState(state);
    else view = new EditorView({ parent: host, state });
    if (saved) view.dispatch({ effects: saved.scroll });
    if (before) keepCursor(view, before);
    loadedId = document.id;
    // A kept state may carry another document name or language in its label.
    if (saved) relocalize(view, label);
    // The indentation may have changed while the document was not shown.
    if (!sameIndentation(indentationOf(view.state), document.indentation)) {
      applyIndentation(view, document.indentation);
    }
    localizedFor = localeKey();
    oncursor(cursorOf(view.state));
    highlight(document);
  }

  /**
   * Gives the shown document its language: the colors (m1-syntax-highlighting) and the autocomplete
   * (m1-autocomplete-basic), each loaded on first use.
   */
  function highlight(document: OpenDocument) {
    if (!view) return;
    giveLanguage(document.id, document.language, document.large !== null);
  }

  /** The language last given to the shown document: a slower load of an earlier one is dropped. */
  let given = "";

  function giveLanguage(id: number, language: string, large: boolean) {
    if (!view) return;
    const target = { language, large };
    const mine = (given = JSON.stringify([id, language, large]));
    const stillShown = () => view !== null && loadedId === id && given === mine;
    void applyHighlight(view, target, stillShown);
    void applyCompletion(view, target, stillShown);
  }

  /** Puts the cursor on the line and column it had, when that line still exists. */
  function keepCursor(target: EditorView, before: Kept) {
    const old = before.state;
    const head = old.selection.main.head;
    const line = old.doc.lineAt(head);
    const text = target.state.doc;
    if (line.number <= text.lines) {
      const now = text.line(line.number);
      const at = Math.min(now.from + (head - line.from), now.to);
      target.dispatch({ selection: { anchor: at } });
    }
    target.dispatch({ effects: before.scroll });
  }

  /**
   * The press that opens the menu stays here: CodeMirror would take Ctrl+click of macOS for a click,
   * and the browser, which knows one selection only, would drop the others. The menu then moves the
   * cursor when it must.
   */
  function onmousedowncapture(event: MouseEvent) {
    const opens = event.button === 2 || (mac && event.button === 0 && event.ctrlKey);
    if (!opens || !onmenu || !view?.contentDOM.contains(event.target as Node)) return;
    event.preventDefault();
    event.stopPropagation();
    view.focus();
  }

  function oncontextmenu(event: MouseEvent) {
    if (!view || !onmenu || !view.contentDOM.contains(event.target as Node)) return;
    event.preventDefault();
    // Outside the selection the click moves the cursor, as in any editor. A cursor that is there
    // counts: on Windows Shift+F10 comes here too, and the others must stay.
    const at = view.posAtCoords({ x: event.clientX, y: event.clientY }, false);
    const within = view.state.selection.ranges.some((range) => range.from <= at && at <= range.to);
    if (!within) view.dispatch({ selection: { anchor: at } });
    onmenu(event.clientX, event.clientY);
  }

  function onkeydown(event: KeyboardEvent) {
    if (event.key !== "ContextMenu" && !(event.key === "F10" && event.shiftKey)) return;
    if (!view || !onmenu || !view.contentDOM.contains(event.target as Node)) return;
    event.preventDefault();
    const at = view.coordsAtPos(view.state.selection.main.head);
    const box = view.contentDOM.getBoundingClientRect();
    onmenu(at?.left ?? box.left, at?.bottom ?? box.top);
  }

  onMount(() => {
    show(doc);
    onready({
      getText: () => view!.state.doc.toString(),
      getDoc: () => view!.state.doc,
      focus: () => view!.focus(),
      position: () => ({
        line: view!.state.doc.lineAt(view!.state.selection.main.head).number,
        lines: view!.state.doc.lines,
      }),
      view: () => view!,
      goTo(target) {
        const state = view!.state;
        const at = gotoOffset(state.doc, target, state.tabSize);
        view!.dispatch({
          selection: { anchor: at },
          effects: EditorView.scrollIntoView(at, { y: "center" }),
        });
        view!.focus();
      },
    });
    view!.focus();
    reportReady("editor.ready");
    return () => {
      onready(null);
      view?.destroy();
      view = null;
      kept.clear();
    };
  });

  // A new UI language (or a new label): re-translate the open editor without resetting it.
  $effect(() => {
    const key = localeKey();
    if (view && key !== localizedFor) {
      relocalize(view, label);
      localizedFor = key;
    }
  });

  $effect(() => {
    if (view && doc.id !== loadedId) {
      show(doc);
      view.focus();
    }
  });

  // The document's indentation changed (status-bar picker): reconfigure, text untouched.
  $effect(() => {
    const wanted = doc.indentation;
    if (view && doc.id === loadedId && !sameIndentation(indentationOf(view.state), wanted)) {
      applyIndentation(view, wanted);
    }
  });

  // The document's language changed (by hand, or Save As to another extension): its colors and its
  // suggestions follow.
  $effect(() => {
    const language = doc.language;
    const large = doc.large !== null;
    if (view && doc.id === loadedId) {
      giveLanguage(doc.id, language, large);
    }
  });

  // Closed documents: drop their states.
  $effect(() => {
    const open = new Set(openIds);
    for (const id of [...kept.keys()]) if (!open.has(id)) kept.delete(id);
  });
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  class="code-editor"
  {onmousedowncapture}
  {oncontextmenu}
  {onkeydown}
  bind:this={host}
  data-doc={doc.id}
  data-read-only={doc.readOnly}
  data-large={doc.large !== null}
></div>

<style>
  .code-editor {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }
  .code-editor :global(.cm-editor) {
    flex: 1;
    min-height: 0;
  }
</style>
