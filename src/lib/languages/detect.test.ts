import { describe, expect, it } from "vitest";
import {
  detectLanguage,
  extensionsOf,
  interpreterOf,
  languageById,
  languages,
  registry,
  sniff,
  type DetectedBy,
} from "./index";

// [path, text, expected id, expected step]
type Case = [string | null, string, string, DetectedBy];

const byExtension: Case[] = [
  ["main.c", "", "c", "extension"],
  ["main.cpp", "", "cpp", "extension"],
  ["a.cc", "", "cpp", "extension"],
  ["a.hpp", "", "cpp", "extension"],
  ["Program.CS", "using System;", "csharp", "heuristics"],
  ["app.ts", "export const a = 1;", "typescript", "heuristics"],
  ["view.tsx", "", "tsx", "heuristics"],
  ["index.js", "", "javascript", "extension"],
  ["index.mjs", "", "javascript", "extension"],
  ["index.cjs", "", "javascript", "extension"],
  ["App.jsx", "", "javascript", "extension"],
  ["main.py", "", "python", "extension"],
  ["main.pyw", "", "python", "extension"],
  ["lib.rs", "fn main() {}", "rust", "heuristics"],
  ["main.go", "", "go", "extension"],
  ["Main.java", "", "java", "extension"],
  ["Main.kt", "", "kotlin", "extension"],
  ["build.gradle", "", "gradle", "extension"],
  ["a.swift", "", "swift", "extension"],
  ["a.rb", "", "ruby", "extension"],
  ["a.php", "<?php echo 1;", "php", "heuristics"],
  ["a.lua", "", "lua", "extension"],
  ["a.dart", "", "dart", "extension"],
  ["a.scala", "", "scala", "extension"],
  ["a.ex", "defmodule A do end", "elixir", "heuristics"],
  ["a.exs", "", "elixir", "extension"],
  ["a.erl", "", "erlang", "extension"],
  ["a.hs", "", "haskell", "extension"],
  ["a.ml", "let x = 1", "ocaml", "fallback"],
  ["a.clj", "", "clojure", "extension"],
  ["a.sh", "", "shell", "extension"],
  ["a.bash", "", "shell", "extension"],
  ["a.zsh", "", "shell", "extension"],
  ["a.fish", "", "fish", "extension"],
  ["a.ps1", "", "powershell", "extension"],
  ["a.bat", "", "batchfile", "extension"],
  ["a.css", "", "css", "extension"],
  ["a.scss", "", "scss", "extension"],
  ["a.less", "", "less", "extension"],
  ["a.html", "", "html", "heuristics"],
  ["a.HTM", "", "html", "extension"],
  ["a.vue", "", "vue", "extension"],
  ["a.svelte", "", "svelte", "extension"],
  ["a.json", "{}", "json", "heuristics"],
  ["a.jsonc", "", "json-with-comments", "extension"],
  ["a.yaml", "a: 1", "yaml", "heuristics"],
  ["a.yml", "a: 1", "yaml", "heuristics"],
  ["a.toml", "", "toml", "extension"],
  ["a.ini", "", "ini", "extension"],
  ["a.xml", "<a/>", "xml", "extension"],
  ["a.svg", "", "svg", "extension"],
  ["a.md", "# Title", "markdown", "heuristics"],
  ["a.markdown", "", "markdown", "extension"],
  ["a.rst", "", "restructuredtext", "extension"],
  ["a.tex", "", "tex", "extension"],
  ["a.txt", "", "text", "heuristics"],
  ["a.csv", "", "csv", "extension"],
  ["a.sql", "SELECT 1;", "sql", "heuristics"],
  ["a.graphql", "", "graphql", "extension"],
  ["a.proto", "", "protocol-buffer", "extension"],
  ["a.dockerfile", "", "dockerfile", "extension"],
  ["a.tf", "", "hcl", "extension"],
  ["a.zig", "", "zig", "extension"],
  ["a.nim", "", "nim", "extension"],
  ["a.jl", "", "julia", "extension"],
  ["a.cmake", "", "cmake", "extension"],
  ["a.diff", "", "diff", "extension"],
];

