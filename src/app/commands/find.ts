// Find and replace (m1-editing-essentials, THINK decision 6). The box's state and its effects
// are the workbench's (one box for every tab, bound to the FindWidget); these are its commands.
import type { Handlers, WorkbenchContext } from "./context";
import { hasEditor } from "./context";

export type FindOption = "caseSensitive" | "wholeWord" | "regexp" | "preserveCase" | "inSelection";

/** The find box as the commands see it. */
export interface FindBox {
  isOpen(): boolean;
  /** Something is typed and the document can be changed. */
  canReplace(): boolean;
  readOnly(): boolean;
  open(replace: boolean): void;
  step(forward: boolean): void;
  replace(all: boolean): void;
  toggle(option: FindOption): void;
  close(): void;
}

export function findCommands(ctx: WorkbenchContext, find: FindBox): Handlers {
  const editing = () => hasEditor(ctx);
  return {
    "actions.find": { run: () => find.open(false), when: editing },
    "editor.action.startFindReplaceAction": { run: () => find.open(true), when: editing },
    "editor.action.nextMatchFindAction": { run: () => find.step(true), when: editing },
    "editor.action.previousMatchFindAction": { run: () => find.step(false), when: editing },
    "editor.action.replaceOne": { run: () => find.replace(false), when: find.canReplace },
    "editor.action.replaceAll": { run: () => find.replace(true), when: find.canReplace },
    toggleFindCaseSensitive: { run: () => find.toggle("caseSensitive"), when: find.isOpen },
    toggleFindWholeWord: { run: () => find.toggle("wholeWord"), when: find.isOpen },
    toggleFindRegex: { run: () => find.toggle("regexp"), when: find.isOpen },
    togglePreserveCase: {
      run: () => find.toggle("preserveCase"),
      when: () => find.isOpen() && !find.readOnly(),
    },
    toggleFindInSelection: { run: () => find.toggle("inSelection"), when: find.isOpen },
    closeFindWidget: { run: () => find.close(), when: find.isOpen },
  };
}
