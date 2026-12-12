// File associations (m1-language-picker, THINK decision 4): the setting files.associations maps
// a file's full path, or a `*.ext` pattern, to a registry language id. A file's own entry wins
// over its extension; among patterns the longest extension wins (`*.d.ts` over `*.ts`);
// extensions are compared without case; entries naming an unknown language are skipped.
import { baseName } from "./detect";

export const ASSOCIATIONS_SETTING = "files.associations";

/** The setting's value: key (a full path or `*.ext`) to language id. */
export type Associations = Readonly<Record<string, string>>;

/** The `*.ext` pattern for a file name, or null when it has no extension. */
export function extensionPattern(path: string): string | null {
  const name = baseName(path);
  const dot = name.lastIndexOf(".");
  return dot > 0 && dot < name.length - 1 ? `*${name.slice(dot).toLowerCase()}` : null;
}

/** Only string-to-string entries of a settings value (anything else counts as empty). */
export function toAssociations(value: unknown): Associations {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value).filter(
      (e): e is [string, string] => typeof e[1] === "string" && e[0] !== "",
    ),
  );
}

/** The longest `*.ext` pattern matching `path` with a known language, or null. */
export function matchingPattern(
  path: string,
  associations: Associations,
  known: (id: string) => boolean,
): string | null {
  const name = baseName(path).toLowerCase();
  let best: string | null = null;
  for (const [key, id] of Object.entries(associations)) {
    if (!key.startsWith("*.") || key.length < 3 || !known(id)) continue;
    const ext = key.slice(1).toLowerCase();
    if (
      name.length > ext.length &&
      name.endsWith(ext) &&
      (best === null || key.length > best.length)
    )
      best = key;
  }
  return best;
}

/** The language `associations` give `path` (its own entry, else the longest pattern), or null. */
export function lookupAssociation(
  path: string,
  associations: Associations,
  known: (id: string) => boolean,
): string | null {
  if (path === "") return null;
  const own = associations[path];
  if (own !== undefined && known(own)) return own;
  const pattern = matchingPattern(path, associations, known);
  return pattern === null ? null : associations[pattern]!;
}

/** The current associations, followed from the settings store. */
export interface AssociationsHolder {
  set(value: unknown): void;
  get(): Associations;
  lookup(path: string): string | null;
}

export function createAssociations(known: (id: string) => boolean): AssociationsHolder {
  let current: Associations = {};
  return {
    set(value) {
      current = toAssociations(value);
    },
    get: () => current,
    lookup: (path) => lookupAssociation(path, current, known),
  };
}
