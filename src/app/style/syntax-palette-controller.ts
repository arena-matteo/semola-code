// Which syntax colors apply (m1-syntax-palettes, THINK decisions 3 and 4): the color theme's
// tokens, then the palette saved as the adjustments of the active theme family, then the active
// palette of the setting `editor.syntaxPalette`; light or dark follows the theme's variant. The
// palettes are read from and written to `<data>/syntax-palettes` through Rust and applied as one
// stylesheet, at once, open editors included. Logged with ids only.
import { writable, type Readable } from "svelte/store";
import { deleteSyntaxPalette, listSyntaxPalettes, writeSyntaxPalette } from "../../lib/ipc/app";
import type { SyntaxPalettes } from "../../lib/ipc/types";
import { logEvent, type EventFields } from "../../lib/log";
import {
  paletteCss,
  parsePalette,
  serializePalette,
  type SyntaxPalette,
} from "../../lib/editor/palettes";
import type { ThemeState } from "./scheme";

export const SYNTAX_PALETTE_SETTING = "editor.syntaxPalette";
const STYLE_ID = "wb-syntax-palette";

export interface PaletteIo {
  list(): Promise<SyntaxPalettes>;
  write(id: string, json: Record<string, unknown>): Promise<void>;
  remove(id: string): Promise<void>;
}

export const tauriPaletteIo: PaletteIo = {
  list: listSyntaxPalettes,
  write: writeSyntaxPalette,
  remove: deleteSyntaxPalette,
};

export interface ThemeSource {
  current(): ThemeState;
  onChange(listener: (state: ThemeState) => void): () => void;
}

export interface PaletteController {
  /** The palettes read, sorted by name. */
  palettes: Readable<readonly SyntaxPalette[]>;
  /** Reads the palette files again. */
  load(): Promise<void>;
  /** Follows `editor.syntaxPalette`: a palette id, or "" for the theme's colors. */
  setSetting(value: unknown): void;
  active(): string;
  /** The palette saved as the adjustments of `family`, if any. */
  adjustmentsOf(family: string): SyntaxPalette | null;
  /** Writes a palette (replacing the one with its id) and applies the colors again. */
  save(palette: SyntaxPalette): Promise<void>;
  remove(id: string): Promise<void>;
  dispose(): void;
}

export function createPaletteController(options: {
  theme: ThemeSource;
  io?: PaletteIo;
  log?: (name: string, fields?: EventFields) => unknown;
  doc?: Document;
}): PaletteController {
  const io = options.io ?? tauriPaletteIo;
  const log = options.log ?? logEvent;
  const doc = options.doc ?? document;
  const store = writable<readonly SyntaxPalette[]>([]);
  let all: SyntaxPalette[] = [];
  let activeId = "";
  let logged = "";

  const set = (next: SyntaxPalette[]) => {
    all = [...next].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
    store.set(all);
  };
  const adjustmentsOf = (family: string) => all.find((p) => p.theme === family) ?? null;

  const apply = (state: ThemeState = options.theme.current()) => {
    const adjustments = adjustmentsOf(state.family);
    const active = activeId ? (all.find((p) => p.id === activeId) ?? null) : null;
    const layers = [adjustments, active].filter((p): p is SyntaxPalette => p !== null);
    const css = paletteCss(layers, state.scheme);
    let style = doc.getElementById(STYLE_ID);
    if (!style) {
      style = doc.createElement("style");
      style.id = STYLE_ID;
      doc.head.appendChild(style);
    }
    if (style.textContent !== css) style.textContent = css;
    const fields = {
      palette: active?.id ?? "",
      missing: activeId !== "" && active === null,
      adjustments: adjustments?.id ?? "",
      scheme: state.scheme,
    };
    const key = JSON.stringify(fields);
    if (key !== logged) {
      logged = key;
      log("syntax.palette", fields);
    }
  };
  const stop = options.theme.onChange((state) => apply(state));

  return {
    palettes: store,
    async load() {
      let found: SyntaxPalettes;
      try {
        found = await io.list();
      } catch {
        log("palettes.load", { outcome: "failed" });
        return;
      }
      const read: SyntaxPalette[] = [];
      for (const { file } of found.errors) log("palette.file", { file, outcome: "unreadable" });
      for (const { file, json } of found.palettes) {
        const { palette, issues } = parsePalette(json);
        // A file is the palette whose id is its name; anything else is not used.
        const misnamed = palette !== null && `${palette.id}.json` !== file;
        if (!palette || misnamed) {
          log("palette.file", {
            file,
            outcome: "invalid",
            issues: issues.length + (misnamed ? 1 : 0),
          });
          continue;
        }
        if (issues.length) log("palette.file", { file, outcome: "partial", issues: issues.length });
        read.push(palette);
      }
      set(read);
      apply();
    },
    setSetting(value) {
      activeId = typeof value === "string" ? value : "";
      apply();
    },
    active: () => activeId,
    adjustmentsOf,
    async save(palette) {
      await io.write(palette.id, serializePalette(palette));
      // One adjustments palette per family: the one saved last takes the family, the other
      // becomes a plain palette, on disk too.
      const others: SyntaxPalette[] = [];
      for (const p of all) {
        if (p.id === palette.id) continue;
        if (palette.theme && p.theme === palette.theme) {
          const plain: SyntaxPalette = { ...p };
          delete plain.theme;
          await io.write(plain.id, serializePalette(plain));
          others.push(plain);
        } else others.push(p);
      }
      set([...others, palette]);
      apply();
    },
    async remove(id) {
      await io.remove(id);
      set(all.filter((p) => p.id !== id));
      apply();
    },
    dispose() {
      stop();
      doc.getElementById(STYLE_ID)?.remove();
    },
  };
}

let current: PaletteController | null = null;

/** The app's palette controller (set by App.svelte), for the Syntax Colors tab. */
export function activePaletteController(): PaletteController | null {
  return current;
}

export function setActivePaletteController(controller: PaletteController | null): void {
  current = controller;
}
