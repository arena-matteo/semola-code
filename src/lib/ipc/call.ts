// The one place that calls the gateway (ADR-0002, docs/ARCHITECTURE.md §Gateway). `call` is
// checked against the generated command table (generated/commands.ts): a wrong command name,
// argument or result type is a type error.
import { invoke } from "@tauri-apps/api/core";
import type { CommandName, Commands } from "./generated/commands";

/** The arguments of a command: none for a command that takes none. */
export type ArgsOf<K extends CommandName> =
  Commands[K]["args"] extends Record<string, never> ? [] : [Commands[K]["args"]];

/** Calls a command of the gateway with its arguments; resolves to its result. */
export function call<K extends CommandName>(
  name: K,
  ...args: ArgsOf<K>
): Promise<Commands[K]["result"]> {
  return args.length === 0
    ? invoke<Commands[K]["result"]>(name)
    : invoke<Commands[K]["result"]>(name, args[0]);
}
