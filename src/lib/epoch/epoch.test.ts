import { afterEach, describe, expect, it, vi } from "vitest";
import {
  detectUnit,
  floorDiv,
  hasDate,
  inUnits,
  isoInZone,
  isoUtc,
  isZone,
  parseDate,
  parseEpoch,
  relative,
  rfc2822InZone,
  zoneList,
  zoneOffsetMs,
} from "./epoch";

const S = 1_000_000_000n;

describe("parseEpoch", () => {
  it.each([
    ["1700000000", "s", 1_700_000_000n * S],
    ["1700000000123", "ms", 1_700_000_000_123_000_000n],
    ["1700000000123456", "us", 1_700_000_000_123_456_000n],
    ["1700000000123456789", "ns", 1_700_000_000_123_456_789n],
    ["-1", "s", -S],
    ["+42", "s", 42n * S],
    ["0", "s", 0n],
    ["  1700000000 ", "s", 1_700_000_000n * S],
  ])("detects the unit of %s", (text, unit, ns) => {
    expect(parseEpoch(text, "auto")).toEqual({ ok: true, ns, unit, detected: true });
  });

  it.each([
    [11, "s"],
    [12, "ms"],
    [14, "ms"],
    [15, "us"],
    [17, "us"],
    [18, "ns"],
    [25, "ns"],
  ])("a value of %i digits is in %s", (digits, unit) => {
    expect(detectUnit(digits)).toBe(unit);
    const parsed = parseEpoch("9".repeat(digits), "auto");
    expect(parsed.ok && parsed.unit).toBe(unit);
  });

  it("does not count leading zeros", () => {
    const parsed = parseEpoch("0001700000000", "auto");
    expect(parsed.ok && parsed.unit).toBe("s");
  });

  it("follows the chosen unit", () => {
    expect(parseEpoch("1700000000", "ms")).toEqual({
      ok: true,
      ns: 1_700_000_000n * 1_000_000n,
      unit: "ms",
      detected: false,
    });
    expect(parseEpoch("5", "ns")).toEqual({ ok: true, ns: 5n, unit: "ns", detected: false });
  });

  it.each(["1,700,000,000", "1.700.000.000", "1 700 000 000", "1_700_000_000", "-1,700,000,000"])(
    "accepts thousands separators: %s",
    (text) => {
      const parsed = parseEpoch(text, "auto");
      expect(parsed.ok && parsed.unit).toBe("s");
      expect(parsed.ok && parsed.ns).toBe((text.startsWith("-") ? -1n : 1n) * 1_700_000_000n * S);
    },
  );

  it.each(["1700000000.5", "1,700.000,000", "17,00", "1,7000", "12a", "--1", "0x10", "1e9", "1 7"])(
    "rejects %s",
    (text) => {
      expect(parseEpoch(text, "auto")).toEqual({ ok: false, error: "invalid" });
    },
  );

  it("says when there is nothing", () => {
    expect(parseEpoch("   ", "auto")).toEqual({ ok: false, error: "empty" });
  });
});

