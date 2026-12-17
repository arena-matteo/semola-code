// The icon of a file or a folder (m1-file-icons, THINK decisions 1 and 2), chosen from its name
// alone: special names, the language (files.associations, then the registry), then the extension
// of what is not a language. No file is opened. The shapes are drawn for Semola Code
// (FileIcon.svelte); languages show their letters, never a logo.
import { associations, baseName, detectLanguage } from "../languages";
import type { FileCategory } from "./file-colors";

export type Shape =
  | "archive"
  | "binary"
  | "book"
  | "box"
  | "braces"
  | "code"
  | "container"
  | "file"
  | "folder"
  | "font"
  | "gear"
  | "git"
  | "image"
  | "key"
  | "letters"
  | "license"
  | "lock"
  | "markdown"
  | "markup"
  | "media"
  | "style"
  | "table"
  | "terminal"
  | "text";

/** What a folder's icon shows on it. */
export type Mark = "box" | "check" | "code" | "gear" | "git" | "image" | "text";

export interface FileIconSpec {
  shape: Shape;
  /** The syntax category that gives its color. */
  category: FileCategory;
  /** One or two letters, for `letters`. */
  letters?: string;
  mark?: Mark;
  open?: boolean;
}

const icon = (shape: Shape, category: FileCategory): FileIconSpec => ({ shape, category });
const letters = (text: string, category: FileCategory): FileIconSpec => ({
  shape: "letters",
  letters: text,
  category,
});

const PLAIN = icon("file", "text");
const CONFIG = icon("gear", "attribute");
const LOCK = icon("lock", "comment");
const PACKAGE = icon("box", "string");
const LICENSE = icon("license", "number");
const README = icon("book", "heading");
const GIT = icon("git", "comment");
const CONTAINER = icon("container", "link");

/** Whole names, in lower case. */
const NAMES: Readonly<Record<string, FileIconSpec>> = {
  "package.json": PACKAGE,
  "cargo.toml": PACKAGE,
  "pyproject.toml": PACKAGE,
  "go.mod": PACKAGE,
  "pom.xml": PACKAGE,
  "composer.json": PACKAGE,
  gemfile: PACKAGE,
  "requirements.txt": PACKAGE,
  "package-lock.json": LOCK,
  "npm-shrinkwrap.json": LOCK,
  "yarn.lock": LOCK,
  "pnpm-lock.yaml": LOCK,
  "cargo.lock": LOCK,
  "poetry.lock": LOCK,
  "uv.lock": LOCK,
  "composer.lock": LOCK,
  "gemfile.lock": LOCK,
  "go.sum": LOCK,
  ".gitignore": GIT,
  ".gitattributes": GIT,
  ".gitmodules": GIT,
  ".gitkeep": GIT,
  ".dockerignore": CONTAINER,
  "docker-compose.yml": CONTAINER,
  "docker-compose.yaml": CONTAINER,
  "compose.yml": CONTAINER,
  "compose.yaml": CONTAINER,
  ".editorconfig": CONFIG,
  ".npmrc": CONFIG,
  ".prettierrc": CONFIG,
  ".prettierignore": CONFIG,
  "tsconfig.json": CONFIG,
};

/** Any ending, as the stage of a container file: Dockerfile.dev. */
const CONTAINER_NAME = /^(dockerfile|containerfile)(\..*)?$/i;

/** Names with an ending that is not source code: LICENSE, LICENSE-MIT, README.it.md, README.es. */
const STEMS: ReadonlyArray<readonly [RegExp, FileIconSpec]> = [
  [/^(licen[cs]e|copying|notice)([.-].*)?$/i, LICENSE],
  [/^readme(\..*)?$/i, README],
  [/^\.env(\..*)?$/i, icon("key", "number")],
];

/** Languages people speak whose code is also an extension of source code: README.es, README.sv. */
const TRANSLATED = /^readme\.(as|be|cs|cy|el|es|hy|kk|mk|ml|ms|ne|nl|pl|ru|sk|sl|sv|sw|ur)$/i;