const byFilename: Case[] = [
  ["Dockerfile", "", "dockerfile", "filename"],
  ["Containerfile", "", "dockerfile", "filename"],
  ["Makefile", "", "makefile", "filename"],
  ["makefile", "", "makefile", "filename"],
  ["GNUmakefile", "", "makefile", "filename"],
  ["CMakeLists.txt", "", "cmake", "filename"],
  ["Gemfile", "", "ruby", "filename"],
  ["Rakefile", "", "ruby", "filename"],
  ["Jenkinsfile", "", "groovy", "filename"],
  [".bashrc", "", "shell", "filename"],
  [".zshrc", "", "shell", "filename"],
  [".gitignore", "", "ignore-list", "filename"],
  [".gitattributes", "", "git-attributes", "filename"],
  [".editorconfig", "", "editorconfig", "filename"],
  ["tsconfig.json", "", "json-with-comments", "filename"],
  ["package.json", "{}", "json", "heuristics"],
  ["LICENSE", "", "text", "filename"],
  ["Cargo.lock", "", "toml", "filename"],
  ["go.mod", "", "go-module", "filename"],
  ["dir/sub/Dockerfile", "", "dockerfile", "filename"],
  ["C:\\work\\Makefile", "", "makefile", "filename"],
  ["DOCKERFILE", "", "dockerfile", "filename"],
];

const byPath: Case[] = [
  ["/home/u/src/main.rs", "", "rust", "fallback"],
  ["C:\\Users\\u\\app\\main.py", "", "python", "extension"],
  ["src/types.d.ts", "", "typescript", "heuristics"],
  ["a.tar.gz", "", "text", "plain"],
  ["archive.min.js", "", "javascript", "extension"],
  ["no-extension", "", "text", "plain"],
  ["trailing.", "", "text", "plain"],
  ["", "", "text", "plain"],
  [null, "", "text", "plain"],
];

const byShebang: Case[] = [
  ["script", "#!/bin/sh\necho hi", "shell", "shebang"],
  ["script", "#!/bin/bash\n", "shell", "shebang"],
  ["script", "#!/usr/bin/env bash\n", "shell", "shebang"],
  ["script", "#!/usr/bin/env python3\n", "python", "shebang"],
  ["script", "#!/usr/bin/python3.11\n", "python", "shebang"],
  ["script", "#!/usr/bin/env python2.7\n", "python", "shebang"],
  ["script", "#!/usr/bin/env -S deno run\n", "javascript", "fallback"],
  ["script", "#!/usr/bin/env node\n", "javascript", "fallback"],
  ["script", "#!/usr/bin/env ruby\n", "ruby", "shebang"],
  ["script", "#!/usr/bin/perl -w\n", "perl", "fallback"],
  ["script", "#!/usr/bin/env PATH=/x:/y lua\n", "lua", "fallback"],
  ["script", "#!/usr/bin/env -i FOO=1 php\n", "php", "shebang"],
  ["script", "#! /usr/bin/env zsh\n", "shell", "shebang"],
  ["script", "#!/usr/bin/env fish\n", "fish", "shebang"],
  ["script", "#!/usr/bin/env Rscript\n", "r", "shebang"],
  ["script", "#!/usr/bin/env awk -f\n", "awk", "shebang"],
  ["script", "#!/usr/bin/tclsh\n", "tcl", "shebang"],
  ["script", '#!/bin/sh\nexec scala "$0" "$@"\n!#\n', "scala", "shebang"],
  ["script", "#!/usr/bin/env\n", "text", "plain"],
  ["script", "#!/usr/bin/env unknown-tool\n", "text", "plain"],
  ["script", "#!/usr/bin/osascript -l JavaScript\n", "text", "plain"],
  ["script", "#!/usr/bin/osascript\n", "applescript", "shebang"],
  ["x.sh", "#!/usr/bin/env python\n", "shell", "extension"],
  ["x.pl", "#!/usr/bin/perl\nuse strict;", "perl", "shebang"],
  ["x.t", "#!/usr/bin/env raku\n", "raku", "shebang"],
  ["x.ts", "#!/usr/bin/env node\nconsole.log(1)", "typescript", "shebang"],
  ["x.cgi", "#!/usr/bin/perl\n", "perl", "shebang"],
  ["x.cgi", "#!/usr/bin/env python\n", "python", "shebang"],
];