describe("units and dates", () => {
  it("divides toward minus infinity", () => {
    expect(floorDiv(-1n, 1000n)).toBe(-1n);
    expect(floorDiv(-1000n, 1000n)).toBe(-1n);
    expect(floorDiv(1999n, 1000n)).toBe(1n);
    expect(inUnits(-1n)).toEqual({ s: -1n, ms: -1n, us: -1n, ns: -1n });
    expect(inUnits(1_700_000_000_123_456_789n)).toEqual({
      s: 1_700_000_000n,
      ms: 1_700_000_000_123n,
      us: 1_700_000_000_123_456n,
      ns: 1_700_000_000_123_456_789n,
    });
  });

  it.each([
    [1_700_000_000n * S, "s", "2023-11-14T22:13:20Z"],
    [1_700_000_000_123_000_000n, "ms", "2023-11-14T22:13:20.123Z"],
    [1_700_000_000_123_456_000n, "us", "2023-11-14T22:13:20.123456Z"],
    [1_700_000_000_123_456_789n, "ns", "2023-11-14T22:13:20.123456789Z"],
    [-S, "s", "1969-12-31T23:59:59Z"],
    [-1n, "ns", "1969-12-31T23:59:59.999999999Z"],
    [9_223_372_036_854_775_807n, "ns", "2262-04-11T23:47:16.854775807Z"],
    [-62_135_596_800n * S - S, "s", "0000-12-31T23:59:59Z"],
    [8_640_000_000_000_000n * 1_000_000n, "ms", "+275760-09-13T00:00:00.000Z"],
  ] as const)("ISO in UTC of %s (%s)", (ns, unit, text) => {
    expect(isoUtc(ns, unit)).toBe(text);
  });

  it("has no date outside the range of Date", () => {
    const limit = 8_640_000_000_000_000n * 1_000_000n;
    expect(hasDate(limit)).toBe(true);
    expect(hasDate(-limit)).toBe(true);
    expect(hasDate(limit + 1n)).toBe(false);
    expect(hasDate(-limit - 1n)).toBe(false);
  });

  it("writes the date in a zone with its offset", () => {
    const ns = 1_700_000_000n * S;
    expect(isoInZone(ns, "s", "Europe/Rome")).toBe("2023-11-14T23:13:20+01:00");
    expect(isoInZone(ns, "s", "America/New_York")).toBe("2023-11-14T17:13:20-05:00");
    expect(isoInZone(ns, "s", "Asia/Kolkata")).toBe("2023-11-15T03:43:20+05:30");
    expect(isoInZone(ns, "s", "UTC")).toBe("2023-11-14T22:13:20+00:00");
    expect(isoInZone(-1n, "ns", "Europe/Rome")).toBe("1970-01-01T00:59:59.999999999+01:00");
    expect(rfc2822InZone(ns, "Europe/Rome")).toBe("Tue, 14 Nov 2023 23:13:20 +0100");
    expect(rfc2822InZone(ns, "America/New_York")).toBe("Tue, 14 Nov 2023 17:13:20 -0500");
  });

  it("knows the offsets of summer time", () => {
    const july = Date.UTC(2026, 6, 1);
    expect(zoneOffsetMs("Europe/Rome", july)).toBe(2 * 3_600_000);
    expect(zoneOffsetMs("America/New_York", july)).toBe(-4 * 3_600_000);
    expect(isZone("Europe/Rome")).toBe(true);
    expect(isZone("Nowhere/Town")).toBe(false);
  });

  it("says the time relative to now in the app's language", () => {
    const now = 1_700_000_000n * S;
    const day = 86_400n * S;
    expect(relative(now - 3n * day, now, "en")).toBe("3 days ago");
    expect(relative(now - 3n * day, now, "it")).toBe("3 giorni fa");
    expect(relative(now + 2n * 3_600n * S, now, "en")).toBe("in 2 hours");
    expect(relative(now - 400n * day, now, "en")).toBe("last year");
    expect(relative(now, now, "en")).toBe("now");
  });
});

