// A click outside a dialog closes it and leaves the focus where the dialog gave it back
// (m1-text-conversions, F7 of the review): the browser would move it to the body after the press.
import { afterEach, expect, it, vi } from "vitest";
import { flushSync, mount, unmount, type Component } from "svelte";
import CommandPalette from "./CommandPalette.svelte";
import InputBox from "./InputBox.svelte";
import QuestionDialog from "./QuestionDialog.svelte";
import QuickPick from "./QuickPick.svelte";
import ZenityPrompt from "./ZenityPrompt.svelte";
import ContextMenu from "../lib/ui/ContextMenu.svelte";
import { createCommandRegistry } from "../lib/commands/registry";

let app: Record<string, unknown> | null = null;

afterEach(async () => {
  if (app) await unmount(app);
  app = null;
  document.body.innerHTML = "";
});

const closed = vi.fn();
const commands = createCommandRegistry(() => undefined);
const buttons = [{ id: "cancel", label: "Cancel" }];

it.each<[string, unknown, Record<string, unknown>]>([
  ["CommandPalette", CommandPalette, { commands, bindings: [], mac: false, onclose: closed }],
  ["InputBox", InputBox, { label: "l", prompt: "p", oncancel: closed }],
  [
    "QuestionDialog",
    QuestionDialog,
    { title: "t", message: "m", buttons, cancelId: "cancel", onanswer: closed },
  ],
  ["QuickPick", QuickPick, { title: "t", items: [], oncancel: closed }],
  ["ZenityPrompt", ZenityPrompt, { actions: {}, onclose: closed }],
  ["ContextMenu", ContextMenu, { label: "l", items: [], x: 0, y: 0, onclose: closed }],
])("%s: a press outside closes it and does not move the focus", (_name, component, props) => {
  closed.mockClear();
  app = mount(component as Component<Record<string, unknown>>, { target: document.body, props });
  flushSync();
  const press = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
  document.querySelector(".backdrop")!.dispatchEvent(press);
  expect(closed).toHaveBeenCalledOnce();
  expect(press.defaultPrevented).toBe(true);
});
