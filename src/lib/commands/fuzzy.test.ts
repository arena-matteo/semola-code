import { describe, expect, it } from "vitest";
import { fuzzyMatch, rank, type Rankable } from "./fuzzy";

describe("fuzzyMatch", () => {
  it.each<[string, string, number[] | null]>([
    ["", "Toggle Panel", []],
    ["tp", "View: Toggle Panel", [6, 13]],
    ["toggle pan", "View: Toggle Panel", [6, 7, 8, 9, 10, 11, 13, 14, 15]],
    ["PANEL", "View: Toggle Panel", [13, 14, 15, 16, 17]],
    ["sv", "Save", [0, 2]],
    ["vs", "Save", null],
    ["save", "File: Save As…", [6, 7, 8, 9]],
    ["xyz", "View: Toggle Panel", null],
    ["toolong query here", "Save", null],
    ["os", "openSettings", [0, 4]],
  ])("%j in %j → %j", (query, text, positions) =>
    expect(fuzzyMatch(query, text)?.positions ?? null).toEqual(positions),
  );

  it("prefers word starts, then consecutive letters, then early matches", () => {
    const score = (q: string, t: string) => fuzzyMatch(q, t)!.score;
    expect(score("tp", "Toggle Panel")).toBeGreaterThan(score("tp", "Output"));
    expect(score("pan", "Toggle Panel")).toBeGreaterThan(score("pan", "Open Settings And"));
    expect(score("set", "Settings")).toBeGreaterThan(score("set", "Reset"));
    expect(score("save", "Save")).toBeGreaterThan(score("save", "Save As…") - 0.001);
  });
});

describe("rank", () => {
  const items: Rankable[] = [
    { id: "panel", labels: ["Visualizza: Mostra/nascondi pannello", "View: Toggle Panel"] },
    {
      id: "sidebar",
      labels: ["Visualizza: Mostra/nascondi barra laterale", "View: Toggle Side Bar"],
    },
    { id: "save", labels: ["File: Salva", "File: Save"] },
    { id: "saveAs", labels: ["File: Salva con nome…", "File: Save As…"] },
    { id: "settings", labels: ["Preferenze: Apri impostazioni", "Preferences: Open Settings"] },
  ];
  const ids = (query: string, recent: string[] = []) => rank(items, query, recent).map((r) => r.id);

  it("orders by score, with the shown or the English label", () => {
    expect(ids("pannello")).toEqual(["panel"]);
    expect(ids("toggle panel")).toEqual(["panel"]);
    expect(ids("salva")[0]).toBe("save");
    expect(ids("open set")).toEqual(["settings"]);
    expect(ids("qqq")).toEqual([]);
    const panel = rank(items, "toggle panel")[0]!;
    expect(panel.label).toBe(1);
    expect(rank(items, "pannello")[0]!.label).toBe(0);
  });

  it("with an empty query lists recent ones first, then by the shown label", () => {
    expect(ids("")).toEqual(["save", "saveAs", "settings", "sidebar", "panel"]);
    expect(ids("", ["settings", "panel"])).toEqual([
      "settings",
      "panel",
      "save",
      "saveAs",
      "sidebar",
    ]);
  });

  it("breaks score ties with recent use", () => {
    const twins: Rankable[] = [
      { id: "a", labels: ["Alpha one"] },
      { id: "b", labels: ["Alpha two"] },
    ];
    expect(rank(twins, "alpha").map((r) => r.id)).toEqual(["a", "b"]);
    expect(rank(twins, "alpha", ["b"]).map((r) => r.id)).toEqual(["b", "a"]);
  });
});