describe("parseDate", () => {
  const ns = (iso: string): bigint => BigInt(Date.parse(iso)) * 1_000_000n;

  it("reads a date in the zone", () => {
    expect(parseDate("2023-11-14 23:13:20", "Europe/Rome")).toEqual({
      ok: true,
      ns: 1_700_000_000n * S,
      kind: "exact",
      ownOffset: false,
    });
    expect(parseDate("2023-11-14T17:13", "America/New_York")).toMatchObject({
      ns: 1_699_999_980n * S,
    });
  });

  it("keeps the fraction to the nanosecond", () => {
    expect(parseDate("2023-11-14T22:13:20.123456789Z", "Europe/Rome")).toEqual({
      ok: true,
      ns: 1_700_000_000_123_456_789n,
      kind: "exact",
      ownOffset: true,
    });
    expect(parseDate("2023-11-14 22:13:20,5", "UTC")).toMatchObject({
      ns: 1_700_000_000_500_000_000n,
    });
  });

  it("uses the offset written in the text instead of the zone", () => {
    expect(parseDate("2023-11-15T03:43:20+05:30", "Europe/Rome")).toMatchObject({
      ns: 1_700_000_000n * S,
      ownOffset: true,
    });
    expect(parseDate("2023-11-14T17:13:20-0500", "UTC")).toMatchObject({ ns: 1_700_000_000n * S });
  });

  it.each([
    // Europe/Rome, 2026: summer time from 29 March 02:00 to 25 October 03:00.
    ["2026-03-29 02:30", "Europe/Rome", "2026-03-29T01:30:00Z", "gap"],
    ["2026-10-25 02:30", "Europe/Rome", "2026-10-25T00:30:00Z", "overlap"],
    ["2026-03-29 01:59", "Europe/Rome", "2026-03-29T00:59:00Z", "exact"],
    ["2026-10-25 03:00", "Europe/Rome", "2026-10-25T02:00:00Z", "exact"],
    // America/New_York, 2026: from 8 March 02:00 to 1 November 02:00.
    ["2026-03-08 02:30", "America/New_York", "2026-03-08T07:30:00Z", "gap"],
    ["2026-11-01 01:30", "America/New_York", "2026-11-01T05:30:00Z", "overlap"],
    ["2026-07-04 12:00", "America/New_York", "2026-07-04T16:00:00Z", "exact"],
  ])("handles summer time: %s in %s", (text, zone, iso, kind) => {
    expect(parseDate(text, zone)).toEqual({ ok: true, ns: ns(iso), kind, ownOffset: false });
  });

  it("shows a time moved by a gap as the time after it", () => {
    const parsed = parseDate("2026-03-29 02:30", "Europe/Rome");
    expect(parsed.ok && isoInZone(parsed.ns, "s", "Europe/Rome")).toBe("2026-03-29T03:30:00+02:00");
  });

  it("reads years with six digits and a sign", () => {
    expect(parseDate("-000001-01-01T00:00Z", "UTC")).toMatchObject({
      ns: ns("-000001-01-01T00:00:00Z"),
    });
  });

  it.each([
    ["", "empty"],
    ["2023-02-30 10:00", "invalid"],
    ["2023-13-01 00:00", "invalid"],
    ["2023-01-01 24:00", "invalid"],
    ["2023-01-01 10:60", "invalid"],
    ["2023-01-01", "invalid"],
    ["2023-01-01 10:00+25:00", "invalid"],
    ["1/1/2023 10:00", "invalid"],
    ["+300000-01-01T00:00Z", "range"],
  ])("rejects %j", (text, error) => {
    expect(parseDate(text, "UTC")).toEqual({ ok: false, error });
  });
});

describe("zoneList", () => {
  afterEach(() => vi.restoreAllMocks());

  it("puts UTC first, then the zones in order, with the local zone", () => {
    const zones = zoneList("Europe/Rome");
    expect(zones[0]).toBe("UTC");
    expect(zones).toContain("Europe/Rome");
    expect(zones).toContain("America/New_York");
    expect(zones.slice(1)).toEqual([...zones.slice(1)].sort());
    expect(new Set(zones).size).toBe(zones.length);
  });

  it("without the list of Intl gives UTC and the local zone", () => {
    const intl = Intl as unknown as { supportedValuesOf?: unknown };
    const original = intl.supportedValuesOf;
    intl.supportedValuesOf = undefined;
    try {
      expect(zoneList("Europe/Rome")).toEqual(["UTC", "Europe/Rome"]);
      expect(zoneList("UTC")).toEqual(["UTC"]);
    } finally {
      intl.supportedValuesOf = original;
    }
  });
});
