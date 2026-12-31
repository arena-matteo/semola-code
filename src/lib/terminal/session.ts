// One terminal on screen and its shell (m1-terminal-panel, THINK decision 2). No DOM: the view
// passes a `Screen` (xterm) and the session talks to Rust through the IPC client. Output is
// written to the screen and acknowledged once written (flow control); when the shell ends, a
// line says so and the next key starts a new shell in the same folder (owner's decision).
import { logEvent } from "../log";
import {
  spawnTerminal,
  type SpawnOptions,
  type TerminalEvent,
  type TerminalHandle,
} from "../ipc/terminal";

export interface Screen {
  /** Writes `data`; calls `done` once it is on the screen. */
  write(data: string, done?: () => void): void;
  readonly cols: number;
  readonly rows: number;
}

export type Spawn = (
  options: SpawnOptions,
  onEvent: (event: TerminalEvent) => void,
) => Promise<TerminalHandle>;

export interface SessionOptions {
  /** The working folder (a workspace folder); none for the home folder. */
  cwd?: string;
  /** The line shown when the shell ends. */
  exited: (code: number) => string;
  spawn?: Spawn;
  log?: typeof logEvent;
  /** Once per shell, when it runs and has shown its first output (the e2e line waits for it). */
  ready?: () => void;
  /** The shell has ended (or could not start), or a new one is starting (CR-001). */
  ended?: (ended: boolean) => void;
}

export type SessionState = "idle" | "starting" | "running" | "exited" | "disposed";

export class TerminalSession {
  private handle: TerminalHandle | null = null;
  private current: SessionState = "idle";
  private readonly spawn: Spawn;
  private readonly log: typeof logEvent;
  private starts = 0;
  /** Input that came while the shell was starting: sent, in order, once it runs (CR-003). */
  private waiting = "";
  /** The end line is on the screen, so xterm has read all of the ended shell's output. */
  private settled = true;

  constructor(
    private readonly screen: Screen,
    private readonly options: SessionOptions,
  ) {
    this.spawn = options.spawn ?? spawnTerminal;
    this.log = options.log ?? logEvent;
  }

  get state(): SessionState {
    return this.current;
  }

  /** Read through a call: the view may dispose the session while a spawn is awaited. */
  private disposed(): boolean {
    return this.current === "disposed";
  }

  get id(): string | null {
    return this.handle?.id ?? null;
  }

  /** Starts the shell (does nothing while one is starting or running). */
  async start(): Promise<void> {
    if (this.current === "starting" || this.current === "running" || this.current === "disposed")
      return;
    const restart = this.starts > 0;
    const run = ++this.starts;
    this.current = "starting";
    this.waiting = "";
    this.options.ended?.(false);
    // Rust may send output (even the end) before the spawn call returns: what is written
    // meanwhile is acknowledged once the handle is known.
    const early: string[] = [];
    let ended = false;
    let output = false;
    let announced = false;
    const announce = () => {
      if (announced || !output || this.current !== "running" || run !== this.starts) return;
      announced = true;
      this.options.ready?.();
    };
    let handle: TerminalHandle | null = null;
    const cwd = this.options.cwd;
    const { cols, rows } = this.screen;
    const onEvent = (event: TerminalEvent) => {
      if (this.current === "disposed" || run !== this.starts) return;
      if (event.kind === "data") {
        this.screen.write(event.data, () => {
          if (handle) void handle.ack(event.data).catch(() => undefined);
          else early.push(event.data);
          output = true;
          announce();
        });
        return;
      }
      ended = true;
      this.handle = null;
      this.current = "exited";
      this.options.ended?.(true);
      this.settled = false;
      this.screen.write(`\r\n\x1b[2m${this.options.exited(event.code)}\x1b[0m\r\n`, () => {
        this.settled = true;
      });
    };
    try {
      handle = await this.spawn({ ...(cwd === undefined ? {} : { cwd }), cols, rows }, onEvent);
    } catch (e) {
      if (this.disposed()) return;
      this.current = "exited";
      this.options.ended?.(true);
      const message = (e as { message?: string } | null)?.message ?? String(e);
      this.screen.write(`\r\n${message}\r\n`);
      return;
    }
    const spawned = handle;
    if (this.disposed()) {
      void spawned.kill().catch(() => undefined);
      return;
    }
    for (const data of early.splice(0)) void spawned.ack(data).catch(() => undefined);
    void this.log(restart ? "terminal.restart" : "terminal.open", {
      id: spawned.id,
      cwd: cwd === undefined ? "home" : "root",
    });
    if (ended) return;
    this.handle = spawned;
    this.current = "running";
    // What came meanwhile, before `ready` types anything. It may hold xterm's answer to a
    // question of the shell: the Windows console shows nothing until it knows the cursor's place.
    if (this.screen.cols !== cols || this.screen.rows !== rows)
      this.resize(this.screen.cols, this.screen.rows);
    if (this.waiting) this.input(this.waiting);
    this.waiting = "";
    announce();
  }

  /** Typed input, a paste or an answer of xterm: to the shell, once it runs; after the end any
   * key starts a new one. */
  input(data: string): void {
    if (this.current === "exited") {
      // Until then it may be xterm's answer to the ended shell, not a key.
      if (this.settled) void this.start();
      return;
    }
    if (this.current === "starting") {
      this.waiting += data;
      return;
    }
    if (this.current !== "running" || !this.handle) return;
    void this.handle.write(data).catch(() => undefined);
  }

  /** The screen's new size in cells (while the shell starts, `start` looks at it by itself). */
  resize(cols: number, rows: number): void {
    if (this.current !== "running" || !this.handle) return;
    void this.handle.resize(cols, rows).catch(() => undefined);
  }

  /** Ends the shell; the end line follows and a key starts a new one. */
  async kill(): Promise<void> {
    if (this.current !== "running" || !this.handle) return;
    await this.handle.kill().catch(() => undefined);
  }

  /** The view is gone: the shell ends and nothing more is written. */
  dispose(): void {
    const handle = this.handle;
    this.current = "disposed";
    this.handle = null;
    if (handle) void handle.kill().catch(() => undefined);
  }
}
