import { describe, expect, it } from "vitest";
import { t } from "./index";

describe("t()", () => {
  it("returns catalog strings", () => {
    expect(t("app.title")).toBe("Semola Code");
    expect(t("panel.terminal")).toBe("Terminal");
  });

  it("fills placeholders and leaves unknown ones as they are", () => {
    expect(t("status.dataDir", { path: "/opt/data" })).toBe("Data directory: /opt/data");
    expect(t("toggle.sidebar", { keys: "Ctrl+B" })).toBe("Toggle side bar (Ctrl+B)");
    expect(t("status.dataDir", {})).toBe("Data directory: {path}");
    expect(t("status.dataDir", { path: "$& {x}" })).toBe("Data directory: $& {x}");
  });

  it("falls back to the key", () => {
    expect(t("missing.key")).toBe("missing.key");
    expect(t("missing.key", { a: 1 })).toBe("missing.key");
  });
});
