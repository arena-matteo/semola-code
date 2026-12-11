// Tests for check-layers.mjs (node --test), on fixture trees in temporary folders.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import {
  stripCfgTest,
  rustUses,
  feImports,
  collectEdges,
  violations,
  compare,
  main,
} from "./check-layers.mjs";

const layers = {
  rust: {
    root: "be",
    root_module: "lib",
    modules: { lib: "gateway", files: "be4fe", workspace: "be4fe", core: "core", util: "core" },
    ignore: ["main"],
    allowed: { gateway: ["be4fe", "core"], be4fe: ["core"], core: ["core"] },
    crates: {
      kore: { root: "crates/kore/src", layer: "core" },
      dialogs: { root: "crates/dialogs/src", layer: "be4fe" },
    },
  },
  fe: {
    root: "fe",
    modules: {
      app: "shell",
      "lib/editor": "feature",
      "lib/explorer": "feature",
      "lib/ipc": "platform",
      "lib/log.ts": "platform",
    },
    ignore: ["env.d.ts"],
    allowed: {
      shell: ["shell", "feature", "platform"],
      feature: ["platform"],
      platform: ["platform"],
    },
    backend_packages: {
      pattern: "^@tauri-apps/(api/core|api/event|plugin-)",
      only_in: ["lib/ipc"],
    },
  },
};

