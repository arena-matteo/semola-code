// Contributions (ADR-0002, docs/ARCHITECTURE.md, A4): each module declares its commands, default
// keys, settings and texts in its own folder; the shell merges them in a fixed order and installs
// the result in the platform's contribution points (catalog, keymap, settings schema, i18n).
import { setCommands, type CommandInfo } from "../commands/catalog";
import { setKeymap, type KeymapEntry } from "../commands/keymap";
import { setSettings, type SettingSpec } from "../settings/schema";
import { LOCALES, setCatalogs, type Locale } from "../i18n/locales";

export interface Contribution {
  /** The module that contributes, e.g. "editor"; unique. */
  id: string;
  commands?: Readonly<Record<string, CommandInfo>>;
  keys?: readonly KeymapEntry[];
  settings?: Readonly<Record<string, SettingSpec>>;
  /** Texts per locale; when present, every locale with the same keys. */
  messages?: Readonly<Record<Locale, Readonly<Record<string, string>>>>;
}

export interface MergedContributions {
  commands: Record<string, CommandInfo>;
  keys: KeymapEntry[];
  settings: Record<string, SettingSpec>;
  messages: Record<Locale, Record<string, string>>;
}

export class ContributionError extends Error {
  override name = "ContributionError";
}

function addUnique<T>(
  target: Record<string, T>,
  source: Readonly<Record<string, T>> | undefined,
  what: string,
  from: string,
  owners: Map<string, string>,
): void {
  for (const [key, value] of Object.entries(source ?? {})) {
    const owner = owners.get(`${what}:${key}`);
    if (owner !== undefined)
      throw new ContributionError(`${what} ${key} declared by both ${owner} and ${from}`);
    owners.set(`${what}:${key}`, from);
    target[key] = value;
  }
}

/**
 * Merges the contributions in the given order. Fails on a duplicate module id, command id,
 * setting key or message key, on a key bound to a command no contribution declares, and on
 * a contribution whose locales do not have the same keys.
 */
export function mergeContributions(list: readonly Contribution[]): MergedContributions {
  const merged: MergedContributions = {
    commands: {},
    keys: [],
    settings: {},
    messages: { en: {}, it: {} },
  };
  const owners = new Map<string, string>();
  const ids = new Set<string>();
  for (const c of list) {
    if (ids.has(c.id)) throw new ContributionError(`contribution ${c.id} listed twice`);
    ids.add(c.id);
    addUnique(merged.commands, c.commands, "command", c.id, owners);
    addUnique(merged.settings, c.settings, "setting", c.id, owners);
    if (c.messages) {
      const keys = Object.keys(c.messages.en).sort().join("\n");
      for (const locale of LOCALES) {
        if (
          Object.keys(c.messages[locale] ?? {})
            .sort()
            .join("\n") !== keys
        )
          throw new ContributionError(`${c.id}: locale ${locale} does not have the keys of en`);
      }
      addUnique(merged.messages.en, c.messages.en, "message", c.id, owners);
      for (const locale of LOCALES)
        if (locale !== "en") Object.assign(merged.messages[locale], c.messages[locale]);
    }
    merged.keys.push(...(c.keys ?? []));
  }
  for (const entry of merged.keys) {
    if (!(entry.command in merged.commands))
      throw new ContributionError(`key ${entry.key} is bound to unknown command ${entry.command}`);
  }
  return merged;
}

/** Merges the contributions and installs them in the platform; returns the merged result. */
export function installContributions(list: readonly Contribution[]): MergedContributions {
  const merged = mergeContributions(list);
  setCommands(merged.commands);
  setKeymap(merged.keys);
  setSettings(merged.settings);
  setCatalogs(merged.messages);
  return merged;
}
