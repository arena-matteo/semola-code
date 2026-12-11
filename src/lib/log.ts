// Activity log from the front end (docs/ROADMAP.md D13). Every message goes through the Rust
// side, which redacts it, caps content at 1 MB and writes it to <data>/logs/. Components use
// these functions, never @tauri-apps/plugin-log directly. Logging never throws: a failed log
// call must not break the UI.
import { invoke } from "@tauri-apps/api/core";
import { error as logError, info as logInfo, warn as logWarn } from "@tauri-apps/plugin-log";
import type { Commands } from "./ipc/generated/commands";
import type { ContentKind } from "./ipc/types";

/** What a content event holds (Rust `ContentKind`, generated). */
export type { ContentKind };

export type EventLevel = "info" | "warn" | "error";

export type EventFields = Record<string, unknown>;

const writers = { info: logInfo, warn: logWarn, error: logError } as const;

/** `name`, then the fields as one JSON object when there are any (same shape as Rust events). */
export function formatEvent(name: string, fields?: EventFields): string {
  if (!fields || Object.keys(fields).length === 0) return name;
  return `${name} ${JSON.stringify(fields)}`;
}

/** Writes an event, such as `editor.open {"path": ...}`. */
export async function logEvent(
  name: string,
  fields?: EventFields,
  level: EventLevel = "info",
): Promise<void> {
  try {
    await writers[level](formatEvent(name, fields));
  } catch {
    // Logging must never break the UI.
  }
}

/** Writes a content event (file text, an edit, the clipboard); redacted and capped in Rust. */
export async function logContent(kind: ContentKind, source: string, text: string): Promise<void> {
  try {
    // Still a direct call until A4 moves the log client into lib/ipc (docs/ARCHITECTURE.md
    // baseline); its arguments are checked against the generated command table.
    const args: Commands["log_content"]["args"] = { kind, source, text };
    await invoke("log_content", args);
  } catch {
    // Logging must never break the UI.
  }
}

function describeReason(reason: unknown): EventFields {
  if (reason instanceof Error) {
    return { message: reason.message, stack: reason.stack };
  }
  return {
    message: typeof reason === "string" ? reason : (JSON.stringify(reason) ?? String(reason)),
  };
}

/**
 * Logs uncaught errors and unhandled promise rejections as `error.frontend` events.
 * Returns a function that removes the listeners.
 */
export function installErrorCapture(target: Window = window): () => void {
  const onError = (event: Event) => {
    const e = event as ErrorEvent;
    void logEvent(
      "error.frontend",
      {
        kind: "error",
        message: e.message,
        source: e.filename,
        line: e.lineno,
        column: e.colno,
        stack: e.error instanceof Error ? e.error.stack : undefined,
      },
      "error",
    );
  };
  const onRejection = (event: Event) => {
    const reason = (event as PromiseRejectionEvent).reason;
    void logEvent(
      "error.frontend",
      { kind: "unhandledrejection", ...describeReason(reason) },
      "error",
    );
  };
  target.addEventListener("error", onError);
  target.addEventListener("unhandledrejection", onRejection);
  return () => {
    target.removeEventListener("error", onError);
    target.removeEventListener("unhandledrejection", onRejection);
  };
}
