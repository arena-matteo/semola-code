// Epoch converter model (m1-epoch-converter, KB §l, THINK 1-5): pure functions, no UI.
// Every instant is a BigInt count of nanoseconds since 1970-01-01T00:00:00Z, so microseconds and
// nanoseconds never lose precision. `Date` only reads calendar fields, at millisecond precision;
// the digits below the millisecond come from the BigInt. Zones come from Intl, never from a table.

export type Unit = "s" | "ms" | "us" | "ns";
export type UnitChoice = Unit | "auto";

export const UNITS: readonly Unit[] = ["s", "ms", "us", "ns"];

const NS_PER: Record<Unit, bigint> = { s: 1_000_000_000n, ms: 1_000_000n, us: 1_000n, ns: 1n };
/** Digits of the fraction of a second shown for each unit. */
const FRACTION_DIGITS: Record<Unit, number> = { s: 0, ms: 3, us: 6, ns: 9 };
/** The range of `Date`: ±8.64e15 ms. */
const DATE_LIMIT_NS = 8_640_000_000_000_000n * NS_PER.ms;
const DAY_MS = 86_400_000;

/** Division rounding toward minus infinity, as epoch tools do for negative values. */
export function floorDiv(a: bigint, b: bigint): bigint {
  const q = a / b;
  return a % b !== 0n && a < 0n !== b < 0n ? q - 1n : q;
}

function floorMod(a: bigint, b: bigint): bigint {
  return a - floorDiv(a, b) * b;
}

/** Unit of a value by its number of digits (sign excluded): today's dates have 10, 13, 16 and 19. */
export function detectUnit(digits: number): Unit {
  if (digits <= 11) return "s";
  if (digits <= 14) return "ms";
  if (digits <= 17) return "us";
  return "ns";
}

export type ParsedEpoch =
  | { ok: true; ns: bigint; unit: Unit; detected: boolean }
  | { ok: false; error: "empty" | "invalid" };

/**
 * An integer with an optional sign, written plainly or in groups of three digits separated by one
 * of space, `_`, `,` or `.` (thousands separators). Anything else, decimals included, is invalid.
 */
export function parseEpoch(text: string, choice: UnitChoice): ParsedEpoch {
  const trimmed = text.trim();
  if (trimmed === "") return { ok: false, error: "empty" };
  const grouped = /^([+-]?)(\d{1,3}(?:([ _.,])\d{3})(?:\3\d{3})*)$/.exec(trimmed);
  const plain = /^([+-]?)(\d+)$/.exec(trimmed);
  const match = plain ?? grouped;
  if (!match) return { ok: false, error: "invalid" };
  const digits = match[2]!.replace(/[ _.,]/g, "");
  const unit = choice === "auto" ? detectUnit(digits.replace(/^0+(?=\d)/, "").length) : choice;
  const value = BigInt(digits) * (match[1] === "-" ? -1n : 1n);
  return { ok: true, ns: value * NS_PER[unit], unit, detected: choice === "auto" };
}

/** The instant in each unit, truncated toward minus infinity. */
export function inUnits(ns: bigint): Record<Unit, bigint> {
  return {
    s: floorDiv(ns, NS_PER.s),
    ms: floorDiv(ns, NS_PER.ms),
    us: floorDiv(ns, NS_PER.us),
    ns,
  };
}

/** Whether `Date` can show the instant (THINK 2): outside it only the units are given. */
export function hasDate(ns: bigint): boolean {
  return ns >= -DATE_LIMIT_NS && ns <= DATE_LIMIT_NS;
}

function msOf(ns: bigint): number {
  return Number(floorDiv(ns, NS_PER.ms));
}

const pad = (n: number, width = 2): string => String(Math.abs(n)).padStart(width, "0");

/** ISO 8601 year: four digits, or six with a sign outside 0000-9999. */
function isoYear(year: number): string {
  return year >= 0 && year <= 9999 ? pad(year, 4) : `${year < 0 ? "-" : "+"}${pad(year, 6)}`;
}

function fraction(ns: bigint, unit: Unit): string {
  const digits = FRACTION_DIGITS[unit];
  if (digits === 0) return "";
  return "." + floorMod(ns, NS_PER.s).toString().padStart(9, "0").slice(0, digits);
}

interface Fields {
  year: number;
  month: number; // 1-12
  day: number;
  hour: number;
  minute: number;
  second: number;
  weekday: number; // 0 = Sunday
}

