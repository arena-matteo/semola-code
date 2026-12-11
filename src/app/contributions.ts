// The shell merges every module's contribution (A4, ADR-0002) and installs it in the platform.
// main.ts imports this file before mounting the app, and the Vitest setup file before each test
// file, so the catalog, keymap, settings schema and texts are in place before anything reads them.
import { installContributions, type Contribution } from "../lib/contributions";
import { editor } from "../lib/editor/contributions";
import { workspace } from "../lib/workspace/contributions";
import { workbench } from "./contributions/workbench";

/**
 * Every contribution, in merge order (the order of the palette, the keymap and the settings).
 * A feature's contribution holds what only its own files use (A4, THINK decision 3): the
 * commands, keys and settings are used by the shell's views and handlers, so they stay in the
 * shell's; explorer and statusbar have nothing of their own yet.
 */
export const CONTRIBUTIONS: readonly Contribution[] = [workbench, editor, workspace];

export const MERGED = installContributions(CONTRIBUTIONS);
