// Guard (m1-i18n-foundation): user-facing text in .svelte files must come from t(). Markup text
// and the text of aria-label, title, placeholder and alt attributes may not contain a letter
// outside a {...} expression. Text without letters (punctuation, symbols such as ●) passes.
import { describe, expect, it } from "vitest";
import { parse } from "svelte/compiler";

const TEXT_ATTRIBUTES = new Set([
  "aria-label",
  "aria-description",
  "aria-placeholder",
  "aria-roledescription",
  "aria-valuetext",
  "title",
  "placeholder",
  "alt",
]);
const LETTER = /\p{L}/u;

type Node = { type?: string; [key: string]: unknown };

/** Hard-coded user-facing text in one Svelte component, as "<where>: <text>" lines. */
export function hardcodedText(source: string): string[] {
  const found: string[] = [];
  const walk = (value: unknown): void => {
    if (Array.isArray(value)) return value.forEach(walk);
    if (!value || typeof value !== "object") return;
    const node = value as Node;
    if (node.type === "Text" && typeof node.data === "string" && LETTER.test(node.data)) {
      found.push(`text: ${node.data.trim()}`);
    }
    for (const [key, child] of Object.entries(node)) {
      if (key === "attributes" && Array.isArray(child)) {
        for (const attr of child as Node[]) {
          if (attr.type !== "Attribute") continue;
          const name = String(attr.name);
          const parts = Array.isArray(attr.value) ? (attr.value as Node[]) : [];
          for (const part of parts) {
            if (
              TEXT_ATTRIBUTES.has(name) &&
              part.type === "Text" &&
              LETTER.test(String(part.data))
            ) {
              found.push(`${name}: ${String(part.data).trim()}`);
            }
          }
        }
      } else if (key !== "expression" && key !== "metadata") {
        walk(child);
      }
    }
  };
  walk(parse(source, { modern: true }).fragment);
  return found;
}

const components = import.meta.glob<string>("/src/**/*.svelte", {
  query: "?raw",
  import: "default",
  eager: true,
});

describe("hard-coded strings", () => {
  it("finds text and text attributes outside t(), and nothing else", () => {
    const sample = `
      <script>let n = "script text is not markup";</script>
      <div class="Some-Class" role="tab" data-x="ok" title="Hard title">Hello</div>
      <p aria-label={t("a")}>{t("b")} — ● {count}</p>
      <img alt="logo" src="x.png" />
      {#if x}<span>Shown</span>{:else}<span>{t("c")}</span>{/if}
      <style>p { color: red; }</style>`;
    expect(hardcodedText(sample)).toEqual([
      "title: Hard title",
      "text: Hello",
      "alt: logo",
      "text: Shown",
    ]);
  });

  it("are absent from every component", () => {
    expect(Object.keys(components).length).toBeGreaterThan(5);
    const offenders = Object.entries(components).flatMap(([file, source]) =>
      hardcodedText(source).map((line) => `${file} ${line}`),
    );
    expect(offenders).toEqual([]);
  });
});
