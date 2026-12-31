// The Convert commands (m1-text-conversions, THINK decisions 3-8, 11 and 13): each selection, or the
// whole document, becomes Base64 or URL encoding or comes back, as one edit undone in one step or
// in a new tab. An error changes nothing. The log gets the kind and the outcome, never the text.
import { EditorSelection } from "@codemirror/state";
import { isolateHistory } from "@codemirror/commands";
import { tick } from "svelte";
import { t } from "../../lib/i18n";
import { activeSettingsStore } from "../../lib/settings/app";
import type { OpenDocument } from "../../lib/editor/documents";
import {
  base64ToBytes,
  bytesToBase64,
  bytesToText,
  decodeUrl,
  encodeUrl,
  textToBytes,
  type ConvertError,
} from "../../lib/editor/convert";
import { hasEditor, type Handlers, type WorkbenchContext } from "./context";

export const CONVERT_COMMANDS = {
  "editor.action.base64Encode": "base64Encode",
  "editor.action.base64UrlEncode": "base64UrlEncode",
  "editor.action.base64Decode": "base64Decode",
  "editor.action.urlEncode": "urlEncode",
  "editor.action.urlDecode": "urlDecode",
} as const;

export type ConvertId = keyof typeof CONVERT_COMMANDS;
export type ConvertKind = (typeof CONVERT_COMMANDS)[ConvertId];

/** Characters converted at a time: more would stop the window for seconds. */
export const CONVERT_LIMIT = 10 * 1024 * 1024;

const LINE_ENDINGS = { lf: "\n", crlf: "\r\n", cr: "\r" } as const;

type Outcome =
  | { kind: "text"; text: string }
  | { kind: "bytes"; bytes: Uint8Array }
  | { kind: "error"; error: ConvertError };

export interface ConvertOptions {
  eol: OpenDocument["eol"];
  padding: boolean;
  strict: boolean;
}

/** One text converted; the place of an error is one of `text`, whose lines end with LF. */
export function convertText(kind: ConvertKind, text: string, options: ConvertOptions): Outcome {
  if (kind === "base64Decode" || kind === "urlDecode") {
    if (kind === "urlDecode") {
      const decoded = decodeUrl(text);
      return decoded.ok ? textOutcome(decoded.value) : { kind: "error", error: decoded.error };
    }
    const bytes = base64ToBytes(text, options.strict);
    if (!bytes.ok) return { kind: "error", error: bytes.error };
    const decoded = bytesToText(bytes.value);
    return decoded === null ? { kind: "bytes", bytes: bytes.value } : textOutcome(decoded);
  }
  // The bytes are those that saving would write.
  const eol = LINE_ENDINGS[options.eol];
  const lines = text.split("\n");
  const written = lines.join(eol);
  const inText = (error: ConvertError): Outcome => {
    if (!("at" in error)) return { kind: "error", error };
    const before = written.slice(0, error.at).split(eol).length - 1;
    return { kind: "error", error: { ...error, at: error.at - before * (eol.length - 1) } };
  };
  if (kind === "urlEncode") {
    const encoded = encodeUrl(written);
    return encoded.ok ? { kind: "text", text: encoded.value } : inText(encoded.error);
  }
  const bytes = textToBytes(written);
  if (!bytes.ok) return inText(bytes.error);
  const urlSafe = kind === "base64UrlEncode";
  return { kind: "text", text: bytesToBase64(bytes.value, { urlSafe, padding: options.padding }) };
}

/** Every line ending becomes the one of the document. */
const textOutcome = (text: string): Outcome => ({
  kind: "text",
  text: text.replace(/\r\n?/g, "\n"),
});

export function createConvertActions(ctx: WorkbenchContext) {
  const setting = (key: string) => (ctx.settings() ?? activeSettingsStore())?.get(key);

  const canConvert = () => {
    const doc = ctx.documents.current();
    return hasEditor(ctx) && !doc!.readOnly && doc!.large?.loading !== true;
  };

  /** Puts a text in a new untitled tab, with the line ending given. */
  async function openInTab(text: string, eol: OpenDocument["eol"]): Promise<void> {
    const id = ctx.documents.newUntitled();
    await tick();
    const view = ctx.editor()?.view();
    if (!view || ctx.documents.current()?.id !== id) return;
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } });
    if (eol !== "lf") ctx.documents.setEol(id, eol);
    view.focus();
  }

  async function convert(kind: ConvertKind): Promise<void> {
    const doc = ctx.documents.current();
    const view = ctx.editor()?.view();
    if (!doc || !view || !canConvert()) return;
    const { state } = view;
    const selected = state.selection.ranges.filter((range) => !range.empty);
    const ranges = selected.length > 0 ? selected : [EditorSelection.range(0, state.doc.length)];
    const log = (outcome: string) =>
      ctx.log("convert.run", { kind, outcome, ranges: ranges.length });
    const stop = (outcome: string, message: string) => {
      log(outcome);
      ctx.say(message, true);
      view.focus();
    };
    if (state.doc.length === 0) return stop("empty", t("convert.empty"));
    if (selected.length === 0 && doc.large) return stop("large", t("convert.selectFirst"));
    const size = ranges.reduce((sum, range) => sum + range.to - range.from, 0);
    if (size > CONVERT_LIMIT) return stop("large", t("convert.tooLarge", { mb: "10" }));

    const options: ConvertOptions = {
      eol: doc.eol,
      padding: setting("convert.base64Padding") !== false,
      strict: setting("convert.base64Strict") === true,
    };
    const texts: string[] = [];
    for (const range of ranges) {
      const result = convertText(kind, state.sliceDoc(range.from, range.to), options);
      if (result.kind === "text") {
        texts.push(result.text);
        continue;
      }
      const at = result.kind === "error" && "at" in result.error ? result.error.at : 0;
      const line = state.doc.lineAt(range.from + at);
      const place = { line: String(line.number), column: String(range.from + at - line.from + 1) };
      const reason = result.kind === "bytes" ? "binary" : result.error.reason;
      return stop(reason, t(`convert.error.${reason}`, place));
    }

    if (setting("convert.output") === "newTab") {
      log("newTab");
      return openInTab(texts.join("\n"), doc.eol);
    }
    let shift = 0;
    const results = ranges.map((range, i) => {
      const from = range.from + shift;
      shift += texts[i]!.length - (range.to - range.from);
      return EditorSelection.range(from, from + texts[i]!.length);
    });
    const main = Math.max(0, selected.indexOf(state.selection.main));
    view.dispatch({
      changes: ranges.map(({ from, to }, i) => ({ from, to, insert: texts[i]! })),
      selection: EditorSelection.create(results, main),
      annotations: isolateHistory.of("full"),
      userEvent: "input.convert",
      scrollIntoView: true,
    });
    log("replaced");
    view.focus();
  }

  return { convert, canConvert };
}

export function convertCommands(actions: ReturnType<typeof createConvertActions>): Handlers {
  return Object.fromEntries(
    Object.entries(CONVERT_COMMANDS).map(([id, kind]) => [
      id,
      { run: () => actions.convert(kind), when: actions.canConvert },
    ]),
  );
}
