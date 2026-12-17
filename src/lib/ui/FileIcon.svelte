<script lang="ts">
  // The icon of a file or a folder (m1-file-icons, THINK decision 1): shapes drawn for Semola
  // Code on a 16-pixel grid, in one color, the `--file-<category>` of the place that shows it
  // (file-colors.ts). Hidden from screen readers: the name beside it says everything.
  import type { FileIconSpec, Mark, Shape } from "./file-icons";

  let { icon }: { icon: FileIconSpec } = $props();

  const PAGE = "M4 1.5h5l3.5 3.5v9.5H4zM9 1.5V5h3.5";
  const SHAPES: Readonly<Record<Exclude<Shape, "letters" | "folder">, string>> = {
    file: PAGE,
    archive: `${PAGE}M6.5 3h1M6.5 5h1M6.5 7h1M6 9h2v2.5H6z`,
    binary: "M2 3h12v10H2zM5 6v4M8 6h3v4H8z",
    book: "M2 3h4.5L8 4.5 9.5 3H14v9.5H9.5L8 14l-1.5-1.5H2zM8 4.5V14",
    box: "M8 1.5l6 3v7l-6 3-6-3v-7zM2 4.5l6 3 6-3M8 7.5v7",
    braces:
      "M6 2.5c-2 0-2 1-2 2.5s0 3-2 3c2 0 2 1.5 2 3s0 2.5 2 2.5M10 2.5c2 0 2 1 2 2.5s0 3 2 3c-2 0-2 1.5-2 3s0 2.5-2 2.5",
    code: "M5 4L1.5 8 5 12M11 4l3.5 4L11 12M9.5 3l-3 10",
    container: "M2 5h12v8H2zM5 5v8M8 5v8M11 5v8M4 2.5h8",
    font: "M3 13L8 2.5 13 13M5 9.5h6",
    gear: "M8 5.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M12.6 3.4l-1.4 1.4M4.8 11.2l-1.4 1.4",
    git: "M5 5v6M5 5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3M5 14a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3M11.5 7a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3M11.5 7c0 2.5-6.5 1.5-6.5 4",
    image: "M2 3h12v10H2zM2 11l3.5-3.5 3 3L10.5 8.5 14 12M10.5 5.5h.01",
    key: "M5 5.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5M7.5 8H14v2.5M11.5 8v2",
    license: "M8 1.5a4 4 0 1 0 0 8 4 4 0 0 0 0-8M5.5 9L4.5 14.5 8 12.5l3.5 2L10.5 9",
    lock: "M3.5 7h9v7h-9zM5.5 7V5a2.5 2.5 0 0 1 5 0v2M8 10v1.5",
    markdown: "M1.5 3.5h13v9h-13zM4 10.5v-5l2 2.5 2-2.5v5M11.5 5.5v5M10 9l1.5 1.5L13 9",
    markup: "M5.5 4L1.5 8l4 4M10.5 4l4 4-4 4",
    media: "M2 3h12v10H2zM6.5 5.5v5l4-2.5z",
    style: "M6 2.5L4.5 13.5M11.5 2.5L10 13.5M2.5 5.5h11.5M2 10.5h11.5",
    table: "M2 3h12v10H2zM2 6.5h12M2 10h12M6.5 3v10",
    terminal: "M1.5 3h13v10h-13zM4 6l2 2-2 2M8 10h3.5",
    text: `${PAGE}M6 8h4.5M6 10h4.5M6 12h3`,
  };
  const CLOSED = "M1.5 3h4.5l1.5 2h7v8.5h-13z";
  const OPEN = "M1.5 13.5V3h4.5l1.5 2h5.5v2M1.5 13.5L4 7h11l-2.5 6.5z";
  const MARKS: Readonly<Record<Mark, string>> = {
    box: "M6.5 7.5h4v4h-4zM6.5 9.5h4",
    check: "M6 9.5l1.5 1.5L11 7.5",
    code: "M7 7.5L5 9.5l2 2M10 7.5l2 2-2 2",
    gear: "M8.5 8a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3M8.5 7v1M8.5 11v1M6 9.5h1M10 9.5h1",
    git: "M6.5 7.5V12M6.5 10.5c3 0 3.5-.5 3.5-3",
    image: "M5 12l2.5-3 1.5 1.5L10.5 9l2 3",
    text: "M6 8h5M6 10h5M6 12h3",
  };
</script>

{#if icon.shape === "letters"}
  <!-- The letters are drawn by the style sheet: they are not text of the row or the tab. -->
  <span
    class="file-icon letters"
    aria-hidden="true"
    data-shape="letters"
    data-letters={icon.letters}
    style:color="var(--file-{icon.category}, currentColor)"
  ></span>
{:else}
  <svg
    class="file-icon"
    viewBox="0 0 16 16"
    aria-hidden="true"
    data-shape={icon.shape}
    data-mark={icon.mark}
    style:color="var(--file-{icon.category}, currentColor)"
  >
    {#if icon.shape === "folder"}
      <path class="body" d={icon.open ? OPEN : CLOSED} />
      {#if icon.mark && !icon.open}<path d={MARKS[icon.mark]} />{/if}
    {:else}
      <path d={SHAPES[icon.shape]} />
    {/if}
  </svg>
{/if}

<style>
  .file-icon {
    flex: none;
    display: block;
    width: 16px;
    height: 16px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.1;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .body {
    fill: currentColor;
    fill-opacity: 0.18;
  }
  .letters::before {
    content: attr(data-letters);
    display: block;
    font:
      700 11px/16px system-ui,
      sans-serif;
    letter-spacing: -0.4px;
    text-align: center;
    white-space: nowrap;
  }
</style>
