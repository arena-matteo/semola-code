<script lang="ts">
  // Draggable, keyboard-accessible separator between two regions.
  // "vertical": a vertical bar between columns (resizes a width; ArrowLeft/ArrowRight).
  // "horizontal": a horizontal bar between rows (resizes a height; ArrowUp/ArrowDown).
  interface Props {
    orientation: "vertical" | "horizontal";
    /** Current size of the region being resized. */
    value: number;
    min: number;
    max: number;
    label: string;
    /** True when the region is after the splitter (the panel below it): moving toward it shrinks it. */
    invert?: boolean;
    /** Live size changes during a drag or key press. */
    onresize: (size: number) => void;
    /** End of a gesture (pointer released, key released, reset). */
    oncommit?: () => void;
    /** Double click: back to the default size. */
    onreset?: () => void;
  }

  let {
    orientation,
    value,
    min,
    max,
    label,
    invert = false,
    onresize,
    oncommit,
    onreset,
  }: Props = $props();

  const STEP = 10;
  const BIG_STEP = 50;

  let dragStart: { position: number; size: number } | null = null;

  const position = (e: PointerEvent) => (orientation === "vertical" ? e.clientX : e.clientY);

  function onpointerdown(e: PointerEvent) {
    if (e.button !== undefined && e.button !== 0) return;
    e.preventDefault();
    dragStart = { position: position(e), size: value };
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
  }

  function onpointermove(e: PointerEvent) {
    if (!dragStart) return;
    const delta = position(e) - dragStart.position;
    onresize(dragStart.size + (invert ? -delta : delta));
  }

  function onpointerup(e: PointerEvent) {
    if (!dragStart) return;
    dragStart = null;
    (e.currentTarget as HTMLElement).releasePointerCapture?.(e.pointerId);
    oncommit?.();
  }

  function onkeydown(e: KeyboardEvent) {
    const step = e.shiftKey ? BIG_STEP : STEP;
    const grow = orientation === "vertical" ? "ArrowRight" : "ArrowUp";
    const shrink = orientation === "vertical" ? "ArrowLeft" : "ArrowDown";
    let next: number | null = null;
    if (e.key === grow) next = value + (invert && orientation === "vertical" ? -step : step);
    else if (e.key === shrink) next = value - (invert && orientation === "vertical" ? -step : step);
    else if (e.key === "Home") next = min;
    else if (e.key === "End" && Number.isFinite(max)) next = max;
    if (next === null) return;
    e.preventDefault();
    onresize(next);
    oncommit?.();
  }

  function ondblclick() {
    onreset?.();
    oncommit?.();
  }
</script>

<!-- A focusable separator is an interactive widget (WAI-ARIA window splitter pattern). -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<div
  class="splitter {orientation}"
  role="separator"
  tabindex="0"
  aria-orientation={orientation}
  aria-label={label}
  aria-valuenow={value}
  aria-valuemin={min}
  aria-valuemax={Number.isFinite(max) ? max : undefined}
  {onpointerdown}
  {onpointermove}
  {onpointerup}
  onpointercancel={onpointerup}
  {onkeydown}
  {ondblclick}
></div>

<style>
  .splitter {
    position: relative;
    flex: none;
    background: var(--wb-border);
    touch-action: none;
    z-index: 1;
  }
  /* 1 px line, 6 px hit area. */
  .splitter::after {
    content: "";
    position: absolute;
  }
  .splitter.vertical {
    width: 1px;
    cursor: col-resize;
  }
  .splitter.vertical::after {
    inset: 0 -3px;
  }
  .splitter.horizontal {
    height: 1px;
    cursor: row-resize;
  }
  .splitter.horizontal::after {
    inset: -3px 0;
  }
  .splitter:hover,
  .splitter:focus-visible {
    background: var(--wb-accent);
    outline: none;
  }
</style>
