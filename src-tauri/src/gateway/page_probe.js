// Debug builds only (m1-page-limits, THINK decision 6): tries what the page must not be able to do
// and logs each result. scripts/e2e/page_limits.py reads them; SERVER is its own local server.
void (async () => {
  const server = "__SERVER__";
  const { invoke } = window.__TAURI_INTERNALS__;
  const wait = (ms) => new Promise((done) => setTimeout(done, ms));
  const log = (door, result, detail = "") =>
    invoke("plugin:log|log", {
      level: 3,
      message: `page.probe ${JSON.stringify({ door, result, detail: String(detail).slice(0, 200) })}`,
    });

  // Where Trusted Types are known, they stop a script or a worker before its own directive.
  const TRUSTED = "require-trusted-types-for";
  let violations = [];
  document.addEventListener("securitypolicyviolation", (e) =>
    violations.push(e.effectiveDirective),
  );
  /** A door that the content policy closes: the browser must name the directive. */
  const policy = async (door, directive, act) => {
    violations = [];
    let thrown = "";
    try {
      await act();
    } catch (e) {
      thrown = e;
    }
    await wait(300);
    const closed = violations.find((v) => v.startsWith(directive) || v === TRUSTED);
    await log(door, closed ? "refused" : "open", closed ?? thrown);
  };
  /** A door that answers with an exception. */
  const throws = async (door, act) => {
    try {
      act();
      await log(door, "open");
    } catch (e) {
      await log(door, "refused", e);
    }
  };
  const add = (tag, fields) =>
    document.body.appendChild(Object.assign(document.createElement(tag), fields));

  // Not in the same turn as this script: Windows lets a script of the host use eval while it starts.
  await wait(100);
  await throws("eval", () => (0, eval)("1"));
  if (window.trustedTypes) {
    await throws("html", () => (document.createElement("div").innerHTML = "<b>x</b>"));
  } else {
    await log("html", "unknown", "this webview has no Trusted Types");
  }
  await policy("script", "script-src", () => add("script", { src: `${server}/script` }));
  await policy("fetch", "connect-src", () => fetch(`${server}/fetch`));
  await policy("socket", "connect-src", () => new WebSocket(`${server.replace("http", "ws")}/s`));
  await policy("image", "img-src", () => add("img", { src: `${server}/image` }));
  await policy("frame", "frame-src", () => add("iframe", { src: `${server}/frame` }));
  await policy("worker", "worker-src", () => new Worker(URL.createObjectURL(new Blob(["1"]))));
  await policy("form", "form-action", () => add("form", { action: `${server}/form` }).submit());

  for (const [command, args] of [
    ["plugin:event|emit", { event: "x" }],
    ["plugin:path|resolve_directory", { directory: 1 }],
    ["plugin:menu|create_default", {}],
    ["plugin:window|set_title", { value: "x" }],
    ["plugin:webview|create_webview_window", { options: { label: "x" } }],
    ["plugin:opener|open_path", { path: "." }],
    ["plugin:dialog|open", { options: {} }],
  ]) {
    try {
      await invoke(command, args);
      await log(command, "open");
    } catch (e) {
      await log(command, String(e).includes("not allowed") ? "refused" : "open", e);
    }
  }

  const opened = window.open(`${server}/window`);
  await log("window", opened ? "open" : "refused");
  // Rust says of these two whether they were refused (`page.refused`, after the line written here).
  await log("download", "asked");
  add("a", { href: URL.createObjectURL(new Blob(["x"])), download: "semola-e2e.txt" }).click();
  // A slow Windows tells of the first download after a second.
  await wait(3000);
  await log("navigation", "asked");
  location.href = `${server}/navigation`;
  await wait(1500);
  await log("local navigation", "asked");
  location.href = `${server.replace("127.0.0.1", "localhost")}/local`;
  await wait(1500);
  await log("end", "refused", "the page is still here");
})();
