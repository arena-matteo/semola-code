// Encoding names and labels for the pickers and the status bar (m1-encoding-eol, THINK 4 and 6).
// The names are the WHATWG ones `list_encodings` returns (src-tauri/src/encoding.rs ENCODINGS).
import { t } from "../i18n";
import type { Encoding, Eol } from "../ipc/types";

/** Every encoding offered, common ones first; the same list as Rust's, for labels and tests. */
export const ENCODING_NAMES: readonly Encoding[] = [
  "UTF-8",
  "UTF-16LE",
  "UTF-16BE",
  "windows-1252",
  "ISO-8859-15",
  "windows-1250",
  "Shift_JIS",
  "GBK",
  "Big5",
  "EUC-KR",
  "KOI8-R",
  "IBM866",
  "ISO-8859-2",
  "ISO-8859-3",
  "ISO-8859-4",
  "ISO-8859-5",
  "ISO-8859-6",
  "ISO-8859-7",
  "ISO-8859-8",
  "ISO-8859-8-I",
  "ISO-8859-10",
  "ISO-8859-13",
  "ISO-8859-14",
  "ISO-8859-16",
  "KOI8-U",
  "macintosh",
  "windows-874",
  "windows-1251",
  "windows-1253",
  "windows-1254",
  "windows-1255",
  "windows-1256",
  "windows-1257",
  "windows-1258",
  "x-mac-cyrillic",
  "gb18030",
  "EUC-JP",
  "ISO-2022-JP",
];

/** Line-break styles, in the picker's order. */
export const EOLS: readonly Eol[] = ["lf", "crlf", "cr"];

/** The translated description of an encoding ("Western European (Windows)"); the name if none. */
export function encodingLabel(name: Encoding): string {
  const key = `encoding.label.${name}`;
  const label = t(key);
  return label === key ? name : label;
}

/** What the status bar shows: the name, "with BOM" for UTF-8 with a BOM. */
export function encodingStatus(name: Encoding, bom: boolean): string {
  return bom && name === "UTF-8" ? t("encoding.withBom", { name }) : name;
}

/** One choice of the encoding picker. */
export interface EncodingChoice {
  encoding: Encoding;
  bom: boolean;
}

/**
 * The choices of "Save with Encoding": each encoding, with "UTF-8 with BOM" after UTF-8. UTF-16
 * keeps the document's BOM choice (a UTF-16 file without BOM stays without). Reopen offers each
 * encoding once: the BOM is read from the file.
 */
export function encodingChoices(
  names: readonly Encoding[],
  action: "reopen" | "save",
  current: EncodingChoice,
): EncodingChoice[] {
  return names.flatMap((encoding) => {
    if (action === "reopen") return [{ encoding, bom: false }];
    if (encoding === "UTF-8")
      return [
        { encoding, bom: false },
        { encoding, bom: true },
      ];
    if (encoding.startsWith("UTF-16")) {
      const bom = current.encoding === encoding ? current.bom : true;
      return [{ encoding, bom }];
    }
    return [{ encoding, bom: false }];
  });
}
