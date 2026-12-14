import { describe, expect, it } from "vitest";
import { ANSI, terminalColors } from "./theme";

describe("terminal colors", () => {
  it("take the panel, accent and selection tokens and the scheme's ANSI set", () => {
    const vars: Record<string, string> = {
      "--wb-panel-bg": " #101010",
      "--wb-panel-text": "#eeeeee",
      "--wb-accent": "#ff8800",
      "--wb-selection-bg": "#334455",
    };
    const c = terminalColors("dark", (name) => vars[name] ?? "");
    expect(c.background).toBe("#101010");
    expect(c.foreground).toBe("#eeeeee");
    expect(c.cursor).toBe("#ff8800");
    expect(c.cursorAccent).toBe("#101010");
    expect(c.selectionBackground).toBe("#334455");
    expect(c.red).toBe(ANSI.dark.red);
    expect(terminalColors("light", (name) => vars[name] ?? "").green).toBe(ANSI.light.green);
  });

  it("fall back to readable colors when a token is missing", () => {
    const light = terminalColors("light", () => "");
    const dark = terminalColors("dark", () => "");
    expect(light.background).not.toBe(light.foreground);
    expect(dark.background).not.toBe(dark.foreground);
    expect(light.background).not.toBe(dark.background);
  });

  it("have all sixteen ANSI colors in both sets", () => {
    for (const set of [ANSI.light, ANSI.dark]) {
      expect(Object.keys(set)).toHaveLength(16);
      for (const v of Object.values(set)) expect(v).toMatch(/^#[0-9a-f]{6}$/);
    }
  });
});