function tree(files) {
  const root = mkdtempSync(join(tmpdir(), "layers-"));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

const clean = {
  "be/lib.rs": "use crate::files::read;\nuse crate::core::Session;\n",
  "be/main.rs": "fn main() { semola::run() }\n",
  "be/files.rs":
    "use crate::{core, util::x};\n#[cfg(test)]\nmod tests {\n  use crate::workspace::w;\n  fn f() { if true { } }\n}\n",
  "be/workspace.rs": "use crate::core::Scope;\nuse kore::{scope, Session};\n",
  "crates/kore/src/lib.rs": "pub mod scope;\nuse crate::scope::Scope;\n",
  "crates/dialogs/src/lib.rs":
    "use kore::Session;\n#[cfg(test)]\nmod tests { use files_crate::x; }\n",
  "be/core.rs": "use crate::util;\n",
  "be/util.rs": "",
  "fe/env.d.ts": "",
  "fe/app/Main.svelte":
    '<script lang="ts">\n  import { open } from "../lib/editor/docs";\n  import { log } from "../lib/log";\n</script>\n',
  "fe/lib/editor/docs.ts": 'import { invoke } from "../ipc/client";\nexport const open = 1;\n',
  "fe/lib/editor/docs.test.ts":
    'import { tree } from "../explorer/tree";\nimport { mockIPC } from "@tauri-apps/api/mocks";\n',
  "fe/lib/explorer/tree.ts": "export const tree = 1;\n",
  "fe/lib/ipc/client.ts": 'import { invoke } from "@tauri-apps/api/core";\nexport { invoke };\n',
  "fe/lib/log.ts": 'import { send } from "./ipc/client";\nexport const log = send;\n',
};

test("stripCfgTest drops test blocks with nested braces and `mod tests;`", () => {
  const src = "a\n#[cfg(test)]\nmod t { fn x() { { } } }\nb\n#[cfg(test)]\nmod more;\nc";
  assert.equal(stripCfgTest(src).replace(/\s+/g, " ").trim(), "a b c");
});

test("rustUses reads plain, nested and grouped uses and root items", () => {
  assert.deepEqual(
    rustUses(
      "use crate::files::Scope; crate::large::CHUNK; use crate::{logging, AppState};",
    ).sort(),
    ["AppState", "files", "large", "logging"],
  );
});

test("feImports reads static imports, re-exports, side-effect and dynamic imports", () => {
  const src =
    'import a from "./a";\nexport { b } from "../b";\nimport "./c.css";\nconst d = await import("./d");';
  assert.deepEqual(feImports(src).sort(), ["../b", "./a", "./c.css", "./d"]);
});

test("a tree that follows the layers has no violations; tests and cfg(test) are ignored", () => {
  const root = tree(clean);
  try {
    const edges = collectEdges(root, layers);
    assert.deepEqual(edges, [
      "fe app -> lib/editor",
      "fe app -> lib/log.ts",
      "fe lib/editor -> lib/ipc",
      "fe lib/log.ts -> lib/ipc",
      "rust core -> util",
      "rust dialogs -> kore",
      "rust files -> core",
      "rust files -> util",
      "rust lib -> core",
      "rust lib -> files",
      "rust workspace -> core",
      "rust workspace -> kore",
    ]);
    assert.deepEqual(violations(edges, layers), []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("module-to-module calls, upward uses, feature to feature and back-end packages are violations", () => {
  const root = tree({
    ...clean,
    "be/files.rs": "use crate::workspace::list;\n",
    "be/core.rs": "use crate::AppState;\n",
    "fe/lib/editor/docs.ts": 'import { tree } from "../explorer/tree";\n',
    "fe/lib/log.ts":
      'import { invoke } from "@tauri-apps/api/core";\nimport { x } from "@tauri-apps/plugin-log";\n',
  });
  try {
    assert.deepEqual(violations(collectEdges(root, layers), layers), [
      "fe lib/editor -> lib/explorer",
      "fe lib/log.ts -> @tauri-apps/api/core",
      "fe lib/log.ts -> @tauri-apps/plugin-log",
      "rust core -> lib",
      "rust files -> workspace",
    ]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("workspace crates: a crate using another crate of its layer, or one above, is a violation", () => {
  const root = tree({
    ...clean,
    "crates/dialogs/src/lib.rs": "use kore::Session;\nuse dialogs2::x;\n",
    "crates/kore/src/lib.rs": "use dialogs::pick;\n",
  });
  const withSecond = {
    ...layers,
    rust: {
      ...layers.rust,
      crates: { ...layers.rust.crates, dialogs2: { root: "crates/dialogs/src", layer: "be4fe" } },
    },
  };
  try {
    assert.deepEqual(
      violations(collectEdges(root, withSecond), withSecond).filter(
        (e) => !e.includes("dialogs2 ->"),
      ),
      ["rust dialogs -> dialogs2", "rust kore -> dialogs"],
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a module without a layer is an error, not a silent pass", () => {
  for (const extra of [{ "be/pty.rs": "" }, { "fe/lib/terminal/view.ts": "" }]) {
    const root = tree({ ...clean, ...extra });
    try {
      assert.throws(() => collectEdges(root, layers), /has no (layer|module) in layers.json/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

test("compare: known entries pass, new violations and stale entries fail", () => {
  const baseline = { violations: [{ edge: "a" }, { edge: "b" }] };
  assert.deepEqual(compare(["a", "c"], baseline), { fresh: ["c"], stale: ["b"], known: ["a"] });
});

test("main exits 0 with a matching baseline and 1 with a new or stale entry", () => {
  const root = tree({ ...clean, "be/files.rs": "use crate::workspace::list;\n" });
  const write = (name, value) => writeFileSync(join(root, name), JSON.stringify(value));
  write("layers.json", layers);
  const run = (baseline) => {
    write("baseline.json", { violations: baseline.map((edge) => ({ edge })) });
    const log = console.log;
    const error = console.error;
    console.log = console.error = () => {};
    try {
      return main([
        "--root",
        root,
        "--layers",
        join(root, "layers.json"),
        "--baseline",
        join(root, "baseline.json"),
      ]);
    } finally {
      console.log = log;
      console.error = error;
    }
  };
  try {
    assert.equal(run(["rust files -> workspace"]), 0);
    assert.equal(run([]), 1);
    assert.equal(run(["rust files -> workspace", "rust lib -> pty"]), 1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
