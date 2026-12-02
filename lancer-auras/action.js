import OBR from "./vendor/obr-sdk.js";
import { guessSize } from "./hexmath.js";
import { CONFIG_KEY, COLORS, SIZES, newAura, readConfig, widthInHexes } from "./shared.js";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const status = (t, kind = "") => { $("status").textContent = t; $("status").className = kind; };
const sizeLabel = (s) => (s === 0.5 ? "½" : String(s));

let role = "PLAYER";
let dpi = 0;
let tokens = []; // selected image items
let token = null; // the one being edited

async function showGrid() {
  try {
    if (!(await OBR.scene.isReady())) { $("gridinfo").textContent = "No scene open."; return false; }
    const type = await OBR.scene.grid.getType();
    dpi = await OBR.scene.grid.getDpi();
    const hex = type === "HEX_VERTICAL" || type === "HEX_HORIZONTAL";
    $("gridinfo").textContent = hex ? "" : "Auras need a hex grid. Set this scene's grid to hexagon.";
    $("gridinfo").hidden = hex;
    return hex;
  } catch { $("gridinfo").textContent = "No scene open."; return false; }
}

async function loadSelection() {
  const ids = (await OBR.player.getSelection()) ?? [];
  tokens = ids.length ? await OBR.scene.items.getItems((i) => ids.includes(i.id) && i.type === "IMAGE") : [];
  token = tokens[0] ?? null;
  render();
}

function save(mutate) {
  if (!token) return;
  const cfg = readConfig(token);
  mutate(cfg);
  token = { ...token, metadata: { ...token.metadata, [CONFIG_KEY]: cfg } };
  return OBR.scene.items.updateItems([token.id], (drafts) => {
    for (const d of drafts) d.metadata[CONFIG_KEY] = cfg;
  }).catch((e) => status(`Couldn't save: ${e?.message ?? e}`, "err"));
}

function render() {
  $("none").hidden = !!token;
  $("editor").hidden = !token;
  if (!token) return;
  const cfg = readConfig(token);
  const guess = guessSize(widthInHexes(token, dpi));
  $("tokenName").textContent = token.text?.plainText || token.name || "Token";

  $("size").innerHTML = [`<option value="auto">Auto (looks like ${sizeLabel(guess)})</option>`,
    ...SIZES.map((s) => `<option value="${s}">${sizeLabel(s)}</option>`)].join("");
  $("size").value = typeof cfg.size === "number" ? String(cfg.size) : "auto";
  const size = typeof cfg.size === "number" ? cfg.size : guess;
  $("spaceWrap").hidden = size < 2;
  $("space").checked = cfg.showSpace !== false;

  $("auras").innerHTML = cfg.auras.map((a, i) => `
    <div class="aura" data-i="${i}">
      <div class="row">
        <input class="name" type="text" placeholder="Name (e.g. Sentinel zone)" value="${esc(a.name)}" />
        <label class="inline">Range <input class="range" type="number" min="0" max="20" value="${Number(a.range) || 0}" /></label>
        <button class="x" title="Remove this aura">✕</button>
      </div>
      <div class="row">
        <div class="swatches">${COLORS.map((c) => `<button class="swatch${c === a.color ? " on" : ""}" data-c="${c}" style="background:${c}" title="${c}"></button>`).join("")}</div>
      </div>
      <div class="row">
        <select class="style">
          <option value="fill">Filled</option><option value="outline">Outline</option><option value="dashed">Dashed outline</option>
        </select>
        <label class="inline grow">Opacity <input class="opacity grow" type="range" min="0.05" max="0.8" step="0.05" value="${Number(a.opacity) || 0.25}" /></label>
      </div>
      ${role === "GM" ? `<label class="check"><input type="checkbox" class="gm" ${a.gmOnly ? "checked" : ""} /> GM only (hidden from players)</label>` : ""}
    </div>`).join("") || `<div class="muted">No auras yet.</div>`;
  cfg.auras.forEach((a, i) => { $("auras").querySelector(`[data-i="${i}"] .style`).value = a.style ?? "fill"; });

  const others = tokens.length - 1;
  $("copy").hidden = others < 1;
  $("copy").textContent = `Copy to the other ${others} selected`;
}

// ---------- events ----------
const edit = (i, f) => save((cfg) => { if (cfg.auras[i]) f(cfg.auras[i]); });
const idx = (el) => Number(el.closest(".aura")?.dataset.i);

$("auras").addEventListener("change", (e) => {
  const t = e.target, i = idx(t);
  if (t.classList.contains("name")) edit(i, (a) => { a.name = t.value.trim(); });
  else if (t.classList.contains("range")) edit(i, (a) => { a.range = Math.max(0, Math.min(20, Math.round(Number(t.value) || 0))); });
  else if (t.classList.contains("style")) edit(i, (a) => { a.style = t.value; });
  else if (t.classList.contains("opacity")) edit(i, (a) => { a.opacity = Number(t.value); });
  else if (t.classList.contains("gm")) edit(i, (a) => { a.gmOnly = t.checked; });
});
$("auras").addEventListener("click", (e) => {
  const t = e.target, i = idx(t);
  if (t.classList.contains("swatch")) { edit(i, (a) => { a.color = t.dataset.c; }); render(); }
  else if (t.classList.contains("x")) { save((cfg) => { cfg.auras.splice(i, 1); }); render(); }
});
$("add").onclick = () => { save((cfg) => { cfg.auras.push(newAura(cfg.auras.length)); }); render(); };
$("size").onchange = () => { save((cfg) => { cfg.size = $("size").value === "auto" ? "auto" : Number($("size").value); }); render(); };
$("space").onchange = () => save((cfg) => { cfg.showSpace = $("space").checked; });
$("copy").onclick = async () => {
  const cfg = readConfig(token);
  const rest = tokens.slice(1).map((t) => t.id);
  await OBR.scene.items.updateItems(rest, (drafts) => {
    for (const d of drafts) {
      const mine = readConfig(d);
      d.metadata[CONFIG_KEY] = {
        ...mine,
        auras: cfg.auras.map((a) => ({ ...a, id: Math.random().toString(36).slice(2, 10) })),
      };
    }
  });
  status(`Copied ${cfg.auras.length} aura${cfg.auras.length === 1 ? "" : "s"} to ${rest.length} token${rest.length === 1 ? "" : "s"}.`, "ok");
};

OBR.onReady(async () => {
  role = await OBR.player.getRole();
  document.documentElement.dataset.mode = (await OBR.theme.getTheme()).mode;
  OBR.theme.onChange((t) => { document.documentElement.dataset.mode = t.mode; });
  OBR.player.onChange((p) => { if (p.role !== role) { role = p.role; render(); } loadSelection(); });
  OBR.scene.onReadyChange(async () => { await showGrid(); loadSelection(); });
  OBR.scene.items.onChange((items) => {
    if (!token) return;
    const fresh = items.find((i) => i.id === token.id);
    const before = JSON.stringify([token.metadata?.[CONFIG_KEY], token.scale, token.image]);
    if (!fresh) { token = null; render(); return; }
    token = fresh;
    tokens = tokens.map((t) => items.find((i) => i.id === t.id) ?? t);
    if (JSON.stringify([fresh.metadata?.[CONFIG_KEY], fresh.scale, fresh.image]) !== before && !document.activeElement?.matches("input, select")) render();
  });
  await showGrid();
  await loadSelection();
});
