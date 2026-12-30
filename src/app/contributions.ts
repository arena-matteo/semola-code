// The shell merges every module's contribution (A4, ADR-0002) and installs it in the platform.
// main.ts imports this file before mounting the app, and the Vitest setup file before each test
// file, so the catalog, keymap, settings schema and texts are in place before anything reads them.
import { installContributions, type Contribution } from "../lib/contributions";
import { editor } from "../lib/editor/contributions";
import { workspace } from "../lib/workspace/contributions";
import { explorer } from "../lib/explorer/contributions";
import { statusbar } from "../lib/statusbar/contributions";
import { terminal } from "../lib/terminal/contributions";
import { outline } from "../lib/outline/contributions";
import { epoch } from "../lib/epoch/contributions";
import { workbench } from "./contributions/workbench";

/**
 * Every contribution, in merge order. A feature's contribution holds what only its own files
 * use: its views' texts, and its commands, keys and settings (feature-views). The order decides
 * the Settings tab's order; the palette sorts commands by label.
 */
export const CONTRIBUTIONS: readonly Contribution[] = [
  workbench,
  editor,
  workspace,
  explorer,
  statusbar,
  terminal,
  outline,
  epoch,
];

export const MERGED = installContributions(CONTRIBUTIONS);
