// The Syntax Colors tab and the color picker (m1-syntax-palettes, THINK decisions 5 and 6).
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { flushSync, mount, unmount } from "svelte";
import { get } from "svelte/store";
import SyntaxColorsView from "./SyntaxColorsView.svelte";
import ColorPicker from "./ColorPicker.svelte";
import { createSchemeController } from "./style/scheme";
import { createPaletteController, type PaletteIo } from "./style/syntax-palette-controller";
import { setCurrentLocale } from "../lib/i18n/state.svelte";
import { hexToHsv, hsvToHex, normalizeHex } from "../lib/ui/color";
import { preferenceCommands } from "./commands/preferences";
import { SYNTAX_CATEGORIES, categoryAt, categoryOfClass, syntaxStyle } from "../lib/editor/syntax";
import type { WorkbenchContext } from "./commands/context";

beforeAll(() => {
  const rect = { x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 };
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () => ({ ...rect, toJSON: () => rect }) as DOMRect;
});

let app: Record<string, unknown> | null = null;
afterEach(() => {
  if (app) unmount(app);
  app = null;
  document.body.innerHTML = "";
  document.getElementById("wb-syntax-palette")?.remove();
  setCurrentLocale("en");
});

const settle = async () => {
  for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
  flushSync();
};

interface FakeFiles {
  saved: [string, string][];
  pickSave: (title: string, suggested: string) => Promise<string | null>;
  write: (path: string, text: string) => Promise<unknown>;
  pickOpen: (title: string) => Promise<string | null>;
  read: (path: string) => Promise<unknown>;
  open: string | null;
  content: unknown;
}
function fakeFiles(): FakeFiles {
  const f: FakeFiles = {
    saved: [],
    open: "/in/theme.json",
    content: null,
    pickSave: async (_t, suggested) => `/out/${suggested}`,
    write: async (path, text) => void f.saved.push([path, text]),
    pickOpen: async () => f.open,
    read: async () => f.content,
  };
  return f;
}

let schemeFails = false;
async function setup(files: Record<string, unknown> = {}, active = "", fs = fakeFiles()) {
  schemeFails = false;
  setCurrentLocale("en");
  const disk = new Map<string, unknown>(Object.entries(files));
  const io: PaletteIo = {
    list: async () => ({
      palettes: [...disk].map(([id, json]) => ({
        file: `${id}.json`,
        json: json as Record<string, unknown>,
      })),
      errors: [],
      skipped: 0,
    }),
    write: vi.fn(
      async (id: string, json: Record<string, unknown>) => void disk.set(id, structuredClone(json)),
    ),
    remove: vi.fn(async (id: string) => void disk.delete(id)),
  };
  const theme = createSchemeController({
    root: document.createElement("div"),
    media: null,
    log: () => undefined,
  });
  const controller = createPaletteController({ theme, io, log: () => undefined });
  await controller.load();
  const onuse = vi.fn(async () => undefined);
  const events: [string, unknown][] = [];
  const target = document.createElement("div");
  document.body.appendChild(target);
  app = mount(SyntaxColorsView, {
    target,
    props: {
      controller,
      theme,
      languages: [
        { id: "javascript", name: "JavaScript" },
        { id: "python", name: "Python" },
      ],
      active,
      onuse,
      // The app saves ui.colorScheme and the theme follows (CR-002); here the theme directly.
      onscheme: async (scheme: "light" | "dark") => {
        if (schemeFails) throw new Error("io");
        theme.setSetting(scheme);
      },
      saveDelay: 0,
      files: fs as never,
      log: (name: string, fields?: unknown) => void events.push([name, fields]),
    },
  });
  flushSync();
  const q = <T extends Element>(s: string) => target.querySelector<T>(s);
  const swatch = (category: string, variant: string) =>
    q<HTMLButtonElement>(`[data-category="${category}"] .swatch[data-variant="${variant}"]`)!;
  const button = (text: string) =>
    [...target.querySelectorAll<HTMLButtonElement>("button")].find(
      (b) => b.textContent!.trim() === text,
    )!;
  return { disk, io, theme, controller, onuse, target, q, swatch, button, fs, events };
}

