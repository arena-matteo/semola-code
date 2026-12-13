<script lang="ts">
  // A color picker drawn by the app (m1-syntax-palettes, THINK decision 6): a native color input
  // would open the desktop's dialog in its own colors. A saturation/brightness square, a hue
  // slider, a hex field and the theme's syntax colors as shortcuts. Keyboard: arrows move the
  // focused control (Shift: by 10), Enter keeps the color, Esc gives the first color back.
  import { untrack } from "svelte";
  import { t } from "../lib/i18n";
  import { hexToHsv, hsvToHex, normalizeHex, type Hsv } from "../lib/ui/color";

  interface Props {
    /** The color shown first (`#rrggbb`). */
    value: string;
    /** Shortcuts: the active theme's syntax colors. */
    swatches?: readonly string[];
    label: string;
    /** Called while the color changes, for the live preview. */
    oninput?: (color: string) => void;
    /** Enter or a swatch: keep this color. */
    onpick: (color: string) => void;
    /** Esc or a click outside: the first color is given back. */
    oncancel: () => void;
  }
  let { value, swatches = [], label, oninput, onpick, oncancel }: Props = $props();

  const first = untrack(() => value);
  let hsv = $state<Hsv>(untrack(() => hexToHsv(value) ?? { h: 0, s: 0, v: 0 }));
  let hex = $state(untrack(() => value));
  let root: HTMLDivElement;
  const color = $derived(hsvToHex(hsv));

  function set(next: Hsv) {
    hsv = {
      h: Math.min(360, Math.max(0, next.h)),
      s: Math.min(1, Math.max(0, next.s)),
      v: Math.min(1, Math.max(0, next.v)),
    };
    hex = hsvToHex(hsv);
    oninput?.(hex);
  }

  function drag(event: PointerEvent, area: HTMLElement, apply: (x: number, y: number) => void) {
    const move = (e: PointerEvent) => {
      const r = area.getBoundingClientRect();
      apply(
        r.width ? (e.clientX - r.left) / r.width : 0,
        r.height ? (e.clientY - r.top) / r.height : 0,
      );
    };
    move(event);
    area.setPointerCapture?.(event.pointerId);
    area.onpointermove = move;
    area.onpointerup = () => (area.onpointermove = null);
  }

  function keys(event: KeyboardEvent, which: "square" | "hue") {
    const step = event.shiftKey ? 10 : 1;
    const d: Record<string, [number, number]> = {
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      ArrowUp: [0, 1],
      ArrowDown: [0, -1],
    };
    if (event.key === "Enter") {
      event.preventDefault();
      onpick(color);
      return;
    }
    const delta = d[event.key];
    if (!delta) return;
    event.preventDefault();
    if (which === "hue") set({ ...hsv, h: hsv.h + (delta[0] || delta[1]) * step });
    else set({ ...hsv, s: hsv.s + (delta[0] * step) / 100, v: hsv.v + (delta[1] * step) / 100 });
  }

  function typed(text: string) {
    hex = text;
    const ok = normalizeHex(text);
    if (ok) {
      hsv = hexToHsv(ok)!;
      oninput?.(ok);
    }
  }

  function onkeydown(event: KeyboardEvent) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      oninput?.(first);
      oncancel();
    }
  }

  $effect(() => {
    const outside = (event: PointerEvent) => {
      if (!root.contains(event.target as Node)) {
        oninput?.(first);
        oncancel();
      }
    };
    document.addEventListener("pointerdown", outside, true);
    root.querySelector<HTMLElement>(".square")?.focus();
    return () => document.removeEventListener("pointerdown", outside, true);
  });
</script>