function utcFields(ms: number): Fields {
  const d = new Date(ms);
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    hour: d.getUTCHours(),
    minute: d.getUTCMinutes(),
    second: d.getUTCSeconds(),
    weekday: d.getUTCDay(),
  };
}

/** Milliseconds since the epoch of a wall time read as UTC (years 0-99 are not 1900-1999). */
function wallAsUtc(f: Omit<Fields, "weekday">, ms = 0): number {
  const d = new Date(0);
  d.setUTCFullYear(f.year, f.month - 1, f.day);
  d.setUTCHours(f.hour, f.minute, f.second, ms);
  return d.getTime();
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function zoneFormatter(zone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(zone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      hourCycle: "h23",
      era: "short",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    });
    formatters.set(zone, formatter);
  }
  return formatter;
}

/** Whether Intl knows the zone. */
export function isZone(zone: string): boolean {
  try {
    zoneFormatter(zone);
    return true;
  } catch {
    return false;
  }
}

/** Offset of the zone from UTC at an instant, in milliseconds (whole seconds). */
export function zoneOffsetMs(zone: string, ms: number): number {
  const parts: Record<string, string> = {};
  for (const part of zoneFormatter(zone).formatToParts(new Date(ms))) parts[part.type] = part.value;
  const year = Number(parts.year);
  const wall = wallAsUtc({
    year: parts.era === "BC" || parts.era === "B" ? 1 - year : year,
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour) % 24,
    minute: Number(parts.minute),
    second: Number(parts.second),
  });
  return wall - (ms - (((ms % 1000) + 1000) % 1000));
}

function offsetText(offsetMs: number, colon: boolean): string {
  const total = Math.round(offsetMs / 1000);
  const sign = total < 0 ? "-" : "+";
  const abs = Math.abs(total);
  const sep = colon ? ":" : "";
  const seconds = abs % 60 !== 0 ? `${sep}${pad(abs % 60)}` : "";
  return `${sign}${pad(Math.floor(abs / 3600))}${sep}${pad(Math.floor((abs % 3600) / 60))}${seconds}`;
}

function isoFrom(f: Fields, ns: bigint, unit: Unit): string {
  const date = `${isoYear(f.year)}-${pad(f.month)}-${pad(f.day)}`;
  return `${date}T${pad(f.hour)}:${pad(f.minute)}:${pad(f.second)}${fraction(ns, unit)}`;
}

/** ISO 8601 in UTC, with the fraction to the precision of the unit. */
export function isoUtc(ns: bigint, unit: Unit): string {
  return `${isoFrom(utcFields(msOf(ns)), ns, unit)}Z`;
}

/** ISO 8601 in the zone, with its offset. */
export function isoInZone(ns: bigint, unit: Unit, zone: string): string {
  const ms = msOf(ns);
  const offset = zoneOffsetMs(zone, ms);
  return `${isoFrom(utcFields(ms + offset), ns, unit)}${offsetText(offset, true)}`;
}

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** RFC 2822-like text in the zone: "Mon, 21 Dec 2026 19:00:00 +0100" (English names, as the RFC). */
export function rfc2822InZone(ns: bigint, zone: string): string {
  const ms = msOf(ns);
  const offset = zoneOffsetMs(zone, ms);
  const f = utcFields(ms + offset);
  const time = `${pad(f.hour)}:${pad(f.minute)}:${pad(f.second)}`;
  return `${DAYS[f.weekday]}, ${pad(f.day)} ${MONTHS[f.month - 1]} ${f.year} ${time} ${offsetText(offset, false)}`;
}

/** "3 days ago" or "in 2 hours" in the app's language, from the instant and the present. */
export function relative(ns: bigint, nowNs: bigint, locale: string): string {
  const seconds = Number(floorDiv(ns - nowNs, NS_PER.s));
  const abs = Math.abs(seconds);
  const format = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  if (abs < 60) return format.format(seconds, "second");
  if (abs < 3_600) return format.format(Math.trunc(seconds / 60), "minute");
  if (abs < 86_400) return format.format(Math.trunc(seconds / 3_600), "hour");
  const days = seconds / 86_400;
  if (Math.abs(days) < 30) return format.format(Math.trunc(days), "day");
  const months = days / 30.436875;
  if (Math.abs(months) < 12) return format.format(Math.trunc(months), "month");
  return format.format(Math.trunc(months / 12), "year");
}

