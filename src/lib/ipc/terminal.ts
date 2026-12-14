// The integrated terminal's back end (src-tauri/src/gateway/terminal.rs, m1-terminal-backend):
// Rust starts this system's default shell on a pseudo-terminal and sends its output on a Tauri
// Channel. The front end never chooses the program: only a working directory, which Rust accepts
// when it is a workspace folder (else the home folder).
//
// Flow control: Rust pauses a terminal with more than 100000 bytes of output not yet
// acknowledged, and resumes it at 10000. Call `ack(data)` once the text of a `data` event has
// been written to the screen.
import { Channel } from "@tauri-apps/api/core";
import { call } from "./call";
import type { TerminalEvent } from "./types";

export type { TerminalEvent };

/** A running terminal. */
export interface TerminalHandle {
  readonly id: string;
  /** Sends typed input. */
  write(data: string): Promise<void>;
  /** Sets the size in character cells. */
  resize(cols: number, rows: number): Promise<void>;
  /** Acknowledges the text of a `data` event once shown (counted in UTF-8 bytes, as Rust does). */
  ack(data: string): Promise<void>;
  /** Ends the program; an `exit` event still follows. */
  kill(): Promise<void>;
}

export interface SpawnOptions {
  /** A workspace folder; otherwise (or when refused) the terminal starts in the home folder. */
  cwd?: string;
  cols: number;
  rows: number;
}

const encoder = new TextEncoder();

/** The size of `text` in UTF-8 bytes. */
export function utf8Length(text: string): number {
  return encoder.encode(text).length;
}

/** Starts the default shell; `onEvent` receives its output, then `{ kind: "exit" }`. */
export async function spawnTerminal(
  options: SpawnOptions,
  onEvent: (event: TerminalEvent) => void,
): Promise<TerminalHandle> {
  const channel = new Channel<TerminalEvent>();
  channel.onmessage = onEvent;
  const id = await call("terminal_spawn", {
    ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
    cols: options.cols,
    rows: options.rows,
    onEvent: channel,
  });
  return {
    id,
    write: (data) => call("terminal_write", { id, data }),
    resize: (cols, rows) => call("terminal_resize", { id, cols, rows }),
    ack: (data) => call("terminal_ack", { id, bytes: utf8Length(data) }),
    kill: () => call("terminal_kill", { id }),
  };
}

/** Opens an `http` or `https` link in the system browser (Rust refuses any other). */
export function openUrl(url: string): Promise<void> {
  return call("open_url", { url });
}
