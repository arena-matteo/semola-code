<script lang="ts">
  import { t } from "../lib/i18n";
  import { switchLocale } from "../lib/i18n/switch";
  import { describeIssue, issuesLabel } from "../lib/settings/describe";
  import { currentIssues } from "../lib/settings/issues.svelte";
  import type { Cursor } from "../lib/editor/editor";
  import type { AppInfo, Eol } from "../lib/ipc/types";

  interface Props {
    info: AppInfo | null;
    /** Line-break style of the open document, if any. */
    eol?: Eol | null;
    /** What the status bar shows for the open document's encoding ("UTF-8 with BOM"). */
    encoding?: string | null;
    cursor?: Cursor | null;
    sidebarVisible: boolean;
    panelVisible: boolean;
    sidebarTitle: string;
    panelTitle: string;
    ontogglesidebar: () => void;
    ontogglepanel: () => void;
    /** Switches the UI language and saves it; resolves to an error message, or null. */
    onswitchlocale?: () => Promise<string | null>;
    /** The last switch's error, shared with the Switch Interface Language command. */
    localeError?: string | null;
    /** A short confirmation or warning (m1-log-access). */
    message?: { text: string; warning: boolean } | null;
    ondismissmessage?: () => void;
    /** True while content capture is on for this run: shows the Full log item. */
    fullLog?: boolean;
    onfulllog?: () => void;
  }
  let {
    info,
    eol = null,
    encoding = null,
    cursor = null,
    sidebarVisible,
    panelVisible,
    sidebarTitle,
    panelTitle,
    ontogglesidebar,
    ontogglepanel,
    onswitchlocale = () => switchLocale(),
    localeError = $bindable(null),
    message = null,
    ondismissmessage = () => undefined,
    fullLog = false,
    onfulllog = () => undefined,
  }: Props = $props();

  let switching = false;

  async function onlocaleclick() {
    if (switching) return;
    switching = true;
    try {
      localeError = await onswitchlocale();
    } finally {
      switching = false;
    }
  }

  // Invalid settings (m1-settings-layering): count, accessible label, one tooltip line per issue.
  const settingsWarning = $derived.by(() => {
    const issues = currentIssues();
    if (issues.length === 0) return null;
    return { label: issuesLabel(issues.length), details: issues.map(describeIssue).join("\n") };
  });

  const portability = $derived(
    info === null
      ? null
      : {
          label: t(info.dataDirIsPortable ? "status.portable" : "status.notPortable"),
          title: [t("status.dataDir", { path: info.dataDir }), ...info.dataDirWarnings].join("\n"),
          warn: info.dataDirWarnings.length > 0,
          portable: info.dataDirIsPortable,
        },
  );
</script>

<footer class="status-bar" aria-label={t("status.label")}>
  <div class="left">
    {#if portability}
      <span
        class="item"
        class:warn={portability.warn}
        class:not-portable={!portability.portable}
        title={portability.title}
        data-item="portability"
      >
        <span class="dot" aria-hidden="true"></span>{#if portability.warn}<span aria-hidden="true">
            ⚠
          </span>{/if}{portability.label}
      </span>
    {/if}
    {#if fullLog}
      <button
        type="button"
        class="item full-log"
        title={t("status.fullLog.title")}
        aria-label={t("status.fullLog.title")}
        data-item="full-log"
        onclick={onfulllog}
      >
        <span class="dot" aria-hidden="true"></span>{t("status.fullLog")}
      </button>
    {/if}
    <span class="message" role="status" data-item="message">
      {#if message}
        <span class:warn={message.warning}>
          {#if message.warning}<span aria-hidden="true">⚠ </span>{/if}{message.text}
        </span>
        <button
          type="button"
          class="item dismiss"
          aria-label={t("message.dismiss")}
          title={t("message.dismiss")}
          onclick={ondismissmessage}
        >
          ×
        </button>
      {/if}
    </span>
  </div>
  <div class="right">
    {#if eol}
      {#if cursor}
        <span class="item" data-item="cursor">
          {t("status.cursor", { line: cursor.line, col: cursor.col })}
        </span>
      {/if}
      <span class="item" data-item="encoding">{encoding ?? ""}</span>
      <span class="item" data-item="eol">{t(`status.eol.${eol}`)}</span>
    {/if}
    {#if settingsWarning}
      <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
      <span
        class="item"
        role="status"
        tabindex="0"
        title={settingsWarning.details}
        aria-label={settingsWarning.label}
        aria-describedby="settings-warning-details"
        data-item="settings-warning"
      >
        <span aria-hidden="true">⚠</span>{settingsWarning.label}
        <span id="settings-warning-details" class="visually-hidden">{settingsWarning.details}</span>
      </span>
    {/if}
    {#if localeError}
      <span class="item" role="status" data-item="locale-error">
        <span aria-hidden="true">⚠</span>{localeError}
      </span>
    {/if}
    <button
      type="button"
      class="item"
      title={t("status.locale.switch")}
      aria-label={t("status.locale.switch")}
      data-item="locale"
      onclick={onlocaleclick}
    >
      {t("status.locale")}
    </button>
    <button
      type="button"
      class="item"
      aria-pressed={sidebarVisible}
      title={sidebarTitle}
      aria-label={sidebarTitle}
      data-toggle="sidebar"
      onclick={ontogglesidebar}
    >
      <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
        <rect x="1.5" y="2.5" width="13" height="11" fill="none" stroke="currentColor" /><rect
          x="1.5"
          y="2.5"
          width="4"
          height="11"
          fill={sidebarVisible ? "currentColor" : "none"}
          stroke="currentColor"
        />
      </svg>
    </button>
    <button
      type="button"
      class="item"
      aria-pressed={panelVisible}
      title={panelTitle}
      aria-label={panelTitle}
      data-toggle="panel"
      onclick={ontogglepanel}
    >
      <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
        <rect x="1.5" y="2.5" width="13" height="11" fill="none" stroke="currentColor" /><rect
          x="1.5"
          y="9.5"
          width="13"
          height="4"
          fill={panelVisible ? "currentColor" : "none"}
          stroke="currentColor"
        />
      </svg>
    </button>
  </div>
</footer>

<style>
  .status-bar {
    flex: none;
    height: 24px;
    display: flex;
    justify-content: space-between;
    align-items: stretch;
    padding: 0 6px;
    background: var(--wb-status-bg);
    color: var(--wb-status-text);
    border-top: 1px solid var(--wb-border);
    font-size: 12px;
  }
  .left,
  .right {
    display: flex;
    align-items: center;
    gap: 2px;
  }
  .item {
    display: flex;
    align-items: center;
    gap: 6px;
    height: 20px;
    padding: 0 6px;
    border: 0;
    border-radius: 5px;
    background: none;
    color: inherit;
    font: inherit;
  }
  .dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--wb-portable-dot);
  }
  .not-portable .dot {
    background: var(--wb-not-portable-dot);
  }
  button.item {
    cursor: pointer;
  }
  .visually-hidden {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
  .full-log .dot {
    background: var(--wb-accent);
  }
  .message {
    display: flex;
    align-items: center;
    gap: 4px;
    min-width: 0;
    user-select: text;
  }
  .message > span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  [data-item="settings-warning"] {
    cursor: default;
  }
  [data-item="settings-warning"]:focus-visible {
    background: var(--wb-segment-bg);
    outline: none;
  }
  button.item[aria-pressed="true"] {
    color: var(--wb-accent);
  }
  button.item:hover,
  button.item:focus-visible {
    background: var(--wb-segment-bg);
    outline: none;
  }
</style>
