// Layout commands: the palette, the side bar, the panel and the views (m1-command-palette).
import type { CommandSource } from "../../lib/commands/registry";
import type { LayoutActions } from "../layout/actions";
import type { Handlers } from "./context";

export const SHOW_COMMANDS = "workbench.action.showCommands";

const via = (source: CommandSource) => (source === "palette" ? "palette" : "keyboard");

export function layoutCommands(actions: () => LayoutActions, openPalette: () => void): Handlers {
  return {
    [SHOW_COMMANDS]: { run: () => openPalette() },
    "workbench.action.toggleSidebarVisibility": {
      run: (source) => actions().toggle("sidebar", via(source)),
    },
    "workbench.action.togglePanel": { run: (source) => actions().toggle("panel", via(source)) },
    "workbench.view.explorer": { run: (source) => actions().showView("explorer", via(source)) },
    "workbench.view.search": { run: (source) => actions().showView("search", via(source)) },
  };
}
