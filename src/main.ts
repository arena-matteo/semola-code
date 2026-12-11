import "./app/contributions";
import { mount } from "svelte";
import App from "./App.svelte";
import { installErrorCapture, logEvent } from "./lib/log";

// Installed first, so errors while mounting are logged too.
installErrorCapture();

const target = document.getElementById("app");
if (!target) {
  throw new Error("Missing #app mount point");
}

const app = mount(App, { target });
void logEvent("ui.ready");

export default app;
