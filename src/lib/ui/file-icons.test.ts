// The icon of files and folders by name (m1-file-icons, AC1).
import { mount, unmount } from "svelte";
import { afterEach, describe, expect, it } from "vitest";
import { associations, detectLanguage, languageById } from "../languages";
import { FILE_CATEGORIES } from "./file-colors";
import FileIcon from "./FileIcon.svelte";
import { fileIcon, folderIcon } from "./file-icons";

afterEach(() => associations.set({}));

describe("the icon of a file", () => {
  it.each([
    ["main.py", "letters", "Py"],
    ["main.rs", "letters", "Rs"],
    ["index.d.ts", "letters", "TS"],
    ["app.js", "letters", "JS"],
    ["Main.java", "letters", "Ja"],
    ["main.cpp", "letters", "C+"],
    ["App.svelte", "letters", "S"],
    ["App.vue", "letters", "V"],
    ["main.zig", "code", undefined],
    ["index.html", "markup", undefined],
    ["data.xml", "markup", undefined],
    ["style.css", "style", undefined],
    ["style.scss", "style", undefined],
    ["data.json", "braces", undefined],
    ["ci.yml", "gear", undefined],
    ["setup.ini", "gear", undefined],
    ["notes.md", "markdown", undefined],
    ["query.sql", "table", undefined],
    ["run.sh", "terminal", undefined],
    ["logo.svg", "image", undefined],
    ["photo.PNG", "image", undefined],
    ["backup.tar.gz", "archive", undefined],
    ["Inter.woff2", "font", undefined],
    ["song.mp3", "media", undefined],
    ["manual.pdf", "book", undefined],
    ["setup.exe", "binary", undefined],
    ["notes.txt", "text", undefined],
    ["app.log", "text", undefined],
    ["package.json", "box", undefined],
    ["Cargo.toml", "box", undefined],
    ["Cargo.lock", "lock", undefined],
    ["package-lock.json", "lock", undefined],
    ["other.lock", "lock", undefined],
    ["Dockerfile", "container", undefined],
    ["Dockerfile.dev", "container", undefined],
    ["LICENSE", "license", undefined],
    ["LICENSE-MIT", "license", undefined],
    ["README.it.md", "book", undefined],
    [".gitignore", "git", undefined],
    [".env.local", "key", undefined],
    ["unknown.zzz", "file", undefined],
    ["noextension", "file", undefined],
    ["constructor", "file", undefined],
  ])("%s: %s %s", (name, shape, letters) => {
    const icon = fileIcon(`/work/${name}`);
    expect([icon.shape, icon.letters]).toEqual([shape, letters]);
  });

  // The review of PR #87.
  it.each(["bin", "log", "lock", "db", "doc", "zip", "a", "o", ".zip"])(
    "%s: a name that is only an extension's letters is a plain file",
    (name) => expect(fileIcon(`/work/${name}`).shape).toBe("file"),
  );

  it.each([
    ["License.java", "Ja"],
    ["notice.ts", "TS"],
    ["license-checker.js", "JS"],
    ["notice-board.vue", "V"],
    ["readme.ts", "TS"],
    [".env.js", "JS"],
    ["LICENSE.cs", "C#"],
  ])("%s is source code: %s", (name, letters) => {
    expect(fileIcon(`/work/${name}`).letters).toBe(letters);
  });

  it.each([
    ["id_rsa.pub", "key"],
    ["notes.rtf", "text"],
    ["Pipfile.lock", "lock"],
    ["bun.lock", "lock"],
    ["deno.lock", "lock"],
    ["flake.lock", "lock"],
    ["pdm.lock", "lock"],
    ["LICENSE.txt", "license"],
    ["LICENSE-2.0", "license"],
    ["COPYING.LESSER", "license"],
    ["README.rst", "book"],
    ["README.es", "book"],
    ["README.pl", "book"],
    ["README.ru", "book"],
    ["Dockerfile.go", "container"],
    ["Dockerfile.py", "container"],
    ["CMakeLists.txt", "gear"],
    ["meson_options.txt", "code"],
    ["README.sv", "book"],
    ["README.cs", "book"],
    ["README.zh-CN", "book"],
    ["License.sol", "code"],
    ["license.hh", "letters"],
    ["notice.erl", "code"],
    ["notice.css", "style"],
    ["license-check.sh", "terminal"],
    ["notice.sql", "table"],
    ["readme.sh", "terminal"],
  ])("%s: %s, also when it is open", (name, shape) => {
    const path = `/work/${name}`;
    expect(fileIcon(path).shape).toBe(shape);
    expect(fileIcon(path, detectLanguage({ path }).language.id)).toEqual(fileIcon(path));
  });

  it("is the same on Windows paths", () => {
    expect(fileIcon("C:\\work\\main.py").letters).toBe("Py");
  });

  it("follows files.associations, at once", () => {
    expect(fileIcon("/work/page.tpl").letters).not.toBe("Ph");
    associations.set({ "*.tpl": "php", "/work/one.zzz": "python" });
    expect(fileIcon("/work/page.tpl").letters).toBe("Ph");
    expect(fileIcon("/work/one.zzz").letters).toBe("Py");
    expect(fileIcon("/other/one.zzz").shape).toBe("file");
  });

  it("an association with plain text shows, also when the file is open", () => {
    associations.set({ "*.zzz": "text" });
    expect(fileIcon("/work/one.zzz").shape).toBe("text");
    expect(fileIcon("/work/one.zzz", "text").shape).toBe("text");
  });

  it("takes the language of an open document, not for special names", () => {
    expect(fileIcon("Untitled-1", "python").letters).toBe("Py");
    expect(fileIcon("photo.png", "text").shape).toBe("image");
    expect(fileIcon("/work/package.json", "json").shape).toBe("box");
    expect(fileIcon("/work/main.py", "text").shape).toBe("text");
    expect(fileIcon("/work/unknown.zzz", "text").shape).toBe("file");
    associations.set({ "*.zzz": "python" });
    expect(fileIcon("/work/one.zzz", "rust").letters).toBe("Rs");
  });

  it("every language named in the table is in the registry", () => {
    for (const name of ["python", "cpp", "csharp", "json-with-comments", "ignore-list", "text"])
      expect(languageById(name), name).toBeDefined();
  });
});

