// A4 (THINK decision 4): the merged contributions equal the catalogs as they were before the
// split, kept in contributions/reference/. Since feature-views (THINK decision 4) commands and
// keys are compared as entries, since their order is not visible; settings keep their order,
// which is the Settings tab's.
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
/** Each command id with its spec, key order ignored. */
const byId = (o: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b)));
/** Each key binding, order ignored. */
const bindings = (k: readonly object[]) => k.map((b) => JSON.stringify(b)).sort();

describe("merged contributions", () => {
  it("equal the reference catalogs, order included", () => {
    expect(byId(MERGED.commands)).toEqual(byId(commands));
    expect(bindings(MERGED.keys)).toEqual(bindings(keymap));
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
    expect([...COMMAND_IDS].sort()).toEqual(Object.keys(commands).sort());
    expect(byId(COMMANDS)).toEqual(byId(commands));
    expect(bindings(KEYMAP)).toEqual(bindings(keymap));
    expect(ordered(SCHEMA.settings)).toBe(ordered(schema.settings));
    expect(CATALOGS.en).toEqual(en);
    expect(CATALOGS.it).toEqual(itCatalog);
  });

  it("come from the shell and the features, each text from one module", () => {
    expect(CONTRIBUTIONS.map((c) => c.id)).toEqual([
      "workbench",
      "editor",
      "workspace",
      "explorer",
      "statusbar",
      "terminal",
      "outline",
      "epoch",
    ]);
    const owners = new Map<string, string>();
    for (const c of CONTRIBUTIONS)
      for (const key of Object.keys(c.messages?.en ?? {})) {
        expect(owners.get(key), key).toBeUndefined();
        owners.set(key, c.id);
      }
    expect(owners.size).toBe(Object.keys(en).length);
    // Every command, key and setting comes from one contribution (the merge refuses duplicates).
    const sum = (part: (c: (typeof CONTRIBUTIONS)[number]) => number) =>
      CONTRIBUTIONS.reduce((n, c) => n + part(c), 0);
    expect(sum((c) => Object.keys(c.commands ?? {}).length)).toBe(Object.keys(commands).length);
    expect(sum((c) => (c.keys ?? []).length)).toBe(keymap.length);
    expect(sum((c) => Object.keys(c.settings ?? {}).length)).toBe(
      Object.keys(schema.settings).length,
    );
  });

  it("merge again to the same result", () => {
    expect(mergeContributions(CONTRIBUTIONS)).toEqual(MERGED);
  });
});
