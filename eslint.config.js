import js from "@eslint/js";
import ts from "typescript-eslint";
import svelte from "eslint-plugin-svelte";
import globals from "globals";

export default ts.config(
  {
    ignores: [
      "dist/",
      "node_modules/",
      "src-tauri/",
      ".venv/",
      "agent-workflow-docs/",
      "skills/",
      "src/lib/ipc/generated/",
    ],
  },
  js.configs.recommended,
  ...ts.configs.recommended,
  ...svelte.configs.recommended,
  {
    languageOptions: {
      globals: { ...globals.browser },
    },
  },
  {
    files: ["**/*.svelte", "**/*.svelte.ts"],
    languageOptions: {
      parserOptions: {
        parser: ts.parser,
        extraFileExtensions: [".svelte"],
      },
    },
  },
  {
    // Text never becomes HTML or code in the page (m1-page-limits, THINK decision 5).
    files: ["src/**"],
    rules: {
      "no-eval": "error",
      "no-implied-eval": "error",
      "no-new-func": "error",
      "svelte/no-at-html-tags": "error",
    },
  },
  {
    files: ["src/**"],
    ignores: ["**/*.test.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...[
          "MemberExpression[property.name=/^(inner|outer)HTML$/]",
          "MemberExpression[property.value=/^(inner|outer)HTML$/]",
          "MemberExpression[property.name=/^(insertAdjacentHTML|createContextualFragment|srcdoc)$/]",
          "MemberExpression[property.name=/^(setHTMLUnsafe|parseHTMLUnsafe)$/]",
          "CallExpression[callee.property.name='setAttribute'][arguments.0.value=/^(srcdoc|on)/i]",
          "SvelteShorthandAttribute[key.name=/^(innerHTML|srcdoc)$/i]",
          "CallExpression[callee.object.name='document'][callee.property.name=/^write(ln)?$/]",
          "SvelteAttribute[key.name=/^(innerHTML|srcdoc)$/i]",
          "SvelteDirective[kind='Binding'][key.name.name='innerHTML']",
        ].map((selector) => ({ selector, message: "Text never becomes HTML (m1-page-limits)." })),
      ],
    },
  },
  {
    files: ["*.config.js", "*.config.ts"],
    languageOptions: {
      globals: { ...globals.node },
    },
  },
);
