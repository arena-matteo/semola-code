# m1-settings-layering: THINK (decision record)

## Evidence (collected 2026-12-07)

| Item | Value | Source |
| --- | --- | --- |
| Settings in use | `ui.colorScheme` (`system`/`light`/`dark`, front end), `ui.locale` (`system`/`en`/`it`, front end), `log.captureContent` (boolean, default true, Rust at startup), `log.level` (`error`…`trace`, default `info`, Rust at startup, overridden by `SEMOLA_LOG` and `--log-level`) | `src/app/style/scheme.ts`, `src/lib/i18n/index.ts`, `src-tauri/src/content.rs` |
| Storage | one file `settings.json` in the data dir; `read_settings` returns `{}` when missing and an `Io` error for invalid JSON; `write_settings` writes atomically, pretty, keys sorted | `src-tauri/src/settings.rs` |
| Readers today | `App.svelte` reads `settings.json` once and passes two values to the scheme and locale controllers; `switchLocale` does its own read-modify-write | `src/App.svelte`, `src/lib/i18n/switch.ts` |
| Layering | default < user < workspace < workspace folder < language-specific; objects merge key by key, primitives and arrays replace; language-specific blocks `"[lang]": {…}` override non-language settings | KB §a, S68 |
| Workspaces | no workspace or folder concept yet (explorer tasks in M1) | ROADMAP |
| Languages | no language detection yet (SX-02, M1) | ROADMAP |

## Decisions

1. **Schema** `src/lib/settings/schema.json`, the single source of defaults (and later of the Settings UI): `{ "settings": { "<key>": { "type", "default", "enum"?, "minimum"?, "maximum"?, "pattern"?, "scope", "description" } } }`. `type` is `string`, `boolean`, `integer`, `number`, `array` or `object`; `scope` is `application` (user layer only), `window` (user and workspace) or `language` (also inside `[lang]` blocks); `description` is an i18n key with EN and IT text, so the T10 parity test covers it. It lists only the four settings in use; behaviour that no real setting has yet (objects, arrays, `language` scope) is tested with a test schema.
2. **Validator** (built in, owner decision): checks type, enum, minimum, maximum and pattern of one value against its schema entry and returns a reason or null. Unknown keys are kept in the file and ignored (no warning: they may belong to a newer version).
3. **Resolver**: for each key, the value of the highest layer that holds a **valid** value, in the order default < user < workspace < user `[lang]` < workspace `[lang]` (language-specific overrides, as in VS Code). An invalid value is skipped, so the key falls back to the layer below, the default when no other layer sets it, and an issue `{layer, key, value, reason, used}` is recorded. Object values merge key by key over the lower layers; primitives and arrays replace. A layer that is not a JSON object is ignored as a whole with one issue. Keys outside their scope (for example an `application` key in the workspace layer, or a non-`language` key inside `[lang]`) are issues too.
4. **Settings store** `src/lib/settings/store.ts`: holds the layers, the resolved values and the issues; `get(key)`, `onChange(key, callback)` fired only when the resolved value changes, `issues()`, `setLayer(name, json)`, and `update(key, value)` for the user layer: read `settings.json`, write it back with the key changed (other keys kept), and only when the file was read and holds an object (the T10 rule). The workspace layer is set by callers only (owner decision: no storage in this task).
5. **Wiring**: `App.svelte` loads the user layer into the store; the scheme and locale controllers take their values from store change events; the status-bar language switch uses `store.update("ui.locale", …)`. `log.*` stay read by Rust at startup (a change applies on the next start); a Rust test reads `schema.json` and checks that its `log.*` defaults and allowed values equal Rust's.
6. **Visible warning** (owner decision): when there are issues, the status bar shows `⚠ <n>` with an accessible label ("2 invalid settings"); the tooltip lists each issue (key, wrong value, reason, value used). Each issue is logged once as `settings.invalid {layer, key, value, reason, used}`. Texts through `t()`, EN and IT.
7. **Tests**: table tests for precedence (every layer combination), merge (objects deep, arrays and primitives replace), validation (each rule), scope rules, non-object layers; store events (fired once per real change, not for equal values), `update` (keeps other keys, never writes a broken file); status-bar item; the Rust cross-check.

## Deviations

- "Invalid user values fall back to default": an invalid value falls back to the layer below it, which is the default whenever only the user layer sets the key (the only file today). This keeps a valid workspace or user value when a higher layer is wrong.
- No storage for the workspace layer, and no language detection to feed `[lang]` blocks yet (owner decision; SX-02 later): both are tested through the resolver and the store API.

## Risk

Approval-gate level **HIGH**, triggers:
- **more than 10 files** (schema, validator, resolver, store and their tests, `App.svelte`, scheme and locale code, status bar, catalogs, a Rust test, README, CHANGELOG);
- **writes to the data dir** (ROADMAP D6): `store.update` writes `settings.json` (the language switch moves to it), through the existing atomic `write_settings`, keeping other keys and never overwriting an unreadable file.

Mitigations: no new dependency; the file format stays the same flat JSON (old files remain valid); behaviour of the two live settings is unchanged apart from the new warning; tests cover every rule.

**Rollback:** `git revert` of the squash commit. `settings.json` files written by this version are plain JSON readable by the previous version.

Contingencies: K1..K12 apply as written in change-assurance
