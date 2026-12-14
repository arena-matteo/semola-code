// The terminal's working folder (m1-terminal-panel, THINK decision 3): the workspace folder that
// holds the active document, else the first workspace folder, else none (Rust then starts in the
// home folder).

function inside(path: string, folder: string): boolean {
  const norm = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "");
  const [p, f] = [norm(path), norm(folder)];
  const caseless = /^[a-z]:\//i.test(f);
  const [pp, ff] = caseless ? [p.toLowerCase(), f.toLowerCase()] : [p, f];
  return pp === ff || pp.startsWith(`${ff}/`);
}

export function activeRoot(
  folders: readonly { path: string; exists?: boolean }[],
  activePath: string | null | undefined,
): string | undefined {
  const present = folders.filter((f) => f.exists !== false);
  if (activePath) {
    const holding = present
      .filter((f) => inside(activePath, f.path))
      .sort((a, b) => b.path.length - a.path.length)[0];
    if (holding) return holding.path;
  }
  return present[0]?.path;
}