export type ParsedDate =
  | {
      ok: true;
      ns: bigint;
      /** exact: the time exists once; gap: it did not exist and was moved forward; overlap: it existed twice, the earlier was taken. */
      kind: "exact" | "gap" | "overlap";
      /** Whether the text named its own offset (Z or ±hh:mm), so the zone was not used. */
      ownOffset: boolean;
    }
  | { ok: false; error: "empty" | "invalid" | "range" };

const DATE_RE =
  /^([+-]\d{6}|\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:[.,](\d{1,9}))?)?\s*(Z|[+-]\d{2}:?\d{2})?$/i;

/**
 * A date and time, `YYYY-MM-DD HH:MM[:SS[.fraction]]` (or with `T`), read in the zone unless it ends
 * with `Z` or an offset (THINK 5).
 */
export function parseDate(text: string, zone: string): ParsedDate {
  const trimmed = text.trim();
  if (trimmed === "") return { ok: false, error: "empty" };
  const m = DATE_RE.exec(trimmed);
  if (!m) return { ok: false, error: "invalid" };
  const wall = {
    year: Number(m[1]),
    month: Number(m[2]),
    day: Number(m[3]),
    hour: Number(m[4]),
    minute: Number(m[5]),
    second: Number(m[6] ?? "0"),
  };
  if (
    wall.month < 1 ||
    wall.month > 12 ||
    wall.day < 1 ||
    wall.hour > 23 ||
    wall.minute > 59 ||
    wall.second > 59
  ) {
    return { ok: false, error: "invalid" };
  }
  const wallMs = wallAsUtc(wall);
  if (Number.isNaN(wallMs)) return { ok: false, error: "range" };
  const check = utcFields(wallMs);
  if (check.day !== wall.day || check.month !== wall.month) return { ok: false, error: "invalid" };
  const sub = BigInt((m[7] ?? "").padEnd(9, "0"));
  const toNs = (ms: number): bigint => BigInt(ms) * NS_PER.ms + sub;

  let result: { ms: number; kind: "exact" | "gap" | "overlap" };
  const suffix = m[8];
  if (suffix !== undefined) {
    let offset = 0;
    if (suffix.toUpperCase() !== "Z") {
      const digits = suffix.replace(":", "");
      const sign = digits.startsWith("-") ? -1 : 1;
      const hours = Number(digits.slice(1, 3));
      const minutes = Number(digits.slice(3, 5));
      if (hours > 23 || minutes > 59) return { ok: false, error: "invalid" };
      offset = sign * (hours * 3_600_000 + minutes * 60_000);
    }
    result = { ms: wallMs - offset, kind: "exact" };
  } else {
    result = wallToInstant(wallMs, zone);
  }
  const ns = toNs(result.ms);
  if (!hasDate(ns)) return { ok: false, error: "range" };
  return { ok: true, ns, kind: result.kind, ownOffset: suffix !== undefined };
}

/**
 * The instant of a wall time in a zone. The offsets one day before and after are the candidates:
 * one that gives back the same wall time is a solution; two different solutions are an overlap
 * (the earlier wins); none is a gap, where the offset before the change moves the time forward.
 */
function wallToInstant(
  wallMs: number,
  zone: string,
): { ms: number; kind: "exact" | "gap" | "overlap" } {
  const before = zoneOffsetMs(zone, wallMs - DAY_MS);
  const after = zoneOffsetMs(zone, wallMs + DAY_MS);
  const solutions = [...new Set([wallMs - before, wallMs - after])]
    .filter((ms) => ms + zoneOffsetMs(zone, ms) === wallMs)
    .sort((a, b) => a - b);
  if (solutions.length === 0) return { ms: wallMs - before, kind: "gap" };
  return { ms: solutions[0]!, kind: solutions.length > 1 ? "overlap" : "exact" };
}

/** The zone of the computer, or UTC when Intl does not say. */
export function localZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

/** UTC first, then the zones Intl lists (THINK 6); without the list, UTC and the local zone. */
export function zoneList(local = localZone()): string[] {
  const supported = (Intl as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf;
  let zones: string[] = [];
  if (typeof supported === "function") {
    try {
      zones = supported.call(Intl, "timeZone");
    } catch {
      zones = [];
    }
  }
  const rest = new Set(zones.filter((z) => z !== "UTC"));
  if (local !== "UTC") rest.add(local);
  return ["UTC", ...[...rest].sort()];
}

/** The present, in nanoseconds (millisecond precision). */
export function nowNs(now = Date.now()): bigint {
  return BigInt(now) * NS_PER.ms;
}