/** Languages by their id in the registry. */
const LANGUAGES: Readonly<Record<string, FileIconSpec>> = {
  javascript: letters("JS", "function"),
  jsx: letters("JS", "function"),
  typescript: letters("TS", "keyword"),
  tsx: letters("TS", "keyword"),
  python: letters("Py", "type"),
  rust: letters("Rs", "string"),
  go: letters("Go", "link"),
  java: letters("Ja", "number"),
  kotlin: letters("Kt", "control"),
  c: letters("C", "keyword"),
  cpp: letters("C+", "keyword"),
  csharp: letters("C#", "control"),
  "objective-c": letters("OC", "keyword"),
  swift: letters("Sw", "string"),
  ruby: letters("Rb", "invalid"),
  php: letters("Ph", "control"),
  perl: letters("Pl", "type"),
  lua: letters("Lu", "keyword"),
  r: letters("R", "link"),
  dart: letters("Da", "link"),
  scala: letters("Sc", "invalid"),
  groovy: letters("Gr", "type"),
  elixir: letters("Ex", "control"),
  haskell: letters("Hs", "control"),
  vue: letters("V", "type"),
  svelte: letters("S", "tag"),
  html: icon("markup", "tag"),
  xml: icon("markup", "attribute"),
  svg: icon("image", "tag"),
  css: icon("style", "property"),
  scss: icon("style", "property"),
  sass: icon("style", "property"),
  less: icon("style", "property"),
  json: icon("braces", "property"),
  "json-with-comments": icon("braces", "property"),
  json5: icon("braces", "property"),
  yaml: CONFIG,
  toml: CONFIG,
  ini: CONFIG,
  "java-properties": CONFIG,
  markdown: icon("markdown", "heading"),
  mdx: icon("markdown", "heading"),
  sql: icon("table", "type"),
  csv: icon("table", "number"),
  tsv: icon("table", "number"),
  shell: icon("terminal", "string"),
  batchfile: icon("terminal", "string"),
  powershell: icon("terminal", "keyword"),
  makefile: CONFIG,
  cmake: CONFIG,
  dockerfile: CONTAINER,
  dotenv: icon("key", "number"),
  "git-attributes": GIT,
  "git-config": GIT,
  "ignore-list": GIT,
  "jupyter-notebook": icon("book", "string"),
  text: icon("text", "comment"),
};

const byExtension = (spec: FileIconSpec, extensions: string) =>
  extensions.split(" ").map((e) => [e, spec] as const);

/** Extensions of files that are not source text. */
const EXTENSIONS: ReadonlyMap<string, FileIconSpec> = new Map([
  ...byExtension(
    icon("image", "control"),
    "png jpg jpeg gif webp avif bmp ico icns tif tiff heic psd",
  ),
  ...byExtension(icon("archive", "number"), "zip tar gz tgz bz2 xz zst 7z rar jar war deb rpm"),
  ...byExtension(icon("font", "invalid"), "ttf otf woff woff2 eot"),
  ...byExtension(icon("media", "control"), "mp3 wav ogg flac m4a mp4 mkv webm mov avi"),
  ...byExtension(icon("book", "invalid"), "pdf epub"),
  ...byExtension(icon("text", "keyword"), "doc docx odt rtf"),
  ...byExtension(icon("table", "string"), "xls xlsx ods db sqlite sqlite3"),
  ...byExtension(
    icon("binary", "comment"),
    "exe dll so dylib bin o a class pyc wasm msi dmg appimage iso",
  ),
  ...byExtension(icon("key", "number"), "pem crt cer p12 pfx pub"),
  ...byExtension(icon("text", "comment"), "log txt"),
  ...byExtension(LOCK, "lock"),
]);