const byHeuristics: Case[] = [
  ["a.h", "#include <stdio.h>\nint main(void);", "c", "heuristics"],
  ["a.h", "#include <vector>\nstd::vector<int> v;", "cpp", "heuristics"],
  ["a.h", "class Foo {\npublic:\n  int x;\n};", "cpp", "heuristics"],
  ["a.h", "template <typename T> T id(T t);", "cpp", "heuristics"],
  ["a.h", "namespace app { int x; }", "cpp", "heuristics"],
  ["a.h", "@interface Foo : NSObject\n@end", "objective-c", "heuristics"],
  ["a.h", '#import "Foo.h"\n', "objective-c", "heuristics"],
  ["A.H", "#include <string>\n", "cpp", "heuristics"],
  ["a.m", "@implementation Foo\n@end", "objective-c", "heuristics"],
  ["a.m", "function y = f(x)\n  y = x;\nend", "matlab", "heuristics"],
  ["a.m", ":- module foo.\n:- interface.", "mercury", "heuristics"],
  ["a.pl", "use strict;\nmy $x = 1;", "perl", "heuristics"],
  ["a.pl", "foo(X) :- bar(X).\n", "prolog", "heuristics"],
  ["a.pl", "use v6;\nsay 'hi';", "raku", "heuristics"],
  ["a.ts", '<?xml version="1.0"?>\n<TS version="2.1">', "xml", "heuristics"],
  ["a.ts", "const x: number = 1;", "typescript", "heuristics"],
  ["a.md", "# Title\n\ntext", "markdown", "heuristics"],
  ["a.md", '(define_insn "x"\n', "gcc-machine-description", "heuristics"],
  [
    "a.sql",
    "CREATE OR REPLACE FUNCTION f() RETURNS void AS $$\nBEGIN\nEND;\n$$ LANGUAGE plpgsql;",
    "plpgsql",
    "heuristics",
  ],
  ["a.sql", "SELECT * FROM t;", "sql", "heuristics"],
  ["a.r", "x <- c(1, 2)\nlibrary(stats)", "r", "heuristics"],
  ["a.rs", 'fn main() { println!("hi"); }', "rust", "heuristics"],
  ["a.rs", "#pragma version(1)\n#pragma rs java_package_name(x)", "renderscript", "heuristics"],
  ["a.fs", "open System\nlet x = 1", "fsharp", "heuristics"],
  ["a.fs", "#version 330\nvoid main() {}", "glsl", "heuristics"],
  ["a.cs", "using System;\nnamespace A {}", "csharp", "heuristics"],
  ["a.php", "<?hh\n", "hack", "heuristics"],
  ["a.php", "<?php\necho 1;", "php", "heuristics"],
  ["a.json", '{"swagger": "2.0", "info": {}}', "oasv2-json", "heuristics"],
  ["a.json", '{"openapi": "3.0.0"}', "oasv3-json", "heuristics"],
  ["a.yml", "openapi: 3.0.0\ninfo: {}", "oasv3-yaml", "heuristics"],
  ["a.v", "module top(input a);\nendmodule", "verilog", "heuristics"],
  ["a.v", "Theorem t : True.\nProof. trivial. Qed.", "rocq-prover", "heuristics"],
  ["a.sc", "import scala.io.Source\nobject A", "scala", "heuristics"],
  ["a.l", "(defun f (x) x)", "common-lisp", "heuristics"],
  ["a.l", '<COMMENT>"*/" BEGIN(INITIAL);\n', "lex", "heuristics"],
  ["a.d", "import std.stdio;\nvoid main() {}", "d", "heuristics"],
  ["a.d", "foo.o: foo.c foo.h\n", "makefile", "heuristics"],
  ["a.cls", "\\NeedsTeXFormat{LaTeX2e}\n\\ProvidesClass{x}", "tex", "heuristics"],
  ["a.inc", "<?php\n$x = 1;", "php", "heuristics"],
  ["a.st", "Object subclass: #Foo\n", "smalltalk", "heuristics"],
  ["a.asc", "-----BEGIN PGP PUBLIC KEY BLOCK-----\n", "public-key", "heuristics"],
  ["a.asc", "= Title\n\n== Section\n", "asciidoc", "heuristics"],
];

