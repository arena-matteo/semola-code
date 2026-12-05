// Translation stub: English catalog with key fallback. m1-i18n-foundation replaces the catalog
// and adds Italian; call sites keep using t(key, params).

const en = {
  "app.title": "Semola Code",
  "activity.label": "Activity bar",
  "activity.explorer": "Explorer",
  "activity.search": "Search",
  "sidebar.label": "Side bar",
  "sidebar.explorer.empty": "No folder opened yet.",
  "sidebar.search.empty": "Search arrives with a later release.",
  "editor.label": "Editor",
  "editor.tabs": "Open editors",
  "editor.welcome": "Welcome",
  "editor.welcome.body": "The editor arrives with m0-editor-core.",
  "panel.label": "Panel",
  "panel.tabs": "Panel views",
  "panel.terminal": "Terminal",
  "panel.output": "Output",
  "panel.terminal.empty": "The terminal arrives with a later release.",
  "panel.output.empty": "No output yet.",
  "status.label": "Status bar",
  "status.portable": "Portable",
  "status.notPortable": "Not portable",
  "status.dataDir": "Data directory: {path}",
  "status.appInfoError": "Could not read app info: {error}",
  "splitter.sidebar": "Resize side bar",
  "splitter.panel": "Resize panel",
  "toggle.sidebar": "Toggle side bar ({keys})",
  "toggle.panel": "Toggle panel ({keys})",
} as const;

export type MessageKey = keyof typeof en;
export type MessageParams = Record<string, string | number>;

const catalog: Readonly<Record<string, string>> = en;

/** The message for `key`, with `{name}` placeholders filled from `params`; the key itself when unknown. */
export function t(key: MessageKey | (string & {}), params?: MessageParams): string {
  const template = catalog[key] ?? key;
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (whole, name: string) =>
    Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : whole,
  );
}
