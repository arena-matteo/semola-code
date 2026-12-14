// The outline's options (m1-outline-json-xml, THINK decision 4): follows the outline.followCursor
// setting, connected by the app root (App.svelte) like the explorer's options.
export const outlineOptions = $state({ followCursor: true });

export function setFollowCursor(value: unknown): void {
  outlineOptions.followCursor = value !== false;
}
