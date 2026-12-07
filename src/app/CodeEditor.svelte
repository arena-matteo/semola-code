<script lang="ts">
  // CodeMirror view for the open document. A new document (new id) gets a fresh state, so
  // undo history never mixes two files.
  import { onMount } from "svelte";
  import { EditorView, type ViewUpdate } from "@codemirror/view";
  import type { OpenDocument } from "../lib/editor/documents";
  import { createEditorState, cursorOf, relocalize, type Cursor } from "../lib/editor/editor";
  import { getLocale } from "../lib/i18n";
  import { reportReady } from "./ready-events";

  export interface EditorApi {
    getText(): string;
    focus(): void;
  }

  interface Props {
    doc: OpenDocument;
    label: string;
    onchange: (update: ViewUpdate) => void;
    oncursor: (cursor: Cursor) => void;
    onready: (api: EditorApi | null) => void;
  }
  let { doc, label, onchange, oncursor, onready }: Props = $props();

  let host: HTMLDivElement;
  let view: EditorView | null = null;
  let loadedId = -1;
  // Language and label the editor's translated parts were built for.
  let localizedFor = "";
  const localeKey = () => `${getLocale()}\u0000${label}`;

  function load(document: OpenDocument) {
    const state = createEditorState(
      document.text,
      { onDocChanged: (u) => onchange(u), onCursor: (c) => oncursor(c) },
      label,
    );
    if (view) view.setState(state);
    else view = new EditorView({ parent: host, state });
    loadedId = document.id;
    localizedFor = localeKey();
    oncursor(cursorOf(state));
  }

  onMount(() => {
    load(doc);
    onready({ getText: () => view!.state.doc.toString(), focus: () => view!.focus() });
    view!.focus();
    reportReady("editor.ready");
    return () => {
      onready(null);
      view?.destroy();
      view = null;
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
      load(doc);
      view.focus();
    }
  });
</script>

<div class="code-editor" bind:this={host} data-doc={doc.id}></div>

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
