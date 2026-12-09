// Large-file mode (m1-large-file-mode, THINK decisions 4 and 6). A large document is built from
// the chunks Rust reads, saved in chunks, and edited without the features that read the whole
// text. The `largeFile` facet tells every feature, now and later (highlighting, outline,
// autocomplete, minimap), that it should stay off. The app measures how long the main thread
// stalls while a file loads, and how long typing takes to reach the screen.
import { Facet, Text } from "@codemirror/state";
import { EditorView, ViewPlugin } from "@codemirror/view";
import { logEvent, type EventFields } from "../log";

/** True in a large document's editor. */
export const largeFile = Facet.define<boolean, boolean>({
  combine: (values) => values.some(Boolean),
});

/** Characters per chunk of a chunked save (about 4 MB of ASCII). */
export const SAVE_CHUNK = 4 * 1024 * 1024;

/** Characters indentation is detected from in a large document. */
export const SAMPLE_CHARS = 1024 * 1024;

/** `text` with a chunk of LF text added at its end (a chunk may end mid-line). */
export function appendChunk(text: Text, chunk: string): Text {
  if (chunk === "") return text;
  return text.append(Text.of(chunk.split("\n")));
}

/**
 * The text in pieces of about `size` UTF-16 units, never splitting a surrogate pair, so each
 * piece is valid text for a chunked save.
 */
export function* textChunks(text: Text, size = SAVE_CHUNK): Generator<string> {
  let from = 0;
  while (from < text.length) {
    let to = Math.min(text.length, from + size);
    if (to < text.length) {
      const last = text.sliceString(to - 1, to).charCodeAt(0);
      if (last >= 0xd800 && last <= 0xdbff) to--;
    }
    yield text.sliceString(from, to);
    from = to;
  }
}

/** Lets the browser paint and handle input between two pieces of work. */
export function yieldToUi(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/** "120.5 MB" (MB of 1024 × 1024 bytes, as the settings). */
export function formatSize(bytes: number): string {
  const mb = bytes / (1024 * 1024);
  return `${mb >= 100 ? Math.round(mb) : Math.round(mb * 10) / 10} MB`;
}

export interface StallMonitor {
  /** Stops it; the longest gap beyond the timer's interval, in ms. */
  stop(): number;
}

/**
 * Measures how long the main thread is busy: a timer asks to run every `interval` ms, and the
 * longest delay beyond that is the longest stall (input waits at most that long).
 */
export function startStallMonitor(
  interval = 16,
  now: () => number = () => performance.now(),
): StallMonitor {
  let last = now();
  let max = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tick = () => {
    const at = now();
    max = Math.max(max, at - last - interval);
    last = at;
    timer = setTimeout(tick, interval);
  };
  timer = setTimeout(tick, interval);
  return {
    stop() {
      clearTimeout(timer);
      tick();
      clearTimeout(timer);
      return Math.max(0, Math.round(max));
    },
  };
}

/** p95 of `samples` (nearest rank). */
export function percentile95(samples: readonly number[]): number {
  if (samples.length === 0) return 0;
  const sorted = [...samples].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1)]!;
}

/** Every `period` ms with typing, `editor.inputLatency {samples, maxMs, p95Ms}`. */
export const LATENCY_PERIOD = 5000;

/**
 * In a large document: from each key press to the next frame (when the edit is painted), the
 * delay is sampled; every 5 s with samples they are logged.
 */
export function inputLatency(
  log: (name: string, fields: EventFields) => unknown = logEvent,
  period = LATENCY_PERIOD,
) {
  return ViewPlugin.fromClass(
    class {
      samples: number[] = [];
      timer: ReturnType<typeof setTimeout> | undefined;
      flush = () => {
        this.timer = undefined;
        if (this.samples.length === 0) return;
        const samples = this.samples;
        this.samples = [];
        void log("editor.inputLatency", {
          samples: samples.length,
          maxMs: Math.round(Math.max(...samples)),
          p95Ms: Math.round(percentile95(samples)),
        });
      };
      record(ms: number) {
        this.samples.push(ms);
        this.timer ??= setTimeout(this.flush, period);
      }
      destroy() {
        clearTimeout(this.timer);
        this.flush();
      }
    },
    {
      eventHandlers: {
        keydown(this: { record(ms: number): void }) {
          const start = performance.now();
          requestAnimationFrame(() => this.record(performance.now() - start));
        },
      },
    },
  );
}

/** Extensions only a large document's editor has. */
export function largeExtensions() {
  return [
    largeFile.of(true),
    inputLatency(),
    EditorView.contentAttributes.of({ "data-large": "" }),
  ];
}