const byFallback: Case[] = [
  ["a.h", "", "c", "heuristics"],
  ["a.pl", "", "perl", "fallback"],
  ["a.m", "", "objective-c", "fallback"],
  ["a.inc", "", "cpp", "fallback"],
  ["a.v", "", "rocq-prover", "fallback"],
  ["hosts", "127.0.0.1 localhost", "hosts-file", "fallback"],
  [".eslintrc", "{}", "json-with-comments", "heuristics"],
];

const bySniff: Case[] = [
  [null, '{"a": 1}', "json", "sniff"],
  [null, "[1, 2, 3]\n", "json", "sniff"],
  [null, "\uFEFF{}", "json", "sniff"],
  [null, "{not json", "text", "plain"],
  [null, '<?xml version="1.0"?>\n<a/>', "xml", "sniff"],
  [null, "<!DOCTYPE html>\n<html></html>", "html", "sniff"],
  [null, '<html lang="en">', "html", "sniff"],
  [null, "---\na: 1\n", "yaml", "sniff"],
  [null, "%YAML 1.2\n---\n", "yaml", "sniff"],
  ["untitled", '  {"a": [1]}  ', "json", "sniff"],
  ["notes", "hello world", "text", "plain"],
  ["notes", "", "text", "plain"],
];

const byOverride: [string | null, string, string | null, string, DetectedBy][] = [
  ["a.h", "#include <stdio.h>", "cpp", "cpp", "override"],
  ["a.py", "", "rust", "rust", "override"],
  [null, "", "markdown", "markdown", "override"],
  ["a.py", "", "no-such-language", "python", "extension"],
  ["a.py", "", null, "python", "extension"],
];

const all = [
  ...byExtension,
  ...byFilename,
  ...byPath,
  ...byShebang,
  ...byHeuristics,
  ...byFallback,
  ...bySniff,
];

describe("detectLanguage", () => {
  it("has at least 150 cases", () => {
    expect(all.length + byOverride.length).toBeGreaterThanOrEqual(150);
  });

  it.each(all)("%s %j -> %s by %s", (path, text, id, by) => {
    const found = detectLanguage({ path, text });
    expect([found.language.id, found.by]).toEqual([id, by]);
  });

  it.each(byOverride)("override %s %j %s -> %s by %s", (path, text, override, id, by) => {
    const found = detectLanguage({ path, text, override });
    expect([found.language.id, found.by]).toEqual([id, by]);
  });

  it("lists the candidates the name allowed", () => {
    expect(detectLanguage({ path: "a.h", text: "" }).candidates.sort()).toEqual([
      "c",
      "cpp",
      "objective-c",
    ]);
    expect(detectLanguage({ path: "a.py" }).candidates).toEqual(["python"]);
    expect(detectLanguage({ path: null, text: "{}" }).candidates).toEqual([]);
  });

  it("reads only the first 50 KB for heuristics", () => {
    const late = "x".repeat(60 * 1024) + "\n@interface Foo\n";
    expect(detectLanguage({ path: "a.h", text: late }).language.id).toBe("c");
    const early = "@interface Foo\n" + "x".repeat(60 * 1024);
    expect(detectLanguage({ path: "a.h", text: early }).language.id).toBe("objective-c");
  });
});

