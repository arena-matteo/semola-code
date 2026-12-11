import { describe, expect, it } from "vitest";
import { ContributionError, mergeContributions, type Contribution } from "./index";

const spec = {
  type: "boolean",
  default: true,
  scope: "window",
  title: "t",
  description: "d",
} as const;
const a: Contribution = {
  id: "a",
  commands: { "a.run": { title: "command.a.run", category: "command.category.view" } },
  keys: [{ key: "ctrl+1", command: "a.run" }],
  settings: { "a.on": spec },
  messages: { en: { "a.text": "A" }, it: { "a.text": "A it" } },
};
const b: Contribution = {
  id: "b",
  commands: { "b.run": { title: "command.b.run", category: "command.category.file" } },
  keys: [{ key: "ctrl+2", mac: "cmd+2", command: "b.run" }],
  messages: { en: { "b.text": "B" }, it: { "b.text": "B it" } },
};

describe("mergeContributions", () => {
  it("joins the parts in the given order", () => {
    const m = mergeContributions([a, b]);
    expect(Object.keys(m.commands)).toEqual(["a.run", "b.run"]);
    expect(m.keys.map((k) => k.command)).toEqual(["a.run", "b.run"]);
    expect(m.settings).toEqual({ "a.on": spec });
    expect(m.messages).toEqual({
      en: { "a.text": "A", "b.text": "B" },
      it: { "a.text": "A it", "b.text": "B it" },
    });
    expect(Object.keys(mergeContributions([b, a]).commands)).toEqual(["b.run", "a.run"]);
  });

  it("refuses a module listed twice", () => {
    expect(() => mergeContributions([a, a])).toThrow(ContributionError);
  });

  it("refuses a command, setting or text declared by two modules", () => {
    expect(() => mergeContributions([a, { id: "c", commands: a.commands }])).toThrow(
      /command a\.run declared by both a and c/,
    );
    expect(() => mergeContributions([a, { id: "c", settings: { "a.on": spec } }])).toThrow(
      /setting a\.on/,
    );
    expect(() =>
      mergeContributions([
        a,
        { id: "c", messages: { en: { "a.text": "x" }, it: { "a.text": "y" } } },
      ]),
    ).toThrow(/message a\.text/);
  });

  it("refuses a key bound to a command nobody declares", () => {
    expect(() => mergeContributions([{ id: "c", keys: [{ key: "f9", command: "nope" }] }])).toThrow(
      /unknown command nope/,
    );
  });

  it("refuses locales with different keys", () => {
    expect(() =>
      mergeContributions([{ id: "c", messages: { en: { x: "x" }, it: { y: "y" } } }]),
    ).toThrow(/locale it/);
  });
});
