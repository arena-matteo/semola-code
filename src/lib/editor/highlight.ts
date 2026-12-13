// Syntax highlighting loaders (m1-syntax-highlighting): each registry language with a CodeMirror
// mode maps, by Linguist's mode and MIME dialect, to an import() of a first-party parser or a legacy
// stream mode, so the bundler emits one chunk per package or mode and nothing loads before a
// document of that language is shown. Only the Language is taken, never a package's support
// extensions (auto-closing tags, completions): this task adds colors, not editing behaviour.
import { type Language, StreamLanguage } from "@codemirror/language";
import { Compartment, type EditorState, type Extension, Facet } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { languageById, type LanguageInfo } from "../languages";
import { logEvent } from "../log";

export type HighlightLoader = () => Promise<Language>;

/** Modes with no CodeMirror 6 port: their languages stay plain text. */
export const PLAIN_MODES: ReadonlySet<string> = new Set([
  "haml",
  "haskell-literate",
  "rst",
  "slim",
  "smarty",
  "soy",
  "twig",
]);

/** Key "mode mime" (Linguist's codemirror_mode and codemirror_mime_type) to the loader. */
export const LOADERS: Readonly<Record<string, HighlightLoader>> = {
  "apl text/apl": () =>
    import("@codemirror/legacy-modes/mode/apl").then((m) => StreamLanguage.define(m.apl)),
  "asciiarmor application/pgp": () =>
    import("@codemirror/legacy-modes/mode/asciiarmor").then((m) =>
      StreamLanguage.define(m.asciiArmor),
    ),
  "asn.1 text/x-ttcn-asn": () =>
    import("@codemirror/legacy-modes/mode/asn1").then((m) => StreamLanguage.define(m.asn1({}))),
  "brainfuck text/x-brainfuck": () =>
    import("@codemirror/legacy-modes/mode/brainfuck").then((m) =>
      StreamLanguage.define(m.brainfuck),
    ),
  "clike text/x-c++src": () => import("@codemirror/lang-cpp").then((m) => m.cppLanguage),
  "clike text/x-csharp": () =>
    import("@codemirror/legacy-modes/mode/clike").then((m) => StreamLanguage.define(m.csharp)),
  "clike text/x-csrc": () => import("@codemirror/lang-cpp").then((m) => m.cppLanguage),
  "clike text/x-java": () => import("@codemirror/lang-java").then((m) => m.javaLanguage),
  "clike text/x-kotlin": () =>
    import("@codemirror/legacy-modes/mode/clike").then((m) => StreamLanguage.define(m.kotlin)),
  "clike text/x-objectivec": () =>
    import("@codemirror/legacy-modes/mode/clike").then((m) => StreamLanguage.define(m.objectiveC)),
  "clike text/x-objectivec++": () =>
    import("@codemirror/legacy-modes/mode/clike").then((m) =>
      StreamLanguage.define(m.objectiveCpp),
    ),
  "clike text/x-scala": () =>
    import("@codemirror/legacy-modes/mode/clike").then((m) => StreamLanguage.define(m.scala)),
  "clike text/x-squirrel": () =>
    import("@codemirror/legacy-modes/mode/clike").then((m) => StreamLanguage.define(m.squirrel)),
  "clojure application/edn": () =>
    import("@codemirror/legacy-modes/mode/clojure").then((m) => StreamLanguage.define(m.clojure)),
  "clojure text/x-clojure": () =>
    import("@codemirror/legacy-modes/mode/clojure").then((m) => StreamLanguage.define(m.clojure)),
  "cmake text/x-cmake": () =>
    import("@codemirror/legacy-modes/mode/cmake").then((m) => StreamLanguage.define(m.cmake)),
  "cobol text/x-cobol": () =>
    import("@codemirror/legacy-modes/mode/cobol").then((m) => StreamLanguage.define(m.cobol)),
  "coffeescript text/x-coffeescript": () =>
    import("@codemirror/legacy-modes/mode/coffeescript").then((m) =>
      StreamLanguage.define(m.coffeeScript),
    ),
  "commonlisp text/x-common-lisp": () =>
    import("@codemirror/legacy-modes/mode/commonlisp").then((m) =>
      StreamLanguage.define(m.commonLisp),
    ),
  "crystal text/x-crystal": () =>
    import("@codemirror/legacy-modes/mode/crystal").then((m) => StreamLanguage.define(m.crystal)),
  "css text/css": () => import("@codemirror/lang-css").then((m) => m.cssLanguage),
  "css text/x-less": () => import("@codemirror/lang-less").then((m) => m.lessLanguage),
  "css text/x-scss": () =>
    import("@codemirror/lang-sass").then((m) => m.sass({ indented: false }).language),
  "cypher application/x-cypher-query": () =>
    import("@codemirror/legacy-modes/mode/cypher").then((m) => StreamLanguage.define(m.cypher)),
  "d text/x-d": () =>
    import("@codemirror/legacy-modes/mode/d").then((m) => StreamLanguage.define(m.d)),
  "dart application/dart": () =>
    import("@codemirror/legacy-modes/mode/clike").then((m) => StreamLanguage.define(m.dart)),
  "diff text/x-diff": () =>
    import("@codemirror/legacy-modes/mode/diff").then((m) => StreamLanguage.define(m.diff)),
  "dockerfile text/x-dockerfile": () =>
    import("@codemirror/legacy-modes/mode/dockerfile").then((m) =>
      StreamLanguage.define(m.dockerFile),
    ),
  "dylan text/x-dylan": () =>
    import("@codemirror/legacy-modes/mode/dylan").then((m) => StreamLanguage.define(m.dylan)),
  "ebnf text/x-ebnf": () =>
    import("@codemirror/legacy-modes/mode/ebnf").then((m) => StreamLanguage.define(m.ebnf)),
  "ecl text/x-ecl": () =>
    import("@codemirror/legacy-modes/mode/ecl").then((m) => StreamLanguage.define(m.ecl)),
  "eiffel text/x-eiffel": () =>
    import("@codemirror/legacy-modes/mode/eiffel").then((m) => StreamLanguage.define(m.eiffel)),
  "elm text/x-elm": () =>
    import("@codemirror/legacy-modes/mode/elm").then((m) => StreamLanguage.define(m.elm)),
  "erlang text/x-erlang": () =>
    import("@codemirror/legacy-modes/mode/erlang").then((m) => StreamLanguage.define(m.erlang)),
  "factor text/x-factor": () =>
    import("@codemirror/legacy-modes/mode/factor").then((m) => StreamLanguage.define(m.factor)),
  "forth text/x-forth": () =>
    import("@codemirror/legacy-modes/mode/forth").then((m) => StreamLanguage.define(m.forth)),
  "fortran text/x-fortran": () =>
    import("@codemirror/legacy-modes/mode/fortran").then((m) => StreamLanguage.define(m.fortran)),
  "gfm text/x-gfm": () => import("@codemirror/lang-markdown").then((m) => m.markdownLanguage),
  "gherkin text/x-feature": () =>
    import("@codemirror/legacy-modes/mode/gherkin").then((m) => StreamLanguage.define(m.gherkin)),
  "go text/x-go": () => import("@codemirror/lang-go").then((m) => m.goLanguage),
  "groovy text/x-groovy": () =>
    import("@codemirror/legacy-modes/mode/groovy").then((m) => StreamLanguage.define(m.groovy)),
  "haskell text/x-haskell": () =>
    import("@codemirror/legacy-modes/mode/haskell").then((m) => StreamLanguage.define(m.haskell)),
  "haxe text/x-haxe": () =>
    import("@codemirror/legacy-modes/mode/haxe").then((m) => StreamLanguage.define(m.haxe)),
  "haxe text/x-hxml": () =>
    import("@codemirror/legacy-modes/mode/haxe").then((m) => StreamLanguage.define(m.hxml)),
  "htmlembedded application/x-aspx": () =>
    import("@codemirror/lang-html").then((m) => m.htmlLanguage),
  "htmlembedded application/x-ejs": () =>
    import("@codemirror/lang-html").then((m) => m.htmlLanguage),
  "htmlembedded application/x-erb": () =>
    import("@codemirror/lang-html").then((m) => m.htmlLanguage),
  "htmlembedded application/x-jsp": () =>
    import("@codemirror/lang-html").then((m) => m.htmlLanguage),
  "htmlmixed text/html": () => import("@codemirror/lang-html").then((m) => m.htmlLanguage),
  "http message/http": () =>
    import("@codemirror/legacy-modes/mode/http").then((m) => StreamLanguage.define(m.http)),
  "idl text/x-idl": () =>
    import("@codemirror/legacy-modes/mode/idl").then((m) => StreamLanguage.define(m.idl)),
  "javascript application/javascript": () =>
    import("@codemirror/lang-javascript").then((m) => m.javascriptLanguage),
  "javascript application/json": () => import("@codemirror/lang-json").then((m) => m.jsonLanguage),
  "javascript application/ld+json": () =>
    import("@codemirror/lang-json").then((m) => m.jsonLanguage),
  "javascript application/typescript": () =>
    import("@codemirror/lang-javascript").then((m) => m.typescriptLanguage),
  "javascript text/javascript": () =>
    import("@codemirror/lang-javascript").then((m) => m.javascriptLanguage),
  "jinja2 text/jinja2": () =>
    import("@codemirror/legacy-modes/mode/jinja2").then((m) => StreamLanguage.define(m.jinja2)),
  "jsx text/jsx": () => import("@codemirror/lang-javascript").then((m) => m.jsxLanguage),
  "jsx text/typescript-jsx": () => import("@codemirror/lang-javascript").then((m) => m.tsxLanguage),
  "julia text/x-julia": () =>
    import("@codemirror/legacy-modes/mode/julia").then((m) => StreamLanguage.define(m.julia)),
  "livescript text/x-livescript": () =>
    import("@codemirror/legacy-modes/mode/livescript").then((m) =>
      StreamLanguage.define(m.liveScript),
    ),
  "lua text/x-lua": () =>
    import("@codemirror/legacy-modes/mode/lua").then((m) => StreamLanguage.define(m.lua)),
  "mathematica text/x-mathematica": () =>
    import("@codemirror/legacy-modes/mode/mathematica").then((m) =>
      StreamLanguage.define(m.mathematica),
    ),
  "mbox application/mbox": () =>
    import("@codemirror/legacy-modes/mode/mbox").then((m) => StreamLanguage.define(m.mbox)),
  "mirc text/mirc": () =>
    import("@codemirror/legacy-modes/mode/mirc").then((m) => StreamLanguage.define(m.mirc)),
  "mllike text/x-fsharp": () =>
    import("@codemirror/legacy-modes/mode/mllike").then((m) => StreamLanguage.define(m.fSharp)),
  "mllike text/x-ocaml": () =>
    import("@codemirror/legacy-modes/mode/mllike").then((m) => StreamLanguage.define(m.oCaml)),
  "mllike text/x-sml": () =>
    import("@codemirror/legacy-modes/mode/mllike").then((m) => StreamLanguage.define(m.sml)),
  "modelica text/x-modelica": () =>
    import("@codemirror/legacy-modes/mode/modelica").then((m) => StreamLanguage.define(m.modelica)),
  "mumps text/x-mumps": () =>
    import("@codemirror/legacy-modes/mode/mumps").then((m) => StreamLanguage.define(m.mumps)),
  "nginx text/x-nginx-conf": () =>
    import("@codemirror/legacy-modes/mode/nginx").then((m) => StreamLanguage.define(m.nginx)),
  "nsis text/x-nsis": () =>
    import("@codemirror/legacy-modes/mode/nsis").then((m) => StreamLanguage.define(m.nsis)),
  "octave text/x-octave": () =>
    import("@codemirror/legacy-modes/mode/octave").then((m) => StreamLanguage.define(m.octave)),
  "oz text/x-oz": () =>
    import("@codemirror/legacy-modes/mode/oz").then((m) => StreamLanguage.define(m.oz)),
  "pascal text/x-pascal": () =>
    import("@codemirror/legacy-modes/mode/pascal").then((m) => StreamLanguage.define(m.pascal)),
  "perl text/x-perl": () =>
    import("@codemirror/legacy-modes/mode/perl").then((m) => StreamLanguage.define(m.perl)),
  "php application/x-httpd-php": () => import("@codemirror/lang-php").then((m) => m.phpLanguage),
  "pig text/x-pig": () =>
    import("@codemirror/legacy-modes/mode/pig").then((m) => StreamLanguage.define(m.pig)),
  "powershell application/x-powershell": () =>
    import("@codemirror/legacy-modes/mode/powershell").then((m) =>
      StreamLanguage.define(m.powerShell),
    ),
  "properties text/x-properties": () =>
    import("@codemirror/legacy-modes/mode/properties").then((m) =>
      StreamLanguage.define(m.properties),
    ),
  "protobuf text/x-protobuf": () =>
    import("@codemirror/legacy-modes/mode/protobuf").then((m) => StreamLanguage.define(m.protobuf)),
  "pug text/x-pug": () =>
    import("@codemirror/legacy-modes/mode/pug").then((m) => StreamLanguage.define(m.pug)),
  "puppet text/x-puppet": () =>
    import("@codemirror/legacy-modes/mode/puppet").then((m) => StreamLanguage.define(m.puppet)),
  "python text/x-cython": () =>
    import("@codemirror/legacy-modes/mode/python").then((m) => StreamLanguage.define(m.cython)),
  "python text/x-python": () => import("@codemirror/lang-python").then((m) => m.pythonLanguage),
  "q text/x-q": () =>
    import("@codemirror/legacy-modes/mode/q").then((m) => StreamLanguage.define(m.q)),
  "r text/x-rsrc": () =>
    import("@codemirror/legacy-modes/mode/r").then((m) => StreamLanguage.define(m.r)),
  "rpm text/x-rpm-spec": () =>
    import("@codemirror/legacy-modes/mode/rpm").then((m) => StreamLanguage.define(m.rpmSpec)),
  "ruby text/x-ruby": () =>
    import("@codemirror/legacy-modes/mode/ruby").then((m) => StreamLanguage.define(m.ruby)),
  "rust text/x-rustsrc": () => import("@codemirror/lang-rust").then((m) => m.rustLanguage),
  "sass text/x-sass": () =>
    import("@codemirror/lang-sass").then((m) => m.sass({ indented: true }).language),
  "sas text/x-sas": () =>
    import("@codemirror/legacy-modes/mode/sas").then((m) => StreamLanguage.define(m.sas)),
  "scheme text/x-scheme": () =>
    import("@codemirror/legacy-modes/mode/scheme").then((m) => StreamLanguage.define(m.scheme)),
  "shell text/x-sh": () =>
    import("@codemirror/legacy-modes/mode/shell").then((m) => StreamLanguage.define(m.shell)),
  "sieve application/sieve": () =>
    import("@codemirror/legacy-modes/mode/sieve").then((m) => StreamLanguage.define(m.sieve)),
  "smalltalk text/x-stsrc": () =>
    import("@codemirror/legacy-modes/mode/smalltalk").then((m) =>
      StreamLanguage.define(m.smalltalk),
    ),
  "sparql application/sparql-query": () =>
    import("@codemirror/legacy-modes/mode/sparql").then((m) => StreamLanguage.define(m.sparql)),
  "spreadsheet text/x-spreadsheet": () =>
    import("@codemirror/legacy-modes/mode/spreadsheet").then((m) =>
      StreamLanguage.define(m.spreadsheet),
    ),
  "sql text/x-plsql": () => import("@codemirror/lang-sql").then((m) => m.PLSQL.language),
  "sql text/x-sql": () => import("@codemirror/lang-sql").then((m) => m.StandardSQL.language),
  "stex text/x-stex": () =>
    import("@codemirror/legacy-modes/mode/stex").then((m) => StreamLanguage.define(m.stex)),
  "stylus text/x-styl": () =>
    import("@codemirror/legacy-modes/mode/stylus").then((m) => StreamLanguage.define(m.stylus)),
  "swift text/x-swift": () =>
    import("@codemirror/legacy-modes/mode/swift").then((m) => StreamLanguage.define(m.swift)),
  "tcl text/x-tcl": () =>
    import("@codemirror/legacy-modes/mode/tcl").then((m) => StreamLanguage.define(m.tcl)),
  "textile text/x-textile": () =>
    import("@codemirror/legacy-modes/mode/textile").then((m) => StreamLanguage.define(m.textile)),
  "toml text/x-toml": () =>
    import("@codemirror/legacy-modes/mode/toml").then((m) => StreamLanguage.define(m.toml)),
  "troff text/troff": () =>
    import("@codemirror/legacy-modes/mode/troff").then((m) => StreamLanguage.define(m.troff)),
  "turtle text/turtle": () =>
    import("@codemirror/legacy-modes/mode/turtle").then((m) => StreamLanguage.define(m.turtle)),
  "vb text/x-vb": () =>
    import("@codemirror/legacy-modes/mode/vb").then((m) => StreamLanguage.define(m.vb)),
  "vbscript text/vbscript": () =>
    import("@codemirror/legacy-modes/mode/vbscript").then((m) => StreamLanguage.define(m.vbScript)),
  "velocity text/velocity": () =>
    import("@codemirror/legacy-modes/mode/velocity").then((m) => StreamLanguage.define(m.velocity)),
  "verilog text/x-systemverilog": () =>
    import("@codemirror/legacy-modes/mode/verilog").then((m) => StreamLanguage.define(m.verilog)),
  "verilog text/x-verilog": () =>
    import("@codemirror/legacy-modes/mode/verilog").then((m) => StreamLanguage.define(m.verilog)),
  "vhdl text/x-vhdl": () =>
    import("@codemirror/legacy-modes/mode/vhdl").then((m) => StreamLanguage.define(m.vhdl)),
  "vue text/x-vue": () => import("@codemirror/lang-vue").then((m) => m.vueLanguage),
  "wast text/webassembly": () => import("@codemirror/lang-wast").then((m) => m.wastLanguage),
  "webidl text/x-webidl": () =>
    import("@codemirror/legacy-modes/mode/webidl").then((m) => StreamLanguage.define(m.webIDL)),
  "xml application/xml": () => import("@codemirror/lang-xml").then((m) => m.xmlLanguage),
  "xml text/xml": () => import("@codemirror/lang-xml").then((m) => m.xmlLanguage),
  "xquery application/xquery": () =>
    import("@codemirror/legacy-modes/mode/xquery").then((m) => StreamLanguage.define(m.xQuery)),
  "yacas text/x-yacas": () =>
    import("@codemirror/legacy-modes/mode/yacas").then((m) => StreamLanguage.define(m.yacas)),
  "yaml text/x-yaml": () => import("@codemirror/lang-yaml").then((m) => m.yamlLanguage),
};

