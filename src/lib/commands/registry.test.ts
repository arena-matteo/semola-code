import { describe, expect, it, vi } from "vitest";
import { createCommandRegistry, type Command } from "./registry";

const command = (id: string, over: Partial<Command> = {}): Command => ({
  id,
  title: `command.${id}`,
  category: "command.category.view",
  run: vi.fn(),
  ...over,
});

describe("command registry", () => {
  it("registers, lists in order, refuses duplicate ids and unregisters", () => {
    const registry = createCommandRegistry(() => undefined);
    const stopA = registry.register(command("a"));
    registry.register(command("b"));
    expect(registry.list().map((c) => c.id)).toEqual(["a", "b"]);
    expect(() => registry.register(command("a"))).toThrow("command already registered: a");
    stopA();
    expect(registry.get("a")).toBeUndefined();
    registry.register(command("a"));
    expect(registry.list().map((c) => c.id)).toEqual(["b", "a"]);
  });

  it("runs an enabled command with its source and logs it", async () => {
    const log = vi.fn();
    const registry = createCommandRegistry(log);
    const a = command("a");
    registry.register(a);
    await expect(registry.run("a", "palette")).resolves.toBe(true);
    expect(a.run).toHaveBeenCalledWith("palette");
    expect(log).toHaveBeenCalledWith("command.run", { id: "a", source: "palette" });
  });

  it("does not run unknown or disabled commands", async () => {
    const log = vi.fn();
    const registry = createCommandRegistry(log);
    let on = false;
    const a = command("a", { when: () => on });
    registry.register(a);
    registry.register(
      command("broken", {
        when: () => {
          throw new Error("x");
        },
      }),
    );
    expect(registry.enabled("a")).toBe(false);
    expect(registry.enabled("broken")).toBe(false);
    expect(registry.enabled("missing")).toBe(false);
    await expect(registry.run("a", "keyboard")).resolves.toBe(false);
    await expect(registry.run("missing", "keyboard")).resolves.toBe(false);
    expect(a.run).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
    on = true;
    await expect(registry.run("a", "keyboard")).resolves.toBe(true);
  });

  it("logs a failing command as an error and returns false", async () => {
    const log = vi.fn();
    const registry = createCommandRegistry(log);
    registry.register(
      command("a", {
        run: async () => {
          throw new Error("boom");
        },
      }),
    );
    await expect(registry.run("a", "button")).resolves.toBe(false);
    expect(log).toHaveBeenCalledWith("command.error", { id: "a", message: "boom" }, "error");
  });

  it("remembers the commands run in this session, most recent first, each once", async () => {
    const registry = createCommandRegistry(() => undefined);
    for (const id of ["a", "b", "c"]) registry.register(command(id));
    expect(registry.recent()).toEqual([]);
    for (const id of ["a", "b", "a", "c"]) await registry.run(id, "palette");
    expect(registry.recent()).toEqual(["c", "a", "b"]);
    const copy = registry.recent();
    copy.pop();
    expect(registry.recent()).toHaveLength(3);
    // Each new registry (each app start) begins empty.
    expect(createCommandRegistry(() => undefined).recent()).toEqual([]);
  });
});
