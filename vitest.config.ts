import { defineConfig, mergeConfig } from "vitest/config";
import viteConfig from "./vite.config.ts";

// Unit tests reuse the Vite config (Svelte plugin) and run in a simulated DOM.
// The "browser" condition makes Svelte resolve to its client build, so components can be
// mounted in tests (the default node resolution picks the server build, without mount()).
export default mergeConfig(
  viteConfig,
  defineConfig({
    resolve: { conditions: ["browser"] },
    test: {
      environment: "jsdom",
      include: ["src/**/*.test.ts"],
      // Installs the modules' contributions (A4), as main.ts does before mounting.
      setupFiles: ["src/app/test-setup.ts"],
    },
  }),
);
