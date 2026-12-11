// The shell merges every module's contribution (A4, ADR-0002) and installs it in the platform.
// main.ts imports this file before mounting the app, and the Vitest setup file before each test
// file, so the catalog, keymap, settings schema and texts are in place before anything reads them.
import { installContributions, type Contribution } from "../lib/contributions";
import { workbench } from "./contributions/workbench";

/** Every contribution, in merge order (the order of the palette, the keymap and the settings). */
export const CONTRIBUTIONS: readonly Contribution[] = [workbench];

export const MERGED = installContributions(CONTRIBUTIONS);