describe("Syntax Colors tab", () => {
  it("starts empty; New makes a palette from the theme's colors, shown inherited", async () => {
    const env = await setup();
    expect(env.target.textContent).toContain("No palette yet");
    env.button("New").click();
    await settle();
    expect([...env.disk.keys()]).toEqual(["palette-1"]);
    expect(env.q(".name")).not.toBeNull();
    // CR-001: the ten essential categories, the others behind More categories; one preview.
    expect(env.target.querySelectorAll("[data-category]")).toHaveLength(10);
    expect(env.swatch("keyword", "light").classList.contains("inherited")).toBe(true);
    expect(env.target.querySelectorAll(".sample .cm-editor")).toHaveLength(1);
    const more = env.q<HTMLButtonElement>(".more")!;
    expect(more.getAttribute("aria-expanded")).toBe("false");
    expect(more.textContent).toContain("More categories (22)");
    more.click();
    flushSync();
    expect(env.target.querySelectorAll("[data-category]")).toHaveLength(32);
  });

  it("a color picked is saved and applied; reset goes back to the inherited one", async () => {
    const env = await setup({ night: { version: 1, id: "night", name: "Night" } }, "night");
    env.controller.setSetting("night");
    env.swatch("functionCall", "light").click();
    flushSync();
    const hex = env.q<HTMLInputElement>(".picker .hex")!;
    hex.value = "#ff8800";
    hex.dispatchEvent(new Event("input", { bubbles: true }));
    hex.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await settle();
    expect((env.disk.get("night") as { light: object }).light).toEqual({ functionCall: "#ff8800" });
    expect(document.getElementById("wb-syntax-palette")!.textContent).toContain(
      "--wb-syntax-c-function-call: #ff8800",
    );
    expect(env.swatch("functionCall", "light").classList.contains("inherited")).toBe(false);
    // The preview editors show it too.
    const sample = env.q<HTMLElement>('.sample[data-variant="light"] .cm-editor')!;
    expect(sample.style.getPropertyValue("--wb-syntax-c-function-call")).toBe("#ff8800");
    env.q<HTMLButtonElement>('[data-category="functionCall"] .reset')!.click();
    await settle();
    expect((env.disk.get("night") as { light: object }).light).toEqual({});
  });

  it("an exception for one language stays in that language", async () => {
    const env = await setup({ night: { version: 1, id: "night", name: "Night" } });
    env.q<HTMLButtonElement>("#syntax-scope")!.click();
    flushSync();
    env.q<HTMLElement>('[role="option"][data-value="python"]')!.click();
    flushSync();
    // One variant at a time (CR-001): switch to Dark first.
    env.q<HTMLButtonElement>('.switch [data-variant="dark"]')!.click();
    flushSync();
    expect(env.q('.sample[data-variant="dark"]')).not.toBeNull();
    env.swatch("keyword", "dark").click();
    flushSync();
    const hex = env.q<HTMLInputElement>(".picker .hex")!;
    hex.value = "0a0";
    hex.dispatchEvent(new Event("input", { bubbles: true }));
    env.q<HTMLButtonElement>(".picker .ok")!.click();
    await settle();
    expect(env.disk.get("night")).toMatchObject({
      light: {},
      dark: {},
      languages: { python: { light: {}, dark: { keyword: "#00aa00" } } },
    });
  });

  it("uses, duplicates, saves as a theme's adjustments and deletes after asking", async () => {
    const env = await setup(
      { night: { version: 1, id: "night", name: "Night", light: { keyword: "#123456" } } },
      "night",
    );
    // One Apply to (CR-001): All themes is the active palette.
    const apply = () => env.q<HTMLButtonElement>("#syntax-apply")!;
    const choose = async (value: string) => {
      apply().click();
      flushSync();
      env.q<HTMLElement>(`[role="option"][data-value="${value}"]`)!.click();
      await settle();
    };
    expect(apply().dataset.value).toBe("all");
    expect(env.q('[data-id="night"] .badge')!.textContent).toBe("All themes");
    await choose("none");
    expect(env.onuse).toHaveBeenLastCalledWith("");
    env.button("Duplicate").click();
    await settle();
    expect(env.disk.get("night-copy")).toMatchObject({
      name: "Night copy",
      light: { keyword: "#123456" },
    });
    await choose("only:semola-classic");
    expect(env.disk.get("night-copy")).toMatchObject({ theme: "semola-classic" });
    expect(env.q('[data-id="night-copy"] .badge')!.textContent).toBe("Only Semola Classic");
    await choose("all");
    expect(env.onuse).toHaveBeenLastCalledWith("night-copy");
    expect((env.disk.get("night-copy") as { theme?: string }).theme).toBeUndefined();
    env.button("Delete").click();
    flushSync();
    expect(env.target.textContent).toContain("Delete this palette?");
    env.q<HTMLButtonElement>(".danger")!.click();
    await settle();
    expect([...env.disk.keys()]).toEqual(["night"]);
    expect(get(env.controller.palettes).map((p) => p.id)).toEqual(["night"]);
  });

  it("Light/Dark switches the app's scheme (CR-002); a failure is said", async () => {
    const env = await setup({ night: { version: 1, id: "night", name: "Night" } });
    const dark = env.q<HTMLButtonElement>('.switch [data-variant="dark"]')!;
    expect(dark.getAttribute("aria-pressed")).toBe("false");
    dark.click();
    await settle();
    expect(env.theme.current().scheme).toBe("dark");
    expect(dark.getAttribute("aria-pressed")).toBe("true");
    expect(env.q('.sample[data-variant="dark"]')).not.toBeNull();
    // The app's scheme changed elsewhere (Settings): the tab follows.
    env.theme.setSetting("light");
    flushSync();
    expect(env.q('.sample[data-variant="light"]')).not.toBeNull();
    schemeFails = true;
    dark.click();
    await settle();
    expect(env.theme.current().scheme).toBe("light");
    expect(env.target.textContent).toContain("The color scheme could not be saved in the settings");
  });

  it("warns where the contrast with the background is low", async () => {
    const env = await setup({
      pale: { version: 1, id: "pale", name: "Pale", light: { string: "#fefefe" } },
    });
    expect(env.q('[data-category="string"] .warn')).not.toBeNull();
    expect(env.q('[data-category="string"] .warn')!.getAttribute("aria-label")).toMatch(
      /Low contrast/,
    );
  });

  it("is translated", async () => {
    const env = await setup({ n: { version: 1, id: "n", name: "N" } });
    setCurrentLocale("it");
    flushSync();
    expect(env.target.textContent).toContain("Funzione chiamata");
    expect(env.target.textContent).toContain("Altre categorie (22)");
    expect(env.target.textContent).toContain("Applica a");
  });
});

