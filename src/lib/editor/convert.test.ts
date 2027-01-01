// The codec of the text conversions (m1-text-conversions, AC1).
import { describe, expect, it } from "vitest";
import {
  base64ToBytes,
  bytesToBase64,
  bytesToHex,
  bytesToText,
  decodeUrl,
  encodeUrl,
  loneSurrogate,
  textToBytes,
} from "./convert";

const bytesOf = (text: string) => {
  const result = textToBytes(text);
  if (!result.ok) throw new Error(result.error.reason);
  return result.value;
};
const encode = (text: string, options = {}) => bytesToBase64(bytesOf(text), options);
/** The text decoded, or the error. */
const decode = (text: string, strict = false) => {
  const result = base64ToBytes(text, strict);
  return result.ok ? bytesToText(result.value) : result.error;
};

/** RFC 4648, section 10. */
const VECTORS = [
  ["", ""],
  ["f", "Zg=="],
  ["fo", "Zm8="],
  ["foo", "Zm9v"],
  ["foob", "Zm9vYg=="],
  ["fooba", "Zm9vYmE="],
  ["foobar", "Zm9vYmFy"],
] as const;
const TEXTS = ["perché è così", "日本語", "👩‍👩‍👧 🇮🇹", "a\r\nb\n\tc\0d", "\uFEFFmark"];

describe("Base64", () => {
  it.each(VECTORS)("RFC 4648: %j is %j, there and back", (text, base64) => {
    expect(encode(text)).toBe(base64);
    expect(encode(text, { padding: false })).toBe(base64.replace(/=+$/, ""));
    expect(decode(base64)).toBe(text);
    expect(decode(base64, true)).toBe(text);
  });

  it("text that is not ASCII goes through UTF-8 and comes back", () => {
    expect(encode("è")).toBe("w6g=");
    for (const text of TEXTS) {
      expect(decode(encode(text), true)).toBe(text);
      expect(decode(encode(text, { urlSafe: true, padding: false }))).toBe(text);
    }
  });

  it("every byte, and more of them than fit in one piece, come back in both alphabets", () => {
    const bytes = Uint8Array.from({ length: 100_001 }, (_, i) => (i * 7 + (i >> 8)) & 255);
    for (const size of [256, 100_000, 100_001]) {
      for (const urlSafe of [false, true]) {
        const text = bytesToBase64(bytes.subarray(0, size), { urlSafe });
        expect(text).toMatch(urlSafe ? /^[\w-]+=*$/ : /^[A-Za-z0-9+/]+=*$/);
        expect(base64ToBytes(text, true)).toEqual({ ok: true, value: bytes.slice(0, size) });
      }
    }
  });

  it("the two alphabets differ in two characters, and are not mixed", () => {
    const bytes = Uint8Array.of(0xfb, 0xff, 0xbf);
    expect(bytesToBase64(bytes)).toBe("+/+/");
    expect(bytesToBase64(bytes, { urlSafe: true })).toBe("-_-_");
    for (const text of ["+/+/", "-_-_"]) {
      expect(base64ToBytes(text, true)).toEqual({ ok: true, value: bytes });
    }
    for (const strict of [false, true]) {
      expect(decode("+/-_", strict)).toEqual({ reason: "alphabets", at: 2 });
    }
  });

  it("loose skips white space and missing padding; strict refuses both", () => {
    expect(decode(" Zm9v\r\n\tYg = =\n")).toBe("foob");
    expect(decode("Zm9vYg")).toBe("foob");
    expect(decode("Zm9v\nYg==", true)).toEqual({ reason: "character", at: 4 });
    expect(decode("Zm9vYg", true)).toEqual({ reason: "length" });
  });

  it("strict refuses unused bits that are not zero", () => {
    expect(decode("Zh==")).toBe("f");
    expect(decode("Zh==", true)).toEqual({ reason: "bits" });
    expect(decode("Zm9=")).toBe("fo");
    expect(decode("Zm9=", true)).toEqual({ reason: "bits" });
  });

  it("what is not Base64 is an error in both, with its place", () => {
    for (const strict of [false, true]) {
      expect(decode("Zm9*", strict)).toEqual({ reason: "character", at: 3 });
      expect(decode("Zmè9", strict)).toEqual({ reason: "character", at: 2 });
      expect(decode("Zg==Zg==", strict)).toEqual({ reason: "character", at: 4 });
      for (const text of ["Z", "Zm9vZ", "Zg=", "Zg===", "Zm9v=", "Zm9v====", "="]) {
        expect(decode(text, strict), text).toEqual({ reason: "length" });
      }
    }
  });

  it("bytes that are not UTF-8 are not text", () => {
    expect(bytesToText(Uint8Array.of(0x89, 0x50, 0x4e, 0x47))).toBeNull();
    expect(decode("/w==")).toBeNull();
  });
});

describe("URL", () => {
  it("encodes a part of a URL and decodes it", () => {
    expect(encodeUrl("a b&c=è/?+")).toEqual({ ok: true, value: "a%20b%26c%3D%C3%A8%2F%3F%2B" });
    for (const text of TEXTS) {
      const encoded = encodeUrl(text);
      expect(encoded.ok && decodeUrl(encoded.value)).toEqual({ ok: true, value: text });
    }
    expect(decodeUrl("a+b%2b")).toEqual({ ok: true, value: "a+b+" });
  });

  it("a wrong sequence is an error, with its place when it has one", () => {
    for (const text of ["100%", "100% sure", "100%2", "100%zz"]) {
      expect(decodeUrl(text), text).toEqual({ ok: false, error: { reason: "percent", at: 3 } });
    }
    expect(decodeUrl("%E8")).toEqual({ ok: false, error: { reason: "utf8" } });
  });
});

describe("text and bytes", () => {
  it("half of a surrogate pair is reported, never replaced", () => {
    for (const [text, at] of [
      ["ab\ud83d", 2],
      ["\ude00b", 0],
      ["😀\ud83dx", 2],
      ["\ud83d\ud83d\ude00", 0],
    ] as const) {
      const error = { ok: false, error: { reason: "surrogate", at } };
      expect(loneSurrogate(text)).toBe(at);
      expect(textToBytes(text)).toEqual(error);
      expect(encodeUrl(text)).toEqual(error);
    }
    expect(loneSurrogate("a😀b")).toBe(-1);
  });

  it("hexadecimal, 16 bytes on each line", () => {
    const bytes = Uint8Array.from({ length: 18 }, (_, i) => i * 15);
    expect(bytesToHex(bytes)).toBe("00 0f 1e 2d 3c 4b 5a 69 78 87 96 a5 b4 c3 d2 e1\nf0 ff");
    expect(bytesToHex(new Uint8Array())).toBe("");
  });
});
