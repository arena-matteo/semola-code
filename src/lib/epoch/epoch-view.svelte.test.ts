import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushSync, mount, unmount } from "svelte";
import EpochView from "./EpochView.svelte";
import { epochState, resetEpochState } from "./state.svelte";
import { setCurrentLocale } from "../i18n/state.svelte";

const logEvent = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("../log", () => ({ logEvent }));

/** 2023-11-14T22:13:20Z */
const NOW = 1_700_000_000_000;

let app: Record<string, unknown> | null = null;
let target: HTMLElement;

function render(over: { active?: boolean; copy?: (text: string) => Promise<void> } = {}) {
  target = document.createElement("div");
  document.body.append(target);
  const said: [string, boolean | undefined][] = [];
  const copied: string[] = [];
  const state = $state({
    active: true,
    copy: async (text: string) => {
      copied.push(text);
    },
    say: (text: string, error?: boolean) => said.push([text, error]),
    pickZone: async (zones: readonly string[], current: string) => {
      offered.push([zones, current]);
      return nextZone;
    },
    now: () => clock,
    ...over,
  });
  app = mount(EpochView, { target, props: state });
  flushSync();
  return { state, said, copied };
}

let clock = NOW;
const q = <T extends HTMLElement>(s: string) => target.querySelector<T>(s)!;
const field = (label: string) => q<HTMLInputElement>(`input[aria-label="${label}"]`);
const value = (row: string) => q(`[data-row="${row}"] output`).textContent;
const note = (id: string) => q(`#${id}`).textContent!.trim();

function type(input: HTMLInputElement, text: string) {
  input.value = text;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  flushSync();
}

/** The zone the next pick answers (null: cancelled), and what the picks were offered. */
let nextZone: string | null = null;
const offered: [readonly string[], string][] = [];

/** Picks a zone through the zone button, or a unit through its toggle. */
async function choose(id: string, value: string) {
  if (id === "epoch-unit") {
    q<HTMLButtonElement>(`[data-unit="${value}"]`).click();
    flushSync();
    return;
  }
  nextZone = value;
  q<HTMLButtonElement>("#epoch-zone").click();
  await vi.waitFor(() => expect(q("#epoch-zone").dataset.value).toBe(value));
  flushSync();
}

const zoneButton = () => q<HTMLButtonElement>("#epoch-zone");

beforeEach(() => {
  vi.useFakeTimers();
  clock = NOW;
  logEvent.mockClear();
  resetEpochState();
  setCurrentLocale("en");
});

afterEach(() => {
  if (app) unmount(app);
  app = null;
  target?.remove();
  vi.useRealTimers();
});

