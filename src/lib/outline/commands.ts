// The outline's commands (m1-outline-json-xml, THINK decision 4), declared by the feature: the
// shell passes a context with the section and the mounted view.
import type { CommandHandlers } from "../commands/registry";

export interface OutlineContext {
  /** Shows the Explorer view with the Outline section open and moves the keyboard to its tree. */
  focusOutline(): void;
  /** The mounted view, while the section is open. */
  view(): { collapseAll(): void } | null;
  followCursor(): boolean;
  /** Saves outline.followCursor. */
  setFollowCursor(on: boolean): void;
}

export function outlineCommands(ctx: OutlineContext): CommandHandlers {
  return {
    "outline.focus": { run: () => ctx.focusOutline() },
    "outline.collapse": { run: () => ctx.view()?.collapseAll(), when: () => ctx.view() !== null },
    "outline.toggleFollowCursor": { run: () => ctx.setFollowCursor(!ctx.followCursor()) },
  };
}
