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
  "editor.welcome.body": "Open a file with {keys}.",
  "editor.open": "Open File… ({keys})",
  "editor.content": "Text of {name}",
  "editor.dirty": "unsaved changes",
  "editor.dismiss": "Dismiss",
  "status.cursor": "Ln {line}, Col {col}",
  "status.encoding": "UTF-8",
  "status.eol.lf": "LF",
  "status.eol.crlf": "CRLF",
  "cm.Fold line": "Fold line",
  "cm.Unfold line": "Unfold line",
  "cm.Folded lines": "Folded lines",
  "cm.Unfolded lines": "Unfolded lines",
  "cm.folded code": "folded code",
  "cm.unfold": "unfold",
  "cm.to": "to",
  "cm.close": "close",
  "cm.Control character": "Control character",
  "cm.Selection deleted": "Selection deleted",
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
  "file.open.title": "Open File",
  "file.saveAs.title": "Save As",
  "file.unsaved.title": "Unsaved changes",
  "file.unsaved.message": "{name} has unsaved changes. Discard them?",
  "file.unsaved.discard": "Discard",
  "file.unsaved.cancel": "Cancel",
  "file.untitled": "Untitled",
  "file.binary": "{name} looks like a binary file and is not shown.",
  "file.largeFile": "{name} is larger than 10 MB; large files are not supported yet.",
  "file.error.open": "Could not open {name}: {reason}",
  "file.error.save": "Could not save {name}: {reason}",
  "error.NotFound": "the file does not exist",
  "error.PermissionDenied": "permission denied",
  "error.OutOfScope": "the file was not chosen in a dialog",
  "error.Exists": "the file already exists",
  "error.InvalidName": "the name is not valid",
  "error.Encoding": "it is not UTF-8 text (other encodings arrive later)",
  "error.Io": "input/output error",
  "error.Pty": "terminal error",
  "error.Internal": "internal error",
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