describe("EpochView", () => {
  it("converts an epoch with its detected unit in UTC and in the zone", async () => {
    render();
    await choose("epoch-zone", "Europe/Rome");
    type(field("Epoch value"), "1700000000123");
    expect(note("epoch-to-date-note")).toBe("Read as ms");
    expect(value("isoUtc")).toBe("2023-11-14T22:13:20.123Z");
    expect(value("isoZone")).toBe("2023-11-14T23:13:20.123+01:00");
    expect(value("rfc")).toBe("Tue, 14 Nov 2023 23:13:20 +0100");
    expect(value("relative")).toBe("now");
    expect(value("to-s")).toBe("1700000000");
    expect(value("to-us")).toBe("1700000000123000");
    expect(value("to-ns")).toBe("1700000000123000000");
    expect(q('[data-row="isoZone"] .label').textContent).toBe("ISO 8601, Europe/Rome");
  });

  it("follows the chosen unit and says when the input is wrong", async () => {
    render();
    type(field("Epoch value"), "-1");
    await choose("epoch-unit", "ns");
    expect(note("epoch-to-date-note")).toBe("");
    expect(value("isoUtc")).toBe("1969-12-31T23:59:59.999999999Z");
    expect(value("to-s")).toBe("-1");
    type(field("Epoch value"), "12.5");
    expect(field("Epoch value").getAttribute("aria-invalid")).toBe("true");
    expect(note("epoch-to-date-note")).toContain("Write a whole number");
    expect(target.querySelector('[data-row="isoUtc"]')).toBeNull();
  });

  it("gives only the units outside the years of Date", () => {
    render();
    type(field("Epoch value"), "9".repeat(25));
    expect(target.querySelector('[data-row="isoUtc"]')).toBeNull();
    expect(target.textContent).toContain("only the units are given");
    expect(value("to-ns")).toBe("9".repeat(25));
  });

  it("converts a date in the zone and names a time moved by summer time", async () => {
    render();
    await choose("epoch-zone", "Europe/Rome");
    type(field("Date and time"), "2026-03-29 02:30");
    expect(note("epoch-from-date-note")).toBe(
      "This time does not exist in Europe/Rome (the clocks moved forward): it was moved to 2026-03-29T03:30:00+02:00.",
    );
    expect(value("from-s")).toBe(String(Date.UTC(2026, 2, 29, 1, 30) / 1000));
    type(field("Date and time"), "2026-10-25 02:30");
    expect(note("epoch-from-date-note")).toContain("happens twice");
    type(field("Date and time"), "2023-11-14T22:13:20.5Z");
    expect(note("epoch-from-date-note")).toBe(
      "The offset written in the date is used, not the time zone.",
    );
    expect(value("from-ns")).toBe("1700000000500000000");
    type(field("Date and time"), "yesterday");
    expect(note("epoch-from-date-note")).toContain("YYYY-MM-DD");
  });

  it("offers UTC first in the zone pick and starts on the local zone; Esc keeps the zone", async () => {
    render();
    expect(zoneButton().dataset.value).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone);
    expect(q("label[for=epoch-zone]").textContent).toBe("Time zone");
    nextZone = null;
    offered.length = 0;
    zoneButton().click();
    await vi.waitFor(() => expect(offered).toHaveLength(1));
    const [zones, current] = offered[0]!;
    expect(zones[0]).toBe("UTC");
    expect(zones).toContain("America/New_York");
    expect(current).toBe(zoneButton().dataset.value);
    flushSync();
    expect(zoneButton().dataset.value).toBe(current);
  });

  it("chooses the unit with toggle buttons, one pressed", async () => {
    render();
    const pressed = () =>
      [...target.querySelectorAll<HTMLElement>('[role="group"][aria-label="Unit"] button')]
        .filter((b) => b.getAttribute("aria-pressed") === "true")
        .map((b) => b.dataset.unit);
    expect(pressed()).toEqual(["auto"]);
    await choose("epoch-unit", "us");
    expect(pressed()).toEqual(["us"]);
    expect(target.querySelector("select, [role=listbox]")).toBeNull();
  });

  it("ticks every second while shown, and pauses", () => {
    const { state } = render();
    expect(value("now-s")).toBe("1700000000");
    clock += 1000;
    vi.advanceTimersByTime(1000);
    flushSync();
    expect(value("now-s")).toBe("1700000001");
    const pause = q<HTMLButtonElement>("button.pause");
    pause.click();
    flushSync();
    expect(pause.textContent!.trim()).toBe("Resume");
    expect(pause.getAttribute("aria-pressed")).toBe("true");
    clock += 5000;
    vi.advanceTimersByTime(5000);
    flushSync();
    expect(value("now-s")).toBe("1700000001");
    pause.click();
    flushSync();
    expect(value("now-s")).toBe("1700000006");
    state.active = false;
    flushSync();
    clock += 3000;
    vi.advanceTimersByTime(3000);
    flushSync();
    expect(value("now-s")).toBe("1700000006");
  });

  it("copies a value and says so, or says the clipboard refused", async () => {
    const { said, copied } = render();
    type(field("Epoch value"), "1700000000");
    q<HTMLButtonElement>('[data-row="isoUtc"] button.copy').click();
    await vi.waitFor(() => expect(said).toHaveLength(1));
    expect(copied).toEqual(["2023-11-14T22:13:20Z"]);
    expect(said[0]).toEqual(["Copied: ISO 8601, UTC", undefined]);
    if (app) unmount(app);
    target.remove();
    const refused = render({ copy: () => Promise.reject(new Error("denied")) });
    q<HTMLButtonElement>('[data-row="now-ms"] button.copy').click();
    await vi.waitFor(() => expect(refused.said).toHaveLength(1));
    expect(refused.said[0]![1]).toBe(true);
  });

  it("logs a conversion without its value", () => {
    render();
    type(field("Epoch value"), "1700000000");
    field("Epoch value").dispatchEvent(new Event("change", { bubbles: true }));
    type(field("Date and time"), "2023-11-14 22:13");
    field("Date and time").dispatchEvent(new Event("change", { bubbles: true }));
    expect(logEvent.mock.calls).toEqual([
      ["epoch.convert", { direction: "toDate", unit: "s" }],
      ["epoch.convert", { direction: "fromDate", unit: "ns" }],
    ]);
    expect(JSON.stringify(logEvent.mock.calls)).not.toContain("1700000000");
  });

  it("speaks Italian", () => {
    setCurrentLocale("it");
    render();
    type(field("Valore epoch"), "1700000000");
    expect(note("epoch-to-date-note")).toBe("Letto come s");
    expect(q('[data-row="to-ms"] .label').textContent).toBe("Millisecondi");
  });

  it("keeps the zone, the fields and the pause for the session", async () => {
    render();
    await choose("epoch-zone", "America/New_York");
    type(field("Epoch value"), "1700000000");
    q<HTMLButtonElement>("button.pause").click();
    flushSync();
    if (app) unmount(app);
    target.remove();
    render();
    expect(zoneButton().dataset.value).toBe("America/New_York");
    expect(field("Epoch value").value).toBe("1700000000");
    expect(value("isoZone")).toBe("2023-11-14T17:13:20-05:00");
    expect(q("button.pause").getAttribute("aria-pressed")).toBe("true");
    expect(epochState.zone).toBe("America/New_York");
  });

  it("colors the parts of each value and spaces long numbers, copying them unchanged", async () => {
    const { copied } = render();
    type(field("Epoch value"), "-1700000000123456789");
    const iso = q('[data-row="isoUtc"] output');
    expect([...iso.children].map((e) => e.className.split(" ")[0])).toEqual([
      "p-date",
      "p-sep",
      "p-time",
      "p-fraction",
      "p-zone",
    ]);
    const ns = q('[data-row="to-ns"] output');
    expect(ns.querySelectorAll(".p-digits.spaced")).toHaveLength(6);
    expect(ns.querySelector(".p-sign")!.textContent).toBe("-");
    expect(ns.textContent).toBe("-1700000000123456789");
    q<HTMLButtonElement>('[data-row="to-ns"] button.copy').click();
    await vi.waitFor(() => expect(copied).toEqual(["-1700000000123456789"]));
  });

  it("marks a wrong value as an error", () => {
    render();
    type(field("Epoch value"), "12.5");
    expect(q("#epoch-to-date-note").classList.contains("error")).toBe(true);
    type(field("Epoch value"), "12");
    expect(q("#epoch-to-date-note").classList.contains("error")).toBe(false);
  });

  it("R4: a paused Now keeps its instant when the tab is shown again", () => {
    render();
    q<HTMLButtonElement>("button.pause").click();
    flushSync();
    expect(value("now-s")).toBe("1700000000");
    if (app) unmount(app);
    target.remove();
    clock += 10_000;
    vi.setSystemTime(clock);
    render();
    expect(value("now-s")).toBe("1700000000");
    q<HTMLButtonElement>("button.pause").click();
    flushSync();
    expect(value("now-s")).toBe("1700000010");
  });

  it("R10: Relative is measured from the present also while Now is paused", () => {
    render();
    q<HTMLButtonElement>("button.pause").click();
    flushSync();
    clock += 3_600_000;
    vi.advanceTimersByTime(3_600_000);
    flushSync();
    type(field("Epoch value"), String((NOW + 3_600_000 - 1_800_000) / 1000));
    expect(value("relative")).toBe("30 minutes ago");
    expect(value("now-s")).toBe("1700000000");
  });

  it("R20: Relative counts the months in the chosen zone", async () => {
    // Midnight of 15 March to midnight of 15 April in Rome: an hour short of a month in UTC.
    clock = Date.parse("2024-04-15T00:00:00+02:00");
    vi.setSystemTime(clock);
    render();
    type(field("Epoch value"), String(Date.parse("2024-03-15T00:00:00+01:00") / 1000));
    await choose("epoch-zone", "UTC");
    expect(value("relative")).toBe("30 days ago");
    await choose("epoch-zone", "Europe/Rome");
    expect(value("relative")).toBe("1 month ago");
  });

  it("R21: what the clock changes is not announced, what the user's typing changes is", () => {
    render();
    type(field("Epoch value"), "1700000000");
    type(field("Date and time"), "2023-11-14 22:13");
    // An <output> is a polite live region unless it says otherwise.
    const quiet = [...target.querySelectorAll<HTMLElement>("[data-row]")]
      .filter((row) => row.querySelector("output")?.getAttribute("aria-live") === "off")
      .map((row) => row.dataset.row);
    expect(quiet).toEqual(["relative", "now-s", "now-ms", "now-us", "now-ns"]);
  });
});
