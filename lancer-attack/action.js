import OBR from "./vendor/obr-sdk.js";
import { CHANNEL, readLog, applyTheme } from "./apply.js";

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

function render() {
  const log = readLog();
  document.getElementById("log").innerHTML = log.length
    ? log.map((e) => `<li><time>${new Date(e.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</time>${esc(e.text)}</li>`).join("")
    : `<li class="muted">Nothing yet.</li>`;
}

OBR.onReady(() => {
  applyTheme(OBR);
  render();
  // The background script stores the entry; give it a moment.
  OBR.broadcast.onMessage(CHANNEL, (ev) => { if (ev.data?.type === "log" || ev.data?.type === "undone") setTimeout(render, 150); });
});
