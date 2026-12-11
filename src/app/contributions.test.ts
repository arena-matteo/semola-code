// A4 (THINK decision 4): the merged contributions equal the catalogs as they were before the
// split, kept in contributions/reference/: same ids, keys, settings and texts, in the same order.
import { describe, expect, it } from "vitest";
import { COMMAND_IDS, COMMANDS } from "../lib/commands/catalog";
import { KEYMAP } from "../lib/commands/keymap";
import { SCHEMA } from "../lib/settings/schema";
import { CATALOGS } from "../lib/i18n/locales";
import { mergeContributions } from "../lib/contributions";
import { CONTRIBUTIONS, MERGED } from "./contributions";
import commands from "./contributions/reference/commands.json";
import keymap from "./contributions/reference/keymap.json";
import schema from "./contributions/reference/settings.json";
import en from "./contributions/reference/en.json";
import itCatalog from "./contributions/reference/it.json";

const ordered = (o: object) => JSON.stringify(o);

describe("merged contributions", () => {
  it("equal the reference catalogs, order included", () => {
    expect(ordered(MERGED.commands)).toBe(ordered(commands));
    expect(ordered(MERGED.keys)).toBe(ordered(keymap));
    expect(ordered(MERGED.settings)).toBe(ordered(schema.settings));
    // Texts are looked up by key, so their order is free (THINK decision 4).
    expect(MERGED.messages.en).toEqual(en);
    expect(MERGED.messages.it).toEqual(itCatalog);
  });

  // xdg-portal-dialogs THINK 10: the Settings search matches substrings, so a setting's prefix
  // (before the first dot) inside another key would make one search find both ("dialogs" and
  // "log" did).
  it("have prefixes that no other setting key contains", () => {
    const keys = Object.keys(MERGED.settings);
    const prefixes = [...new Set(keys.map((k) => k.split(".")[0]!))];
    const clashes = prefixes.flatMap((prefix) =>
      keys
        .filter((k) => !k.startsWith(`${prefix}.`) && k.includes(prefix))
        .map((k) => `${prefix} in ${k}`),
    );
    expect(clashes).toEqual([]);
  });

  it("are what the platform serves", () => {
    expect(COMMAND_IDS).toEqual(Object.keys(commands));
    expect(ordered(COMMANDS)).toBe(ordered(commands));
    expect(ordered(KEYMAP)).toBe(ordered(keymap));
    expect(ordered(SCHEMA.settings)).toBe(ordered(schema.settings));
    expect(CATALOGS.en).toEqual(en);
    expect(CATALOGS.it).toEqual(itCatalog);
  });

  it("come from the shell and the features, each text from one module", () => {
    expect(CONTRIBUTIONS.map((c) => c.id)).toEqual(["workbench", "editor", "workspace"]);
    const owners = new Map<string, string>();
    for (const c of CONTRIBUTIONS)
      for (const key of Object.keys(c.messages?.en ?? {})) {
        expect(owners.get(key), key).toBeUndefined();
        owners.set(key, c.id);
      }
    expect(owners.size).toBe(Object.keys(en).length);
    for (const c of CONTRIBUTIONS.filter((c) => c.id !== "workbench")) {
      expect(c.commands ?? {}).toEqual({});
      expect(c.keys ?? []).toEqual([]);
      expect(c.settings ?? {}).toEqual({});
    }
  });

  it("merge again to the same result", () => {
    expect(mergeContributions(CONTRIBUTIONS)).toEqual(MERGED);
  });
});
