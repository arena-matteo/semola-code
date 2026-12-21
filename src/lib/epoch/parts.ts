// The parts of a shown value (m1-epoch-converter, owner's check S4): each part gets its own color,
// and long numbers are spaced in groups of three digits. The text of the parts, joined, is the
// value itself, so selecting or copying it gives the value unchanged.

export type PartKind = "date" | "time" | "fraction" | "zone" | "name" | "digits" | "sign" | "sep";

export interface Part {
  text: string;
  kind: PartKind;
  /** A group of digits after the first, shown with a small space before it. */
  spaced?: boolean;
}

const ISO =
  /^([+-]?\d{4,6}-\d{2}-\d{2})(T)(\d{2}:\d{2}:\d{2})(\.\d+)?(Z|[+-]\d{2}:\d{2}(?::\d{2})?)$/;
const RFC =
  /^([A-Z][a-z]{2})(, )(\d{2} [A-Z][a-z]{2} -?\d+)( )(\d{2}:\d{2}:\d{2})( )([+-]\d{4,6})$/;

/** The digits of an integer in groups of three from the right, with its sign apart. */
export function numberParts(text: string): Part[] {
  const sign = text.startsWith("-") ? "-" : "";
  const digits = text.slice(sign.length);
  const parts: Part[] = sign ? [{ text: sign, kind: "sign" }] : [];
  const first = digits.length % 3 || 3;
  parts.push({ text: digits.slice(0, first), kind: "digits" });
  for (let i = first; i < digits.length; i += 3) {
    parts.push({ text: digits.slice(i, i + 3), kind: "digits", spaced: true });
  }
  return parts;
}

/** ISO 8601 as date, `T`, time, fraction and zone. */
export function isoParts(text: string): Part[] {
  const m = ISO.exec(text);
  if (!m) return [{ text, kind: "sep" }];
  const parts: Part[] = [
    { text: m[1]!, kind: "date" },
    { text: m[2]!, kind: "sep" },
    { text: m[3]!, kind: "time" },
  ];
  if (m[4]) parts.push({ text: m[4], kind: "fraction" });
  parts.push({ text: m[5]!, kind: "zone" });
  return parts;
}

/** The RFC 2822-like date as day name, date, time and offset. */
export function rfcParts(text: string): Part[] {
  const m = RFC.exec(text);
  if (!m) return [{ text, kind: "sep" }];
  return [
    { text: m[1]!, kind: "name" },
    { text: m[2]!, kind: "sep" },
    { text: m[3]!, kind: "date" },
    { text: m[4]!, kind: "sep" },
    { text: m[5]!, kind: "time" },
    { text: m[6]!, kind: "sep" },
    { text: m[7]!, kind: "zone" },
  ];
}
