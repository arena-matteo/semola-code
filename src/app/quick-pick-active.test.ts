// QuickPick tells the caller its active row (m1-themes, THINK decision 5: the theme preview).
import { afterEach, describe, expect, it, vi } from "vitest";
import { flushSync, mount, unmount } from "svelte";
import QuickPick from "./QuickPick.svelte";

let app: ReturnType<typeof mount> | null = null;
afterEach(() => {
  if (app) unmount(app);
  app = null;
  document.body.innerHTML = "";
});

describe("QuickPick onactive", () => {
  it("reports the active row at open, on arrow keys and when filtering", () => {
    const onactive = vi.fn();
    app = mount(QuickPick, {
      target: document.body,
      props: {
        title: "Pick",
        items: [
          { id: "a", label: "Alpha" },
          { id: "b", label: "Beta" },
          { id: "c", label: "Gamma" },
        ],
        activeId: "b",
        onpick: () => undefined,
        oncancel: () => undefined,
        onactive,
      },
    });
    flushSync();
    expect(onactive).toHaveBeenLastCalledWith("b");
    const input = document.querySelector("input")!;
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    flushSync();
    expect(onactive).toHaveBeenLastCalledWith("c");
    input.value = "alp";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    flushSync();
    expect(onactive).toHaveBeenLastCalledWith("a");
  });

  it("works without onactive", () => {
    app = mount(QuickPick, {
      target: document.body,
      props: {
        title: "Pick",
        items: [{ id: "a", label: "Alpha" }],
        onpick: () => undefined,
        oncancel: () => undefined,
      },
    });
    flushSync();
    expect(document.querySelectorAll("li")).toHaveLength(1);
  });
});