<div class="picker" role="dialog" aria-label={label} bind:this={root} {onkeydown} tabindex="-1">
  <div
    class="square"
    role="slider"
    tabindex="0"
    aria-label={t("colorPicker.square")}
    aria-valuemin="0"
    aria-valuemax="100"
    aria-valuenow={Math.round(hsv.s * 100)}
    aria-valuetext={t("colorPicker.squareValue", {
      saturation: Math.round(hsv.s * 100),
      brightness: Math.round(hsv.v * 100),
    })}
    style:background-color={hsvToHex({ h: hsv.h, s: 1, v: 1 })}
    onpointerdown={(e) =>
      drag(e, e.currentTarget as HTMLElement, (x, y) => set({ ...hsv, s: x, v: 1 - y }))}
    onkeydown={(e) => keys(e, "square")}
  >
    <span class="thumb" style:left={`${hsv.s * 100}%`} style:top={`${(1 - hsv.v) * 100}%`}></span>
  </div>
  <div
    class="hue"
    role="slider"
    tabindex="0"
    aria-label={t("colorPicker.hue")}
    aria-valuemin="0"
    aria-valuemax="360"
    aria-valuenow={Math.round(hsv.h)}
    onpointerdown={(e) =>
      drag(e, e.currentTarget as HTMLElement, (x) => set({ ...hsv, h: x * 360 }))}
    onkeydown={(e) => keys(e, "hue")}
  >
    <span class="thumb" style:left={`${(hsv.h / 360) * 100}%`}></span>
  </div>
  <div class="row">
    <span class="preview" style:background-color={color} aria-hidden="true"></span>
    <input
      class="hex"
      type="text"
      spellcheck="false"
      aria-label={t("colorPicker.hex")}
      aria-invalid={normalizeHex(hex) ? undefined : "true"}
      value={hex}
      oninput={(e) => typed(e.currentTarget.value)}
      onkeydown={(e) => {
        if (e.key === "Enter" && normalizeHex(hex)) {
          e.preventDefault();
          onpick(normalizeHex(hex)!);
        }
      }}
    />
    <button type="button" class="ok" onclick={() => onpick(color)}>{t("colorPicker.ok")}</button>
  </div>
  {#if swatches.length}
    <div class="swatches" role="group" aria-label={t("colorPicker.swatches")}>
      {#each [...new Set(swatches)] as swatch (swatch)}
        <button
          type="button"
          class="swatch"
          style:background-color={swatch}
          title={swatch}
          aria-label={swatch}
          onclick={() => onpick(swatch)}
        ></button>
      {/each}
    </div>
  {/if}
</div>

<style>
  .picker {
    position: absolute;
    z-index: 30;
    width: 220px;
    padding: 10px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    border: 1px solid var(--wb-border);
    border-radius: 8px;
    background: var(--wb-panel-bg);
    color: var(--wb-panel-text);
    box-shadow: 0 6px 18px rgb(0 0 0 / 0.3);
    outline: none;
  }
  .square {
    position: relative;
    height: 140px;
    border-radius: 4px;
    background-image:
      linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, transparent);
    cursor: crosshair;
    touch-action: none;
  }
  .hue {
    position: relative;
    height: 12px;
    border-radius: 6px;
    background: linear-gradient(
      to right,
      #f00 0%,
      #ff0 17%,
      #0f0 33%,
      #0ff 50%,
      #00f 67%,
      #f0f 83%,
      #f00 100%
    );
    cursor: pointer;
    touch-action: none;
  }
  .thumb {
    position: absolute;
    width: 12px;
    height: 12px;
    margin: -6px 0 0 -6px;
    border: 2px solid #fff;
    border-radius: 50%;
    box-shadow: 0 0 0 1px rgb(0 0 0 / 0.6);
    pointer-events: none;
  }
  .hue .thumb {
    top: 50%;
  }
  .square:focus-visible,
  .hue:focus-visible,
  .hex:focus-visible,
  button:focus-visible {
    outline: 2px solid var(--wb-accent);
    outline-offset: 1px;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .preview {
    width: 22px;
    height: 22px;
    border-radius: 4px;
    border: 1px solid var(--wb-border);
    flex: none;
  }
  .hex {
    flex: 1;
    min-width: 0;
    padding: 3px 6px;
    border: 1px solid var(--wb-border);
    border-radius: 4px;
    background: var(--wb-tab-active-bg);
    color: var(--wb-tab-text);
    font: inherit;
    font-family: var(--wb-font-mono, monospace);
  }
  .hex[aria-invalid="true"] {
    border-color: var(--wb-warning-border);
  }
  button {
    font: inherit;
    border: 1px solid var(--wb-border);
    border-radius: 4px;
    background: var(--wb-tab-active-bg);
    color: var(--wb-tab-text);
    padding: 3px 8px;
    cursor: pointer;
  }
  .swatches {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }
  .swatch {
    width: 18px;
    height: 18px;
    padding: 0;
    border-radius: 4px;
  }
</style>
