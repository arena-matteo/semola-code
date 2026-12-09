<script lang="ts">
  // CodeMirror view for the open documents (m1-tabs-documents, THINK decision 3): one view,
  // one EditorState per document. A switch keeps the outgoing state and its scroll position
  // and restores the incoming ones, so selection, scroll and undo history survive; a closed
  // document's state is dropped.
  import { onMount } from "svelte";
  import { EditorView, type ViewUpdate } from "@codemirror/view";
  import type { EditorState, StateEffect } from "@codemirror/state";
  import type { OpenDocument } from "../lib/editor/documents";
  import { createEditorState, cursorOf, relocalize, type Cursor } from "../lib/editor/editor";
  import { getLocale } from "../lib/i18n";
  import { reportReady } from "./ready-events";

  export interface EditorApi {
    getText(): string;
    focus(): void;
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
  }
  let { doc, openIds, label, onchange, oncursor, onready }: Props = $props();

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
      kept.set(loadedId, { state: view.state, scroll: view.scrollSnapshot() });
    }
    const saved = kept.get(document.id);
    kept.delete(document.id);
    const state =
      saved?.state ??
      createEditorState(
        document.text,
        { onDocChanged: (u) => onchange(u), onCursor: (c) => oncursor(c) },
        label,
        document.readOnly,
      );
    if (view) view.setState(state);
    else view = new EditorView({ parent: host, state });
    if (saved) view.dispatch({ effects: saved.scroll });
    loadedId = document.id;
    // A kept state may carry another document name or language in its label.
    if (saved) relocalize(view, label);
    localizedFor = localeKey();
    oncursor(cursorOf(view.state));
  }

  onMount(() => {
    show(doc);
    onready({ getText: () => view!.state.doc.toString(), focus: () => view!.focus() });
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

  // Closed documents: drop their states.
  $effect(() => {
    const open = new Set(openIds);
    for (const id of [...kept.keys()]) if (!open.has(id)) kept.delete(id);
  });
</script>

<div class="code-editor" bind:this={host} data-doc={doc.id} data-read-only={doc.readOnly}></div>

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
