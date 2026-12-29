import { afterEach, describe, expect, it, vi } from "vitest";
import {
  detectUnit,
  floorDiv,
  hasDate,
  inUnits,
  isoInZone,
  isoUtc,
  isZone,
  localZone,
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

  it("has no date outside the range of Date, a day kept from each limit (review R2)", () => {
    const edge = 8_640_000_000_000_000n * 1_000_000n - 3n * 86_400n * S;
    expect(hasDate(edge)).toBe(true);
    expect(hasDate(-edge)).toBe(true);
    expect(hasDate(edge + 1n)).toBe(false);
    expect(hasDate(-edge - 1n)).toBe(false);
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
    expect(relative(now - 400n * day, now, "en")).toBe("1 year ago");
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

describe("review round 1", () => {
  const LIMIT = 8_640_000_000_000_000n * 1_000_000n;

  it("R1: a date at the edges of the range is out of range, without throwing", () => {
    for (const [text, zone] of [
      ["+275760-09-13 00:00", "UTC"],
      ["+275760-09-12 12:00", "Europe/Rome"],
      ["-271821-04-20 00:00", "UTC"],
      ["-271821-04-20 12:00", "America/New_York"],
    ]) {
      expect(parseDate(text!, zone!)).toEqual({ ok: false, error: "range" });
    }
  });

  it("R2: an instant with a date gives a date in every zone", () => {
    for (const ns of [LIMIT, -LIMIT, LIMIT - 259_200_000_000_000n, -LIMIT + 259_200_000_000_000n]) {
      if (!hasDate(ns)) continue;
      for (const zone of ["Europe/Rome", "America/New_York", "Pacific/Kiritimati", "UTC"]) {
        expect(isoInZone(ns, "s", zone)).not.toContain("NaN");
        expect(rfc2822InZone(ns, zone) ?? "").not.toMatch(/NaN|undefined/);
      }
    }
    expect(hasDate(LIMIT)).toBe(false);
    expect(hasDate(LIMIT - 259_200_000_000_000n)).toBe(true);
    expect(hasDate(LIMIT - 172_800_000_000_000n)).toBe(false);
  });

  it("R3: 30 days away is said in days, and never 'this month' or 'this year'", () => {
    const now = 1_700_000_000n * S;
    const day = 86_400n * S;
    // 14 November to 14 December: a whole month since R20.
    expect(relative(now + 30n * day, now, "en")).toBe("in 1 month");
    expect(relative(now - 30n * day, now, "en")).toBe("30 days ago");
    expect(relative(now - 31n * day, now, "en")).toBe("1 month ago");
    expect(relative(now - 360n * day, now, "en")).toBe("11 months ago");
    expect(relative(now - 366n * day, now, "en")).toBe("1 year ago");
  });
});

describe("review round 2", () => {
  afterEach(() => vi.restoreAllMocks());

  it("R7: a local zone Intl cannot format falls back to UTC", () => {
    vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({
      timeZone: "Etc/Unknown",
    } as Intl.ResolvedDateTimeFormatOptions);
    expect(localZone()).toBe("UTC");
  });
});

describe("review round 4", () => {
  it("R9: says amounts, never calendar words, beyond the seconds", () => {
    const now = 1_700_000_000n * S;
    const hour = 3_600n * S;
    const day = 24n * hour;
    expect(relative(now + 47n * hour, now, "en")).toBe("in 1 day");
    expect(relative(now - 700n * day, now, "en")).toBe("1 year ago");
    expect(relative(now - 59n * day, now, "en")).toBe("1 month ago");
    expect(relative(now - 400n * day, now, "it")).toBe("1 anno fa");
    expect(relative(now - 2n * hour, now, "en")).toBe("2 hours ago");
    expect(relative(now, now, "en")).toBe("now");
    expect(relative(now - 5n * S, now, "en")).toBe("5 seconds ago");
  });
});

describe("review round 6", () => {
  it("R13: one year away, 365 days or more, reads as a year", () => {
    const now = 1_700_000_000n * S;
    const day = 86_400n * S;
    expect(relative(now - 365n * day, now, "en")).toBe("1 year ago");
    // 13 November 2024, as 2024 has a leap day: eleven whole months since R20.
    expect(relative(now + 365n * day, now, "en")).toBe("in 11 months");
    expect(relative(now - 364n * day, now, "en")).toBe("11 months ago");
    expect(relative(now - 730n * day, now, "en")).toBe("2 years ago");
  });
});

describe("review round 8", () => {
  const LIMIT = 8_640_000_000_000_000n * 1_000_000n;
  const DAY = 86_400n * S;

  it("R14: every date shown can be typed back, near the limits too", () => {
    for (const ns of [LIMIT - 3n * DAY, -LIMIT + 3n * DAY, LIMIT - 3n * DAY - 1n * S]) {
      expect(hasDate(ns)).toBe(true);
      expect(parseDate(isoUtc(ns, "s"), "UTC")).toMatchObject({ ok: true, ns });
      for (const zone of ["Europe/Rome", "America/New_York", "Pacific/Kiritimati"]) {
        expect(parseDate(isoInZone(ns, "s", zone), "UTC")).toMatchObject({ ok: true, ns });
        expect(
          parseDate(isoInZone(ns, "s", zone).replace(/[+-]\d\d:\d\d(:\d\d)?$/, ""), zone),
        ).toMatchObject({
          ok: true,
          ns,
        });
      }
    }
  });

  it.each(["0.500", "1.500", "1,500", "0,500", "0 500", "012,345,678"])(
    "R15: refuses %s, which is not a thousands grouping",
    (text) => {
      expect(parseEpoch(text, "auto")).toEqual({ ok: false, error: "invalid" });
    },
  );

  it("R15: still reads real groupings", () => {
    expect(parseEpoch("1 500", "auto")).toMatchObject({ ok: true, ns: 1500n * S });
    expect(parseEpoch("1_500", "auto")).toMatchObject({ ok: true, ns: 1500n * S });
    expect(parseEpoch("1.500.000", "auto")).toMatchObject({ ok: true, ns: 1_500_000n * S });
  });

  it("R16, R17, R18: RFC 2822 only from 1900, with any number of year digits and whole minutes", () => {
    const at = (iso: string) => BigInt(Date.parse(iso)) * 1_000_000n;
    expect(rfc2822InZone(at("1900-01-01T00:00:00Z"), "UTC")).toBe(
      "Mon, 01 Jan 1900 00:00:00 +0000",
    );
    expect(rfc2822InZone(at("+012000-01-01T00:00:00Z"), "UTC")).toBe(
      "Sat, 01 Jan 12000 00:00:00 +0000",
    );
    expect(rfc2822InZone(at("1899-12-31T23:59:59Z"), "UTC")).toBeNull();
    expect(rfc2822InZone(at("0068-01-01T00:00:00Z"), "UTC")).toBeNull();
    expect(rfc2822InZone(-LIMIT + 3n * DAY, "UTC")).toBeNull();
    // Monrovia kept -00:44:30 until 1972: an offset with seconds cannot be written.
    expect(rfc2822InZone(at("1950-06-01T12:00:00Z"), "Africa/Monrovia")).toBeNull();
    expect(rfc2822InZone(at("1980-06-01T12:00:00Z"), "Africa/Monrovia")).toBe(
      "Sun, 01 Jun 1980 12:00:00 +0000",
    );
  });

  it("R19: before 1600 a zone keeps its offset of 1600, whatever the calendar", () => {
    const year1000 = BigInt(Date.UTC(1000, 0, 1)) * 1_000_000n;
    expect(zoneOffsetMs("Europe/Rome", Date.UTC(1000, 0, 1))).toBe(
      zoneOffsetMs("Europe/Rome", Date.UTC(1600, 0, 1)),
    );
    expect(isoInZone(year1000, "s", "Europe/Rome")).toBe("1000-01-01T00:49:56+00:49:56");
    expect(parseDate("1000-01-01 00:49:56", "Europe/Rome")).toMatchObject({
      ok: true,
      ns: year1000,
    });
  });

  it("R14: reads offsets with seconds, as the local mean time before 1900", () => {
    const ns = BigInt(Date.UTC(1800, 0, 1, 12)) * 1_000_000n;
    const shown = isoInZone(ns, "s", "Europe/Rome");
    expect(shown).toBe("1800-01-01T12:49:56+00:49:56");
    expect(parseDate(shown, "UTC")).toMatchObject({ ok: true, ns });
    expect(parseDate("1800-01-01 12:49:56", "Europe/Rome")).toMatchObject({ ok: true, ns });
    expect(parseDate("1800-01-01T12:49:56+004956", "UTC")).toMatchObject({ ok: true, ns });
    expect(parseDate("1800-01-01T12:49:56+00:49:60", "UTC")).toEqual({
      ok: false,
      error: "invalid",
    });
  });
});

describe("relative time counts whole calendar months (R20, THINK r2 1)", () => {
  const at = (iso: string): bigint => BigInt(Date.parse(iso)) * 1_000_000n;

  it.each([
    // R20: 59 days, less than two mean months.
    ["2023-01-01T00:00:00Z", "2023-03-01T00:00:00Z", "UTC", "2 months ago", "in 2 months"],
    ["2023-01-01T00:00:00Z", "2023-02-28T23:59:59Z", "UTC", "1 month ago", "in 1 month"],
    // The shortest and the longest month.
    ["2023-02-01T00:00:00Z", "2023-03-01T00:00:00Z", "UTC", "1 month ago", "in 1 month"],
    ["2023-01-01T00:00:00Z", "2023-01-31T23:00:00Z", "UTC", "30 days ago", "in 30 days"],
    // A day that the last month does not have counts as its last day.
    ["2024-01-31T10:00:00Z", "2024-02-29T10:00:00Z", "UTC", "1 month ago", "in 1 month"],
    ["2024-01-31T10:00:00Z", "2024-02-29T09:59:59Z", "UTC", "28 days ago", "in 28 days"],
    ["2024-02-29T00:00:00Z", "2025-02-28T00:00:00Z", "UTC", "1 year ago", "in 1 year"],
    // Years, across the leap days.
    ["2000-01-01T00:00:00Z", "2026-01-01T00:00:00Z", "UTC", "26 years ago", "in 26 years"],
    ["2025-01-01T00:00:00Z", "2025-12-31T23:59:59Z", "UTC", "11 months ago", "in 11 months"],
    ["1969-06-15T00:00:00Z", "1970-06-15T00:00:00Z", "UTC", "1 year ago", "in 1 year"],
    // Midnight to midnight in Rome: one hour less than a month in UTC.
    [
      "2024-03-15T00:00:00+01:00",
      "2024-04-15T00:00:00+02:00",
      "Europe/Rome",
      "1 month ago",
      "in 1 month",
    ],
    ["2024-03-14T23:00:00Z", "2024-04-14T22:00:00Z", "UTC", "30 days ago", "in 30 days"],
  ])("from %s to %s in %s", (first, second, zone, past, future) => {
    expect(relative(at(first), at(second), "en", zone)).toBe(past);
    expect(relative(at(second), at(first), "en", zone)).toBe(future);
  });

  it("is exact to the nanosecond", () => {
    const first = at("2023-01-01T00:00:00Z") + 1n;
    expect(relative(first, at("2023-02-01T00:00:00Z"), "en")).toBe("30 days ago");
    expect(relative(first, at("2023-02-01T00:00:00Z") + 1n, "en")).toBe("1 month ago");
  });

  it("says an amount at the limits of the dates, in every zone", () => {
    const limit = 8_640_000_000_000_000n * 1_000_000n - 3n * 86_400n * S;
    for (const zone of ["UTC", "Pacific/Kiritimati", "America/New_York"]) {
      expect(relative(limit, 0n, "en", zone)).toMatch(/^in 27\d,\d{3} years$/);
      expect(relative(-limit, 0n, "en", zone)).toMatch(/^27\d,\d{3} years ago$/);
    }
  });
});

it("R22: the zones after UTC are in the order of their code units, the local one among them", () => {
  const zones = zoneList("Etc/Local_Test");
  expect(zones[0]).toBe("UTC");
  const rest = zones.slice(1);
  expect(rest).toContain("Etc/Local_Test");
  expect(rest.every((zone, i) => i === 0 || rest[i - 1]! < zone)).toBe(true);
});