/** The icon of a language, for names that say nothing else. */
function languageIcon(id: string): FileIconSpec | null {
  const known = LANGUAGES[id];
  if (known) return known;
  const info = detectLanguage({ override: id }).language;
  if (info.id !== id) return null;
  if (info.type === "markup") return icon("markup", "tag");
  if (info.type === "prose") return icon("text", "text");
  if (info.type === "data") return icon("braces", "property");
  return icon("code", "function");
}

/** Whether the ending says source code: License.java, readme.sh. */
function isSource(name: string): boolean {
  const found = detectLanguage({ path: name });
  if (found.by === "plain" || found.by === "filename") return false;
  const { id, type } = found.language;
  const shape = languageIcon(id)?.shape;
  return type === "programming" || shape === "letters" || shape === "style" || id === "sql";
}

function special(name: string): FileIconSpec | null {
  const lower = name.toLowerCase();
  if (Object.hasOwn(NAMES, lower)) return NAMES[lower]!;
  if (CONTAINER_NAME.test(name)) return CONTAINER;
  const stem = STEMS.find(([pattern]) => pattern.test(name))?.[1];
  return stem && (TRANSLATED.test(name) || !isSource(name)) ? stem : null;
}

function byName(name: string): FileIconSpec {
  const dot = name.lastIndexOf(".");
  const extension = dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
  const found = detectLanguage({ path: name });
  const language = found.by === "plain" ? null : languageIcon(found.language.id);
  // A whole name the registry knows (CMakeLists.txt) says more than its extension, which says
  // more than a language found by it (id_rsa.pub). A lock file is one whatever it is written in.
  if (language && found.by === "filename" && extension !== "lock") return language;
  return EXTENSIONS.get(extension) ?? language ?? PLAIN;
}

/** Names already seen; emptied when it grows, so that a long session stays small. */
const seen = new Map<string, { icon: FileIconSpec; fixed: boolean }>();
const SEEN_LIMIT = 5000;

/**
 * The icon of a file. `language` is the one its document has, when it is open: it may come from
 * the text or from the user's choice.
 */
export function fileIcon(path: string, language?: string): FileIconSpec {
  const name = baseName(path);
  let spec = seen.get(name);
  if (!spec) {
    if (seen.size >= SEEN_LIMIT) seen.clear();
    const fixed = special(name);
    spec = { icon: fixed ?? byName(name), fixed: fixed !== null };
    seen.set(name, spec);
  }
  if (spec.fixed) return spec.icon;
  const chosen = associations.lookup(path);
  if (chosen && (language === undefined || language === chosen))
    return languageIcon(chosen) ?? spec.icon;
  // The language the name gives adds nothing; another comes from the text or the user's choice.
  if (language === undefined || language === detectLanguage({ path: name }).language.id)
    return spec.icon;
  return languageIcon(language) ?? spec.icon;
}

const folders = (mark: Mark | undefined, category: FileCategory, names: string) =>
  names.split(" ").map((name) => [name, { mark, category }] as const);

const FOLDERS: ReadonlyMap<string, { mark: Mark | undefined; category: FileCategory }> = new Map([
  ...folders("code", "function", "src source lib app packages crates"),
  ...folders("check", "string", "test tests __tests__ spec specs e2e"),
  ...folders("text", "heading", "docs doc documentation"),
  ...folders("git", "comment", ".git .github .gitlab"),
  ...folders("box", "comment", "node_modules vendor .venv venv __pycache__"),
  ...folders("gear", "comment", "dist build out target .cache coverage"),
  ...folders("image", "control", "assets images img icons public static media"),
  ...folders("gear", "attribute", "config conf settings scripts .vscode .idea"),
]);

/** The icon of a folder. */
export function folderIcon(path: string, open: boolean): FileIconSpec {
  const kind = FOLDERS.get(baseName(path).toLowerCase());
  return { shape: "folder", category: kind?.category ?? "type", mark: kind?.mark, open };
}
