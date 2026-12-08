import { afterEach, describe, expect, it } from "vitest";
import { setCurrentLocale } from "../i18n/state.svelte";
import { CATALOGS, LOCALES } from "../i18n/locales";
import { SCHEMA } from "./schema";
import { describeIssue, issuesLabel, showValue } from "./describe";

afterEach(() => setCurrentLocale("en"));

describe("invalid-settings texts", () => {
  it("has a description for every setting in every language", () => {
    for (const locale of LOCALES) {
      for (const [key, spec] of Object.entries(SCHEMA.settings)) {
        expect(
          CATALOGS[locale][spec.description as keyof (typeof CATALOGS)["en"]],
          `${locale} ${key}`,
        ).toBeTruthy();
      }
    }
  });

  it("shows values as JSON, shortened", () => {
    expect(showValue("fr")).toBe('"fr"');
    expect(showValue([1, { a: true }])).toBe('[1,{"a":true}]');
    expect(showValue(undefined)).toBe("undefined");
    const long = showValue("x".repeat(100));
    expect(long).toHaveLength(60);
    expect(long.endsWith("…")).toBe(true);
  });

  it("counts and describes the issues in English and Italian", () => {
    const issue = {
      layer: "user",
      key: "ui.locale",
      value: "fr",
      reason: "enum" as const,
      used: "system",
    };
    const whole = { layer: "workspace", key: "", value: 3, reason: "notObject" as const };
    expect(issuesLabel(1)).toBe("1 invalid setting");
    expect(issuesLabel(2)).toBe("2 invalid settings");
    expect(describeIssue(issue)).toBe(
      'ui.locale = "fr" (user): not an allowed value; using "system"',
    );
    expect(describeIssue(whole)).toBe("workspace settings are not a JSON object: ignored");
    setCurrentLocale("it");
    expect(issuesLabel(1)).toBe("1 impostazione non valida");
    expect(issuesLabel(3)).toBe("3 impostazioni non valide");
    expect(describeIssue(issue)).toBe('ui.locale = "fr" (user): valore non ammesso; uso "system"');
    expect(describeIssue(whole)).toBe(
      "Le impostazioni workspace non sono un oggetto JSON: ignorate",
    );
  });

  it("has a text for every reason", () => {
    for (const reason of ["type", "enum", "minimum", "maximum", "pattern", "scope", "notObject"]) {
      for (const locale of LOCALES) {
        expect(
          CATALOGS[locale][`settings.reason.${reason}` as keyof (typeof CATALOGS)["en"]],
          `${locale} ${reason}`,
        ).toBeTruthy();
      }
    }
  });
});