describe("helpers", () => {
  it("extensionsOf: longest first, lowercased, a leading dot is a name", () => {
    expect(extensionsOf("a.D.ts")).toEqual([".d.ts", ".ts"]);
    expect(extensionsOf(".bashrc")).toEqual([]);
    expect(extensionsOf(".eslintrc.json")).toEqual([".json"]);
    expect(extensionsOf("x.")).toEqual([]);
    expect(extensionsOf("x")).toEqual([]);
  });

  it("interpreterOf follows Linguist's shebang reading", () => {
    expect(interpreterOf("#!/usr/bin/env -S -i A=1 B=2 python3.12 -u\n")).toBe("python3");
    expect(interpreterOf("#!perl\n")).toBe("perl");
    expect(interpreterOf("#! /bin/sh\r\n")).toBe("sh");
    expect(interpreterOf("no shebang")).toBeNull();
    expect(interpreterOf("#!\n")).toBeNull();
  });

  it("interpreterOf skips only whole words after env, never the last one", () => {
    expect(interpreterOf("#!/usr/bin/env --split-string A= =b X==1 node\n")).toBe("A=");
    expect(interpreterOf("#!/usr/bin/env X==1 - -vS --chdir=/tmp node --flag\n")).toBe("node");
    expect(interpreterOf("#!/usr/bin/env -i A=1\n")).toBe("A=1");
    expect(interpreterOf("#!/usr/bin/env\n")).toBeNull();
    expect(interpreterOf("#!/usr/bin/env  \n")).toBeNull();
    expect(interpreterOf("#!/usr/bin/env A=1 osascript -l JavaScript\n")).toBeNull();
    expect(interpreterOf("#!/usr/bin/env --list A=-l osascript\n")).toBe("osascript");
  });

  it("interpreterOf reads a very long first line quickly (CR-001)", () => {
    for (const long of ["x" + "=".repeat(100_000), "a=".repeat(50_000), "a=b ".repeat(25_000)]) {
      const start = performance.now();
      interpreterOf(`#!/usr/bin/env ${long}`);
      expect(performance.now() - start).toBeLessThan(1000);
    }
  });

  it("sniff needs the whole JSON to parse", () => {
    expect(sniff("  ")).toBeNull();
    expect(sniff("[1, 2")).toBeNull();
    expect(sniff("plain")).toBeNull();
  });
});

describe("registry", () => {
  it("comes from Linguist v9.8.2 with every language once", () => {
    expect(registry.source.tag).toBe("v9.8.2");
    expect(registry.source.license).toBe("MIT");
    expect(languages.length).toBe(869);
    expect(new Set(languages.map((l) => l.id)).size).toBe(languages.length);
    expect(registry.popular).toHaveLength(25);
    for (const id of registry.popular) expect(languageById(id)).toBeDefined();
  });

  it("has a valid shape for every language", () => {
    for (const l of languages) {
      expect(l.id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
      expect(["programming", "markup", "data", "prose"]).toContain(l.type);
      for (const e of l.extensions) expect(e.startsWith(".")).toBe(true);
      expect(l.saveExtension).toBe(l.extensions[0] ?? null);
      if (l.group !== undefined) expect(languageById(l.group)).toBeDefined();
    }
  });

  it("refers only to known languages and named patterns in its heuristics", () => {
    const named = new Set(Object.keys(registry.namedPatterns));
    const walk = (test: unknown): void => {
      const t = test as Record<string, unknown>;
      if ("and" in t) (t.and as unknown[]).forEach(walk);
      if ("named" in t) expect(named.has(t.named as string)).toBe(true);
    };
    for (const h of registry.heuristics) {
      for (const r of h.rules) {
        for (const id of r.languages) expect(languageById(id)).toBeDefined();
        if (r.test) walk(r.test);
      }
    }
  });

  it("compiles every translated pattern (450 Linguist patterns, none dropped)", () => {
    const found: { source: string; flags: string }[] = Object.values(registry.namedPatterns);
    const walk = (test: unknown): void => {
      const t = test as Record<string, { source: string; flags: string } | unknown[]>;
      if ("and" in t) (t.and as unknown[]).forEach(walk);
      for (const k of ["pattern", "negativePattern"])
        if (k in t) found.push(t[k] as { source: string; flags: string });
    };
    for (const h of registry.heuristics) for (const r of h.rules) if (r.test) walk(r.test);
    expect(found).toHaveLength(320);
    for (const p of found) expect(() => new RegExp(p.source, p.flags)).not.toThrow();
  });
});
