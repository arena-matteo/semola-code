// The autocomplete of the shown document (m1-autocomplete-basic, THINK decision 6): its sources and
// CodeMirror's autocomplete package are loaded the first time a document is shown, so that the start
// does not wait for them. What it offers is in completion-sources.ts.
import { Compartment, type EditorState, type Extension, Facet } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { languageById, learning } from "../languages";
import { logEvent } from "../log";
import type { CommandHandlers } from "../commands/registry";
import { suggestionsOn } from "./completion-options";
import { highlightKey } from "./highlight";

/** Holds the shown document's autocomplete; empty until it is loaded, and in large files. */
const completionCompartment = new Compartment();

/** The registry id the editor state completes as, or null. */
const completedId = Facet.define<string, string | null>({
  combine: (values) => values[0] ?? null,
});

export function completedAs(state: EditorState): string | null {
  return state.facet(completedId);
}

/** The compartment's initial (empty) content, for the editor's extensions. */
export function completionExtensions(): Extension {
  return completionCompartment.of([]);
}

/** Closes a list; known once the package is loaded. */
let close: ((view: EditorView) => unknown) | null = null;

// Languages whose first load was logged.
const logged = new Set<string>();

export interface CompletionTarget {
  /** Registry id of the document's language. */
  language: string;
  /** Large documents have no autocomplete (ED-16). */
  large: boolean;
}

/**
 * Gives the view the autocomplete of the document's language: loads it on first use (logged once
 * per language as `completion.load {language, ms, outcome}`) and applies it only while
 * `stillShown()` holds. A failed load leaves the editor without it; the next document tries again.
 * Resolves when done.
 */
export async function applyCompletion(
  view: EditorView,
  target: CompletionTarget,
  stillShown: () => boolean = () => true,
): Promise<void> {
  const info = languageById(target.language);
  if (target.large || !info) {
    if (completedAs(view.state) !== null) {
      view.dispatch({ effects: completionCompartment.reconfigure([]) });
    }
    return;
  }
  if (completedAs(view.state) === info.id) return;
  const started = performance.now();
  const first = !logged.has(info.id);
  logged.add(info.id);
  const report = (outcome: "loaded" | "failed") =>
    void logEvent("completion.load", {
      language: info.id,
      ms: Math.round(performance.now() - started),
      outcome,
    });
  let extension: Extension;
  try {
    const sources = await import("./completion-sources");
    close = sources.closeList;
    const setup = await sources.loadSetup(info, highlightKey(info), learning);
    extension = sources.completionFor(setup, (source) => {
      void logEvent("completion.accept", { language: info.id, source });
    });
  } catch {
    logged.delete(info.id);
    report("failed");
    return;
  }
  if (first) report("loaded");
  if (!stillShown() || completedAs(view.state) === info.id) return;
  view.dispatch({
    effects: completionCompartment.reconfigure([extension, completedId.of(info.id)]),
  });
}

/** Closes the list, if open: a document is put away without it (review F12). */
export function closeSuggestions(view: EditorView): void {
  close?.(view);
}

/** What the command needs from the workbench. */
export interface SuggestContext {
  editor(): { view(): EditorView } | null;
  documents: { current(): { language: string; readOnly: boolean; large: unknown } | null };
}

/** Trigger Suggest: the list on request, also in prose, in comments and with nothing typed. */
export function suggestCommands(ctx: SuggestContext): CommandHandlers {
  return {
    "editor.action.triggerSuggest": {
      async run() {
        const { askForList } = await import("./completion-sources");
        const view = ctx.editor()?.view();
        if (!view) return;
        view.focus();
        askForList(view);
      },
      when() {
        const doc = ctx.documents.current();
        return (
          ctx.editor() !== null &&
          !!doc &&
          !doc.readOnly &&
          !doc.large &&
          suggestionsOn(doc.language)
        );
      },
    },
  };
}
