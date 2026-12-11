// Layer check of ADR-0002 (docs/ARCHITECTURE.md, task arch-module-boundaries).
// Reads Rust `crate::` uses and uses of the workspace's other crates outside #[cfg(test)] blocks and front-end imports outside *.test.ts,
// maps each file to its module and layer (docs/architecture/layers.json), and fails on a
// dependency the layers do not allow unless the baseline lists it, and on a baseline entry
// that no longer occurs (the baseline only shrinks). Node standard library only.
//
// Usage: node scripts/arch/check-layers.mjs [--root DIR] [--layers FILE] [--baseline FILE]
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, dirname, resolve, sep } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const posix = (p) => p.split(sep).join("/");

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

/** Rust source without its #[cfg(test)] items (the attribute and the braced block after it). */
export function stripCfgTest(src) {
  let out = "";
  let i = 0;
  for (;;) {
    const at = src.indexOf("#[cfg(test)]", i);
    if (at < 0) return out + src.slice(i);
    out += src.slice(i, at);
    const semi = src.indexOf(";", at);
    let j = src.indexOf("{", at);
    if (j < 0 || (semi >= 0 && semi < j)) {
      // `#[cfg(test)] mod tests;` or a single statement.
      i = semi < 0 ? src.length : semi + 1;
      continue;
    }
    let depth = 0;
    for (; j < src.length; j++) {
      if (src[j] === "{") depth++;
      else if (src[j] === "}" && --depth === 0) break;
    }
    i = j + 1;
  }
}

/** The crate-level names a Rust source uses through `crate::`, grouped uses included. */
export function rustUses(src) {
  const names = new Set();
  for (const m of src.matchAll(/crate::(\{[^}]*\}|[A-Za-z_][A-Za-z0-9_]*)/g)) {
    const items = m[1].startsWith("{")
      ? m[1]
          .slice(1, -1)
          .split(",")
          .map((s) => s.trim().split("::")[0].trim())
      : [m[1]];
    for (const item of items) if (item) names.add(item);
  }
  return [...names];
}

/** The module specifiers a TS or Svelte source imports or re-exports. */
export function feImports(src) {
  const specs = new Set();
  for (const m of src.matchAll(/(?:\bfrom|\bimport)\s*\(?\s*["']([^"']+)["']/g)) specs.add(m[1]);
  return [...specs];
}

/** Every dependency edge between modules, as "rust a -> b" or "fe a -> b". */
export function collectEdges(root, layers) {
  const edges = new Set();

  const r = layers.rust;
  const crates = Object.keys(r.crates ?? {});
  // Uses of the workspace's other crates by name (`semola_core::x`, `use semola_core::{a, b}`).
  const crateUses = (src, self) =>
    crates.filter((c) => c !== self && new RegExp(`\\b${c}::`).test(src));

  const rroot = join(root, r.root);
  for (const file of walk(rroot).filter((f) => f.endsWith(".rs"))) {
    const from = posix(relative(rroot, file)).replace(/\.rs$/, "").split("/")[0];
    if (r.ignore?.includes(from)) continue;
    if (!(from in r.modules)) throw new Error(`rust module ${from} has no layer in layers.json`);
    const src = stripCfgTest(readFileSync(file, "utf8"));
    for (const name of rustUses(src)) {
      // A name that is not a module is an item of the crate root (lib.rs).
      const to = name in r.modules ? name : r.root_module;
      if (to !== from) edges.add(`rust ${from} -> ${to}`);
    }
    for (const c of crateUses(src, null)) edges.add(`rust ${from} -> ${c}`);
  }

  // Each workspace crate is one module: its own `crate::` uses stay inside it.
  for (const c of crates) {
    for (const file of walk(join(root, r.crates[c].root)).filter((f) => f.endsWith(".rs"))) {
      for (const other of crateUses(stripCfgTest(readFileSync(file, "utf8")), c))
        edges.add(`rust ${c} -> ${other}`);
    }
  }

  const fe = layers.fe;
  const froot = join(root, fe.root);
  const keys = Object.keys(fe.modules).sort((a, b) => b.length - a.length);
  // A folder module holds everything below it; a file module ("lib/log.ts") is also reached
  // without its extension ("../log") and through siblings such as "log.svelte.ts".
  const moduleOf = (rel) =>
    keys.find((k) => {
      const stem = k.replace(/\.(ts|svelte)$/, "");
      return (
        rel === k ||
        rel.startsWith(`${k}/`) ||
        (stem !== k && (rel === stem || rel.startsWith(`${stem}.`)))
      );
    });
  const backend = new RegExp(fe.backend_packages.pattern);
  for (const file of walk(froot).filter(
    (f) => /\.(ts|svelte)$/.test(f) && !/\.test\.ts$/.test(f),
  )) {
    const rel = posix(relative(froot, file));
    if (fe.ignore?.includes(rel)) continue;
    const from = moduleOf(rel);
    if (!from) throw new Error(`front-end file ${rel} has no module in layers.json`);
    for (const spec of feImports(readFileSync(file, "utf8"))) {
      if (spec.startsWith(".")) {
        const target = posix(relative(froot, resolve(dirname(file), spec)));
        const to = moduleOf(target);
        if (to && to !== from) edges.add(`fe ${from} -> ${to}`);
      } else if (backend.test(spec) && !fe.backend_packages.only_in.includes(from)) {
        edges.add(`fe ${from} -> ${spec}`);
      }
    }
  }
  return [...edges].sort();
}

/** The edges that break the layers. */
export function violations(edges, layers) {
  return edges.filter((edge) => {
    const [side, from, , to] = edge.split(" ");
    const c = side === "rust" ? layers.rust : layers.fe;
    const layerOf = (m) => c.modules[m] ?? c.crates?.[m]?.layer;
    const target = layerOf(to);
    if (target === undefined) return true; // a back-end package outside lib/ipc
    return !c.allowed[layerOf(from)].includes(target);
  });
}

/** Compares the violations with the baseline: new ones and stale entries both fail. */
export function compare(found, baseline) {
  const listed = baseline.violations.map((v) => v.edge);
  return {
    fresh: found.filter((e) => !listed.includes(e)),
    stale: listed.filter((e) => !found.includes(e)),
    known: found.filter((e) => listed.includes(e)),
  };
}

export function main(argv) {
  const opt = (name, fallback) => {
    const i = argv.indexOf(name);
    return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback;
  };
  const root = resolve(opt("--root", process.cwd()));
  const layers = JSON.parse(
    readFileSync(opt("--layers", join(root, "docs/architecture/layers.json")), "utf8"),
  );
  const baseline = JSON.parse(
    readFileSync(opt("--baseline", join(root, "docs/architecture/baseline.json")), "utf8"),
  );
  const edges = collectEdges(root, layers);
  const { fresh, stale, known } = compare(violations(edges, layers), baseline);
  for (const e of fresh)
    console.error(`check:layers: NEW violation ${e} (ADR-0002, docs/ARCHITECTURE.md)`);
  for (const e of stale)
    console.error(
      `check:layers: baseline entry no longer occurs, remove it from baseline.json: ${e}`,
    );
  console.log(
    `check:layers: ${edges.length} module dependencies, ${known.length} known violations in the baseline, ` +
      `${fresh.length} new, ${stale.length} stale`,
  );
  return fresh.length || stale.length ? 1 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (e) {
    console.error(`check:layers: ${e.message}`);
    process.exitCode = 2;
  }
}
