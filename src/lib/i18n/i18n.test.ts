import { afterEach, describe, expect, it } from "vitest";
import en from "../../app/contributions/reference/en.json";
import itCatalog from "../../app/contributions/reference/it.json";
import {
  CATALOGS,
  LOCALES,
  createLocaleController,
  getLocale,
  parseLocaleSetting,
  resolveLocale,
  systemLocale,
  t,
} from "./index";
import { setCurrentLocale } from "./state.svelte";

const placeholders = (message: string) =>
  [...message.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

afterEach(() => setCurrentLocale("en"));

describe("catalogs", () => {
  it("have the same keys in every locale", () => {
    const keys = Object.keys(en).sort();
    for (const locale of LOCALES)
      expect(Object.keys(CATALOGS[locale]).sort(), locale).toEqual(keys);
  });

  it("have the same placeholders for each key in every locale", () => {
    for (const [key, message] of Object.entries(en)) {
      for (const locale of LOCALES) {
        expect(placeholders(CATALOGS[locale][key]!), `${locale} ${key}`).toEqual(
          placeholders(message),
        );
      }
    }
  });

  it("have no empty message", () => {
    for (const locale of LOCALES) {
      for (const [key, message] of Object.entries(CATALOGS[locale])) {
        expect(message.trim(), `${locale} ${key}`).not.toBe("");
      }
    }
  });

  it("are the installed contributions' texts", () => {
    expect(CATALOGS.en).toEqual(en);
    expect(CATALOGS.it).toEqual(itCatalog);
  });
});

describe("t()", () => {
  it("returns catalog strings in the current locale", () => {
    expect(t("app.title")).toBe("Semola Code");
    expect(t("panel.terminal")).toBe("Terminal");
    setCurrentLocale("it");
    expect(t("panel.terminal")).toBe("Terminale");
    expect(getLocale()).toBe("it");
  });

  it("fills placeholders and leaves unknown ones as they are", () => {
    expect(t("status.dataDir", { path: "/opt/data" })).toBe("Data directory: /opt/data");
    expect(t("toggle.sidebar", { keys: "Ctrl+B" })).toBe("Toggle side bar (Ctrl+B)");
    expect(t("status.dataDir", {})).toBe("Data directory: {path}");
    expect(t("status.dataDir", { path: "$& {x}" })).toBe("Data directory: $& {x}");
    setCurrentLocale("it");
    expect(t("file.error.open", { name: "a.txt", reason: "x" })).toBe(
      "Impossibile aprire a.txt: x",
    );
    expect(t("status.cursor", { line: 3, col: 14 })).toBe("Riga 3, colonna 14");
  });

  it("falls back to English, then to the key", () => {
    const it = CATALOGS.it as Record<string, string>;
    const saved = it["editor.label"]!;
    delete it["editor.label"];
    try {
      setCurrentLocale("it");
      expect(t("editor.label")).toBe("Editor");
    } finally {
      it["editor.label"] = saved;
    }
    expect(t("missing.key")).toBe("missing.key");
    expect(t("missing.key", { a: 1 })).toBe("missing.key");
  });
});

describe("ui.locale", () => {
  it("parses the setting, anything unknown meaning system", () => {
    expect(parseLocaleSetting("it")).toBe("it");
    expect(parseLocaleSetting("en")).toBe("en");
    for (const v of ["system", undefined, null, 3, "fr", "IT", ""])
      expect(parseLocaleSetting(v)).toBe("system");
  });

  it("resolves system from the first OS language with a catalog, else English", () => {
    expect(systemLocale(["it-IT", "en-US"])).toBe("it");
    expect(systemLocale(["fr-FR", "it_CH", "en"])).toBe("it");
    expect(systemLocale(["de-DE", "fr"])).toBe("en");
    expect(systemLocale(["EN-gb"])).toBe("en");
    expect(systemLocale([])).toBe("en");
    expect(resolveLocale("system", ["it"])).toBe("it");
    expect(resolveLocale("en", ["it"])).toBe("en");
    expect(resolveLocale("it", ["en-US"])).toBe("it");
  });
});

describe("createLocaleController", () => {
  function setup(languages: string[]) {
    const root = document.createElement("html");
    const target = new EventTarget() as unknown as Window;
    const logs: [string, unknown][] = [];
    let langs = languages;
    const controller = createLocaleController({
      root,
      target,
      languages: () => langs,
      log: (name, fields) => logs.push([name, fields]),
    });
    return {
      root,
      logs,
      controller,
      changeOs(next: string[]) {
        langs = next;
        target.dispatchEvent(new Event("languagechange"));
      },
    };
  }

  it("starts from the system, sets lang and the reactive locale, and logs once", () => {
    const { root, logs, controller } = setup(["it-IT"]);
    expect(controller.current()).toEqual({ locale: "it", source: "system" });
    expect(root.lang).toBe("it");
    expect(getLocale()).toBe("it");
    expect(t("panel.label")).toBe("Pannello");
    expect(logs).toEqual([["ui.locale", { locale: "it", source: "system" }]]);
  });

  it("applies the setting and ignores OS changes until it goes back to system", () => {
    const { root, logs, controller, changeOs } = setup(["en-US"]);
    controller.setSetting("it");
    expect(controller.current()).toEqual({ locale: "it", source: "setting" });
    expect(root.lang).toBe("it");
    changeOs(["en-GB"]);
    expect(getLocale()).toBe("it");
    controller.setSetting("bogus");
    expect(controller.current()).toEqual({ locale: "en", source: "system" });
    changeOs(["it"]);
    expect(getLocale()).toBe("it");
    controller.setSetting("system");
    expect(logs.map(([, f]) => f)).toEqual([
      { locale: "en", source: "system" },
      { locale: "it", source: "setting" },
      { locale: "en", source: "system" },
      { locale: "it", source: "system" },
    ]);
  });

  it("stops following the OS after dispose", () => {
    const { controller, changeOs } = setup(["en"]);
    controller.dispose();
    changeOs(["it"]);
    expect(getLocale()).toBe("en");
  });
});
