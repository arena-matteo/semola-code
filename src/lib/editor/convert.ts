// Text conversions (m1-text-conversions): Base64 (RFC 4648) and URL percent-encoding, as pure
// functions. Text becomes bytes, and bytes text, only through UTF-8. Nothing here throws: a result
// or the reason why there is none.

export type ConvertError =
  /** A character that the encoding does not have, or not there. */
  | { reason: "character"; at: number }
  /** Characters of both Base64 alphabets. */
  | { reason: "alphabets"; at: number }
  /** The number of characters, or the padding, is not one of Base64. */
  | { reason: "length" }
  /** Strict: bits that are not used and not zero, so that another text gives the same bytes. */
  | { reason: "bits" }
  /** Half of a surrogate pair, which UTF-8 cannot write. */
  | { reason: "surrogate"; at: number }
  /** A `%` without two hexadecimal digits. */
  | { reason: "percent"; at: number }
  /** The bytes of these sequences are not UTF-8. */
  | { reason: "utf8" };

export type Converted<T> = { ok: true; value: T } | { ok: false; error: ConvertError };

const done = <T>(value: T): Converted<T> => ({ ok: true, value });
const failed = (error: ConvertError): Converted<never> => ({ ok: false, error });

const COMMON = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
const STANDARD = `${COMMON}+/`;
const URL_SAFE = `${COMMON}-_`;

/** The value of each character of both alphabets, by its code; -1 for the others. */
const VALUES = new Int8Array(128).fill(-1);
for (const alphabet of [STANDARD, URL_SAFE]) {
  for (let i = 0; i < 64; i++) VALUES[alphabet.charCodeAt(i)] = i;
}

/** Where the first half of a surrogate pair without the other is, or -1. */
export function loneSurrogate(text: string): number {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0xd800 || code > 0xdfff) continue;
    const next = text.charCodeAt(i + 1);
    if (code > 0xdbff || !(next >= 0xdc00 && next <= 0xdfff)) return i;
    i++;
  }
  return -1;
}

/** The bytes of the text in UTF-8. */
export function textToBytes(text: string): Converted<Uint8Array> {
  const at = loneSurrogate(text);
  return at < 0 ? done(new TextEncoder().encode(text)) : failed({ reason: "surrogate", at });
}

/** The text these bytes are in UTF-8, or null; a byte order mark stays, as U+FEFF. */
export function bytesToText(bytes: Uint8Array): string | null {
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return null;
  }
}

/** Characters put together in one string at a time: more would not fit in one call. */
const CHUNK = 0x2000;

export function bytesToBase64(
  bytes: Uint8Array,
  options: { urlSafe?: boolean; padding?: boolean } = {},
): string {
  const alphabet = options.urlSafe ? URL_SAFE : STANDARD;
  const parts: string[] = [];
  let codes: number[] = [];
  const put = (value: number) => codes.push(alphabet.charCodeAt(value & 63));
  for (let i = 0; i < bytes.length; i += 3) {
    const left = bytes.length - i;
    const group = (bytes[i]! << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    put(group >> 18);
    put(group >> 12);
    if (left > 1) put(group >> 6);
    if (left > 2) put(group);
    if (codes.length >= CHUNK) {
      parts.push(String.fromCharCode(...codes));
      codes = [];
    }
  }
  parts.push(String.fromCharCode(...codes));
  const text = parts.join("");
  return options.padding === false ? text : text + "=".repeat((4 - (text.length % 4)) % 4);
}

const isSpace = (code: number) => code === 32 || (code >= 9 && code <= 13);
const PADDING = 61;

/**
 * The bytes written in Base64, in either alphabet but not in both. Loose: white space is skipped
 * and the padding may be missing. Strict: only what an encoder would write, with its padding.
 */
export function base64ToBytes(text: string, strict = false): Converted<Uint8Array> {
  const bytes = new Uint8Array(Math.floor((text.length * 3) / 4));
  let size = 0;
  let digits = 0;
  let padding = 0;
  let group = 0;
  /** The alphabet in use, once one of its own characters is met. */
  let urlSafe: boolean | null = null;
  for (let at = 0; at < text.length; at++) {
    const code = text.charCodeAt(at);
    if (!strict && isSpace(code)) continue;
    if (code === PADDING) {
      padding++;
      continue;
    }
    const value = code < 128 ? VALUES[code]! : -1;
    // Nothing comes after the padding.
    if (value < 0 || padding > 0) return failed({ reason: "character", at });
    if (value > 61) {
      const own = code === 45 || code === 95;
      if (urlSafe !== null && urlSafe !== own) return failed({ reason: "alphabets", at });
      urlSafe = own;
    }
    group = (group << 6) | value;
    digits++;
    if (digits % 4 === 0) {
      bytes[size++] = group >> 16;
      bytes[size++] = group >> 8;
      bytes[size++] = group;
      group = 0;
    }
  }
  const rest = digits % 4;
  const missing = (4 - rest) % 4;
  // One character alone is not a byte; padding, when there is any, is the right one.
  if (rest === 1 || (padding !== missing && (strict || padding > 0))) {
    return failed({ reason: "length" });
  }
  if (rest > 0) {
    const unused = rest === 2 ? 4 : 2;
    if (strict && (group & ((1 << unused) - 1)) !== 0) return failed({ reason: "bits" });
    group >>= unused;
    if (rest === 3) bytes[size++] = group >> 8;
    bytes[size++] = group;
  }
  return done(bytes.slice(0, size));
}

/** The text as a part of a URL (`encodeURIComponent`). */
export function encodeUrl(text: string): Converted<string> {
  const at = loneSurrogate(text);
  return at < 0 ? done(encodeURIComponent(text)) : failed({ reason: "surrogate", at });
}

/** The text of a part of a URL (`decodeURIComponent`); `+` stays `+`. */
export function decodeUrl(text: string): Converted<string> {
  const at = text.search(/%(?![0-9A-Fa-f]{2})/);
  if (at >= 0) return failed({ reason: "percent", at });
  try {
    return done(decodeURIComponent(text));
  } catch {
    return failed({ reason: "utf8" });
  }
}

/** Bytes in hexadecimal, 16 on each line. */
export function bytesToHex(bytes: Uint8Array): string {
  const lines: string[] = [];
  for (let i = 0; i < bytes.length; i += 16) {
    const line = Array.from(bytes.subarray(i, i + 16), (b) => b.toString(16).padStart(2, "0"));
    lines.push(line.join(" "));
  }
  return lines.join("\n");
}