describe("the icon of a folder", () => {
  it.each([
    ["src", "code"],
    ["Tests", "check"],
    ["docs", "text"],
    [".git", "git"],
    ["node_modules", "box"],
    ["dist", "gear"],
    ["assets", "image"],
    ["anything", undefined],
  ])("%s: %s", (name, mark) => {
    const closed = folderIcon(`/work/${name}`, false);
    expect([closed.shape, closed.mark, closed.open]).toEqual(["folder", mark, false]);
    expect(folderIcon(`/work/${name}`, true).open).toBe(true);
  });
});

describe("FileIcon", () => {
  const draw = (icon: ReturnType<typeof fileIcon>) => {
    const component = mount(FileIcon, { target: document.body, props: { icon } });
    const svg = document.querySelector(".file-icon")!;
    const result = { svg: svg.cloneNode(true) as HTMLElement };
    void unmount(component);
    document.body.innerHTML = "";
    return result.svg;
  };

  it("draws every icon in its category's color, hidden from screen readers", () => {
    const names = ["main.py", "a.html", "a.css", "a.json", "a.yml", "a.md", "a.sql", "a.sh"];
    names.push("a.png", "a.zip", "a.ttf", "a.mp3", "a.pdf", "a.exe", "a.txt", "a.zig");
    names.push("package.json", "x.lock", "Dockerfile", "LICENSE", ".gitignore", ".env", "a.zzz");
    for (const name of names) {
      const icon = fileIcon(name);
      expect(icon.category === "text" || icon.category in FILE_CATEGORIES, name).toBe(true);
      const svg = draw(icon);
      expect(svg.getAttribute("aria-hidden")).toBe("true");
      expect(svg.getAttribute("style"), name).toContain(`--file-${icon.category}`);
      const drawn = svg.querySelector("path")?.getAttribute("d") ?? svg.dataset.letters;
      expect(drawn, name).toBeTruthy();
      expect(svg.textContent!.trim()).toBe("");
    }
  });

  it("an open folder has another shape, without the mark", () => {
    const closed = draw(folderIcon("src", false));
    const open = draw(folderIcon("src", true));
    expect(closed.querySelectorAll("path")).toHaveLength(2);
    expect(open.querySelectorAll("path")).toHaveLength(1);
    expect(open.querySelector("path")!.getAttribute("d")).not.toBe(
      closed.querySelector("path")!.getAttribute("d"),
    );
  });
});