/** The loader key of a language, or null when it has no mode or the mode stays plain. */
export function highlightKey(info: Pick<LanguageInfo, "loader" | "mime">): string | null {
  if (!info.loader || PLAIN_MODES.has(info.loader)) return null;
  const key = `${info.loader} ${info.mime}`;
  return key in LOADERS ? key : null;
}

const cache = new Map<string, Promise<Language>>();

/**
 * The language of a registry entry, loaded once and cached; null without a highlighter. A failed
 * load rejects and is forgotten, so a later document may try again.
 */
export function loadHighlight(
  info: Pick<LanguageInfo, "loader" | "mime">,
): Promise<Language> | null {
  const key = highlightKey(info);
  if (key === null) return null;
  let pending = cache.get(key);
  if (!pending) {
    pending = LOADERS[key]();
    cache.set(key, pending);
    pending.catch(() => cache.delete(key));
  }
  return pending;
}

/** Holds the shown document's language; empty while plain. */
export const languageCompartment = new Compartment();

/** The registry id the editor state is highlighted as, or null. */
const highlightedId = Facet.define<string, string | null>({
  combine: (values) => values[0] ?? null,
});

export function highlightedAs(state: EditorState): string | null {
  return state.facet(highlightedId);
}

/** The compartment's initial (plain) content, for the editor's extensions. */
export function highlightExtensions(): Extension {
  return languageCompartment.of([]);
}

