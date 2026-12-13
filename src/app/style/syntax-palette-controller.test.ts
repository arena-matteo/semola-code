// Which syntax colors apply (m1-syntax-palettes, THINK decisions 3 and 4).
import { afterEach, describe, expect, it, vi } from "vitest";
import { get } from "svelte/store";
import { createSchemeController } from "./scheme";
import { createPaletteController, type PaletteIo } from "./syntax-palette-controller";
import type { SyntaxPalette } from "../../lib/editor/palettes";

const pal = (over: Partial<SyntaxPalette>): SyntaxPalette => ({
  version: 1,
  id: "p",
  name: "P",
  light: {},
  dark: {},
  languages: {},
  ...over,
});

function fakeIo(files: Record<string, unknown> = {}) {
  const disk = new Map<string, unknown>(Object.entries(files));
  const io: PaletteIo = {
    list: vi.fn(async () => ({
      palettes: [...disk].map(([id, json]) => ({
        file: `${id}.json`,
        json: json as Record<string, unknown>,
      })),
      errors: [{ file: "broken.json", error: "invalid JSON at line 1" }],
      skipped: 0,
    })),
    write: vi.fn(async (id, json) => void disk.set(id, structuredClone(json))),
    remove: vi.fn(async (id) => void disk.delete(id)),
  };
  return { io, disk };
}

function setup(files: Record<string, unknown> = {}) {
  const root = document.createElement("div");
  const theme = createSchemeController({ root, media: null, log: () => undefined });
  const { io, disk } = fakeIo(files);
  const events: [string, unknown][] = [];
  const controller = createPaletteController({
    theme,
    io,
    log: (name, fields) => void events.push([name, fields]),
  });
  const css = () => document.getElementById("wb-syntax-palette")?.textContent ?? "";
  return { theme, io, disk, events, controller, css };
}

afterEach(() => document.getElementById("wb-syntax-palette")?.remove());

describe("syntax palette controller", () => {
  it("reads the palettes, skipping bad or misnamed files, and logs no content", async () => {
    const env = setup({
      night: { version: 1, id: "night", name: "Night", light: { keyword: "#aa0000" } },
      wrong: { version: 1, id: "other", name: "Other" },
      old: { version: 9, name: "Old" },
    });
    await env.controller.load();
    expect(get(env.controller.palettes).map((p) => p.id)).toEqual(["night"]);
    expect(env.events).toEqual([
      ["palette.file", { file: "broken.json", outcome: "unreadable" }],
      ["palette.file", { file: "wrong.json", outcome: "invalid", issues: 1 }],
      ["palette.file", { file: "old.json", outcome: "invalid", issues: 1 }],
      ["syntax.palette", { palette: "", missing: false, adjustments: "", scheme: "light" }],
    ]);
    expect(env.css()).toBe("");
    expect(JSON.stringify(env.events)).not.toContain("#aa0000");
  });

  it("applies the active palette at once and follows light and dark", async () => {
    const env = setup({
      night: {
        version: 1,
        id: "night",
        name: "Night",
        light: { keyword: "#aa0000" },
        dark: { keyword: "#ff5555" },
      },
    });
    await env.controller.load();
    env.controller.setSetting("night");
    expect(env.css()).toBe(":root { --wb-syntax-c-keyword: #aa0000; }");
    env.theme.setSetting("dark");
    expect(env.css()).toBe(":root { --wb-syntax-c-keyword: #ff5555; }");
    expect(env.events.at(-1)).toEqual([
      "syntax.palette",
      { palette: "night", missing: false, adjustments: "", scheme: "dark" },
    ]);
    env.controller.setSetting("gone");
    expect(env.css()).toBe("");
    expect(env.events.at(-1)![1]).toMatchObject({ palette: "", missing: true });
    env.controller.setSetting(42);
    expect(env.controller.active()).toBe("");
  });

  it("orders theme < the active family's adjustments < the active palette", async () => {
    const env = setup();
    await env.controller.load();
    await env.controller.save(
      pal({
        id: "adj",
        name: "Adj",
        theme: "gruvbox-style",
        light: { keyword: "#111111", string: "#222222" },
      }),
    );
    // Adjustments of another family: not applied.
    expect(env.css()).toBe("");
    env.theme.setFamily("gruvbox-style");
    expect(env.css()).toBe(
      ":root { --wb-syntax-c-keyword: #111111; --wb-syntax-c-string: #222222; }",
    );
    await env.controller.save(pal({ id: "mine", name: "Mine", light: { keyword: "#333333" } }));
    env.controller.setSetting("mine");
    expect(env.css()).toBe(
      ":root { --wb-syntax-c-keyword: #333333; --wb-syntax-c-string: #222222; }",
    );
    // The preview of another family drops its adjustments.
    env.theme.preview("modern");
    expect(env.css()).toBe(":root { --wb-syntax-c-keyword: #333333; }");
    env.theme.preview(null);
    expect(env.controller.adjustmentsOf("gruvbox-style")!.id).toBe("adj");
  });

  it("one adjustments palette per family, on disk too; delete removes the file", async () => {
    const env = setup();
    await env.controller.load();
    await env.controller.save(pal({ id: "a", name: "A", theme: "modern" }));
    await env.controller.save(pal({ id: "b", name: "B", theme: "modern" }));
    expect(env.controller.adjustmentsOf("modern")!.id).toBe("b");
    expect((env.disk.get("a") as Record<string, unknown>).theme).toBeUndefined();
    await env.controller.remove("b");
    expect([...env.disk.keys()]).toEqual(["a"]);
    expect(get(env.controller.palettes).map((p) => p.id)).toEqual(["a"]);
  });

  it("a failed read keeps what it had; dispose removes the stylesheet", async () => {
    const env = setup({ n: { version: 1, id: "n", name: "N", light: { keyword: "#010101" } } });
    await env.controller.load();
    env.controller.setSetting("n");
    env.io.list = () => Promise.reject(new Error("io"));
    await env.controller.load();
    expect(get(env.controller.palettes)).toHaveLength(1);
    expect(env.events.at(-1)).toEqual(["palettes.load", { outcome: "failed" }]);
    env.controller.dispose();
    expect(document.getElementById("wb-syntax-palette")).toBeNull();
  });
});