describe("click in the preview (CR-001)", () => {
  async function highlighted(target: HTMLElement) {
    for (let i = 0; i < 100; i++) {
      if (target.querySelector(".sample .cm-content span[class]")) return;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error("the preview was not highlighted");
  }

  it("names the category under the pointer and opens its color on click", async () => {
    const env = await setup({ night: { version: 1, id: "night", name: "Night" } });
    await highlighted(env.target);
    const sample = env.q<HTMLElement>(".sample")!;
    const spans = [...sample.querySelectorAll<HTMLElement>(".cm-content span[class]")];
    const method = spans.find((s) => categoryAt(s, sample) === "method")!;
    expect(method).toBeTruthy();
    method.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
    flushSync();
    expect(env.q(".pointed")!.textContent).toContain("Method: click to change its color");
    expect(env.q(".more")!.getAttribute("aria-expanded")).toBe("false");
    method.click();
    await settle();
    // An advanced category: More categories opens, the row is marked and its picker is open.
    expect(env.q(".more")!.getAttribute("aria-expanded")).toBe("true");
    expect(env.q('[data-category="method"]')!.classList.contains("picked")).toBe(true);
    expect(env.q('[data-category="method"] .picker')).not.toBeNull();
    const hex = env.q<HTMLInputElement>(".picker .hex")!;
    hex.value = "#ff8800";
    hex.dispatchEvent(new Event("input", { bubbles: true }));
    hex.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await settle();
    expect((env.disk.get("night") as { light: object }).light).toEqual({ method: "#ff8800" });
  });

  it("plain text has no category; the hint comes back when the pointer leaves", async () => {
    const env = await setup({ night: { version: 1, id: "night", name: "Night" } });
    await highlighted(env.target);
    const sample = env.q<HTMLElement>(".sample")!;
    const line = sample.querySelector<HTMLElement>(".cm-line")!;
    expect(categoryAt(sample, sample)).toBeNull();
    sample.dispatchEvent(new MouseEvent("mouseleave"));
    flushSync();
    expect(env.q(".pointed")!.textContent).toContain("Point at the code");
    line.click();
    await settle();
    expect(env.q(".picker")).toBeNull();
  });

  it("maps every category's class back to the category", () => {
    for (const c of SYNTAX_CATEGORIES)
      for (const tag of c.tags)
        expect([c.id, categoryOfClass(syntaxStyle.style([tag])!)]).toEqual([c.id, c.id]);
    expect(categoryOfClass("not-a-class")).toBeNull();
  });
});

describe("export and import in the tab", () => {
  const text = (t: string) => ({
    text: t,
    encoding: "UTF-8",
    hadBom: false,
    hadErrors: false,
    eol: "lf",
    mixedEol: false,
    isBinary: false,
    size: t.length,
  });

  it("exports the palette to the file picked, and imports it back as a new palette", async () => {
    const env = await setup({
      night: { version: 1, id: "night", name: "Night", light: { keyword: "#123456" } },
    });
    env.button("Export…").click();
    await settle();
    expect(env.fs.saved.map(([p]) => p)).toEqual(["/out/night.semola-palette.json"]);
    expect(JSON.parse(env.fs.saved[0]![1])).toMatchObject({
      name: "Night",
      light: { keyword: "#123456" },
    });
    env.fs.content = text(env.fs.saved[0]![1]);
    env.button("Import…").click();
    await settle();
    expect(env.disk.get("night-2")).toMatchObject({ name: "Night", light: { keyword: "#123456" } });
    expect(env.target.textContent).toContain("“Night” imported: 1 colors, 0 ignored");
    expect(env.events).toEqual([
      ["palette.export", { id: "night", outcome: "saved" }],
      ["palette.import", { outcome: "imported", source: "palette-file", colors: 1, ignored: 0 }],
    ]);
  });

  it("imports a VS Code theme with comments; refuses other files and large ones", async () => {
    const env = await setup();
    env.fs.content = text(`{ // a theme
      "type": "light", "tokenColors": [{ "scope": "keyword.control.python", "settings": { "foreground": "#aa0000" } },] }`);
    env.button("Import…").click();
    await settle();
    expect(env.disk.get("imported-1")).toMatchObject({
      languages: { python: { light: { controlKeyword: "#aa0000" } } },
    });
    env.fs.content = text('{"hello": 1}');
    env.button("Import…").click();
    await settle();
    expect(env.target.textContent).toContain("Not a syntax palette or a VS Code color theme");
    env.fs.content = { tooLarge: true, size: 5_000_000 };
    env.button("Import…").click();
    await settle();
    expect(env.target.textContent).toContain("larger than 1 MB");
    env.fs.open = null;
    env.button("Import…").click();
    await settle();
    expect(
      env.events
        .filter(([n]) => n === "palette.import")
        .map(([, f]) => (f as { outcome: string }).outcome),
    ).toEqual(["imported", "failed", "failed"]);
    expect(JSON.stringify(env.events)).not.toContain("#aa0000");
  });
});

describe("color picker", () => {
  function picker(value = "#336699") {
    const onpick = vi.fn();
    const oncancel = vi.fn();
    const oninput = vi.fn();
    const target = document.createElement("div");
    document.body.appendChild(target);
    app = mount(ColorPicker, {
      target,
      props: {
        value,
        swatches: ["#ff0000", "#ff0000", "#00ff00"],
        label: "Pick",
        onpick,
        oncancel,
        oninput,
      },
    });
    flushSync();
    return { onpick, oncancel, oninput, target };
  }
  const key = (el: Element, k: string, shift = false) =>
    el.dispatchEvent(new KeyboardEvent("keydown", { key: k, shiftKey: shift, bubbles: true }));

  it("moves with the keyboard, Enter picks", () => {
    const p = picker("#808080");
    const square = p.target.querySelector(".square")!;
    expect(document.activeElement).toBe(square);
    expect(square.getAttribute("role")).toBe("slider");
    key(square, "ArrowRight", true);
    flushSync();
    const hue = p.target.querySelector(".hue")!;
    key(hue, "ArrowRight", true);
    flushSync();
    expect(hue.getAttribute("aria-valuenow")).toBe("10");
    key(square, "Enter");
    expect(p.onpick).toHaveBeenCalledWith(hsvToHex({ h: 10, s: 0.1, v: hexToHsv("#808080")!.v }));
    expect(p.oninput).toHaveBeenCalled();
  });

  it("Esc gives the first color back; swatches pick at once; duplicates shown once", () => {
    const p = picker();
    expect(p.target.querySelectorAll(".swatch")).toHaveLength(2);
    key(p.target.querySelector(".square")!, "ArrowUp");
    key(p.target.querySelector(".picker")!, "Escape");
    expect(p.oninput).toHaveBeenLastCalledWith("#336699");
    expect(p.oncancel).toHaveBeenCalled();
    p.target.querySelector<HTMLButtonElement>(".swatch")!.click();
    expect(p.onpick).toHaveBeenCalledWith("#ff0000");
  });

  it("the hex field accepts #rgb and #rrggbb only", () => {
    expect(normalizeHex("ABC")).toBe("#aabbcc");
    expect(normalizeHex("#12345G")).toBeNull();
    expect(hsvToHex(hexToHsv("#336699")!)).toBe("#336699");
    const p = picker();
    const hex = p.target.querySelector<HTMLInputElement>(".hex")!;
    hex.value = "nope";
    hex.dispatchEvent(new Event("input", { bubbles: true }));
    flushSync();
    expect(hex.getAttribute("aria-invalid")).toBe("true");
    key(hex, "Enter");
    expect(p.onpick).not.toHaveBeenCalled();
  });
});

describe("the command", () => {
  it("opens the tab", () => {
    const open = vi.fn();
    const handlers = preferenceCommands(
      { info: () => null } as unknown as WorkbenchContext,
      () => undefined,
      { openSettingsFile: async () => undefined } as never,
      () => undefined,
      open,
    );
    handlers["workbench.action.openSyntaxColors"]!.run("palette");
    expect(open).toHaveBeenCalled();
  });
});