// Keys whose first load was logged.
const logged = new Set<string>();

export interface HighlightTarget {
  /** Registry id of the document's language. */
  language: string;
  /** Large documents stay plain (ED-16). */
  large: boolean;
}

/**
 * Highlights the view as the document's language: loads it on first use (logged once per mode as
 * `highlight.load {language, mode, ms, outcome}`), applies it only while `stillShown()` holds, and
 * leaves the text plain for large documents, languages without a highlighter and failed loads.
 * Resolves when done.
 */
export async function applyHighlight(
  view: EditorView,
  target: HighlightTarget,
  stillShown: () => boolean = () => true,
): Promise<void> {
  const info = languageById(target.language);
  const key = target.large || !info ? null : highlightKey(info);
  if (key === null || !info) {
    if (highlightedAs(view.state) !== null) {
      view.dispatch({ effects: languageCompartment.reconfigure([]) });
    }
    return;
  }
  if (highlightedAs(view.state) === info.id) return;
  const started = performance.now();
  const first = !logged.has(key);
  logged.add(key);
  let language: Language;
  try {
    language = await loadHighlight(info)!;
  } catch {
    logged.delete(key);
    void logEvent("highlight.load", {
      language: info.id,
      mode: key,
      ms: Math.round(performance.now() - started),
      outcome: "failed",
    });
    return;
  }
  if (first) {
    void logEvent("highlight.load", {
      language: info.id,
      mode: key,
      ms: Math.round(performance.now() - started),
      outcome: "loaded",
    });
  }
  if (!stillShown() || highlightedAs(view.state) === info.id) return;
  view.dispatch({
    effects: languageCompartment.reconfigure([
      language,
      highlightedId.of(info.id),
      // Per-language syntax colors (m1-syntax-palettes, THINK decision 2).
      EditorView.editorAttributes.of({ "data-language": info.id }),
    ]),
  });
}
