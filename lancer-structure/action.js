import OBR from "./vendor/obr-sdk.js";
import {
  QUEUE_KEY, SETTINGS_KEY, readQueue, readSettings, rollEntry, pickSet, dismiss, editEntry, clearDone,
  chosen, KIND_LABEL, noteGear,
} from "./logic.js";
import { TABLES, UNIT_LABEL, tableFor } from "./tables.js";
import { gearOptions, byMount, loadNpcData } from "./gear.js";
import { changeGear } from "./gear-state.js";

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const UNITS = ["pc", "npc", "ultra"];

let role = "PLAYER";
let myName = "";
let settings = readSettings(null);
let queue = { entries: [] };
let items = new Map(); // itemId -> item (for visibility and thumbnails)

function status(text) { $("#status").textContent = text ?? ""; }

/** Read the queue, change it, save it. */
async function update(fn) {
  const before = readQueue(await OBR.scene.getMetadata());
  const after = fn(before);
  if (after && JSON.stringify(after) !== JSON.stringify(before)) await OBR.scene.setMetadata({ [QUEUE_KEY]: after });
}

async function saveSettings(change) {
  settings = { ...settings, ...change, tables: { ...settings.tables, ...(change.tables ?? {}) } };
  await OBR.room.setMetadata({ [SETTINGS_KEY]: settings });
}

const canSee = (e) => role === "GM" || items.get(e.itemId)?.visible !== false;
const canRoll = (e) => role === "GM" || e.unit === "pc";

function diceHtml(dice) {
  const low = Math.min(...dice);
  const ones = dice.filter((d) => d === 1).length;
  return dice.map((d) => `<span class="die${d === low ? " low" : ""}${d === 1 && ones > 1 ? " one" : ""}">${d}</span>`).join("");
}

function outcomeHtml(set) {
  return `<div class="outcome sev${set.severity ?? 1}">
    <div class="otitle">${set.dice ? `<span class="dice">${diceHtml(set.dice)}</span>` : ""}<b>${esc(set.title)}</b></div>
    <div class="otext">${esc(set.text)}</div>
    ${set.sub ? `<div class="sub">${esc(set.sub.label)}: <b>${set.sub.value}</b> <span class="muted">(${esc(set.sub.note)})</span></div>` : ""}
  </div>`;
}

function headHtml(e) {
  const left = `${Math.max(0, e.remaining)} left`;
  return `<div class="head">
    <span class="kind ${e.kind}">${KIND_LABEL[e.kind]}</span>
    <span class="name">${esc(e.name)}</span>
    <span class="muted">${e.kind === "structure" ? "Structure" : "Stress"} ${left}${e.max ? ` / ${e.max}` : ""}</span>
  </div>
  ${e.source ? `<div class="source muted">${esc(e.source)}</div>` : ""}`;
}

function tableLine(e) {
  const t = e.result?.tableName ?? tableFor(e.unit, settings).name;
  return `<span class="muted small">${UNIT_LABEL[e.unit]} · ${esc(t)}</span>`;
}

function openCard(e) {
  const gm = role === "GM";
  if (e.status === "choose") {
    const sets = e.result.sets.map((s, i) => `<div class="choice">${outcomeHtml(s)}
      ${gm ? `<button class="primary wide" data-act="pick" data-id="${e.id}" data-i="${i}">Use this one</button>` : ""}</div>`).join("");
    return `<li class="card">${headHtml(e)}
      <div class="muted small">Rolled twice (${e.unit === "ultra" ? "Legendary" : "rolls twice"}): ${gm ? "pick one." : "the GM picks one."}</div>
      ${sets}${tableLine(e)}</li>`;
  }
  const unitBtn = gm
    ? `<button class="pill unit ${e.unit}" data-act="unit" data-id="${e.id}" title="Which table it rolls on. Tap to change.">${UNIT_LABEL[e.unit]}</button>`
    : `<span class="pill unit ${e.unit}">${UNIT_LABEL[e.unit]}</span>`;
  const diceCtl = gm
    ? `<span class="stepper"><button data-act="less" data-id="${e.id}" aria-label="One die fewer">−</button><b>${e.dice}d6</b><button data-act="more" data-id="${e.id}" aria-label="One die more">+</button></span>`
    : `<b>${e.dice}d6</b>`;
  const twice = gm
    ? `<label class="check small"><input type="checkbox" data-act="twice" data-id="${e.id}" ${e.twice ? "checked" : ""}/> Roll twice</label>`
    : e.twice ? `<span class="small">Roll twice</span>` : "";
  return `<li class="card pending">${headHtml(e)}
    <div class="row">${unitBtn}${diceCtl}${twice}</div>
    <div class="muted small">${esc(tableFor(e.unit, settings).name)}${tableFor(e.unit, settings).placeholder ? " until Maria's table is added" : ""}. Lowest die counts.</div>
    <div class="row">
      ${canRoll(e) ? `<button class="primary big" data-act="roll" data-id="${e.id}">Roll ${e.dice}d6${e.twice ? " ×2" : ""}</button>` : `<span class="muted">Waiting for the GM to roll.</span>`}
      ${gm ? `<button data-act="dismiss" data-id="${e.id}" title="Drop this check without rolling">Skip</button>` : ""}
    </div></li>`;
}

/** System Trauma: pick the weapon(s) or system to destroy, written to the token's gear state. */
function traumaPicker(e, c) {
  const lost = e.gearLost?.length ? `<div class="sub">Destroyed: <b>${esc(e.gearLost.join(", "))}</b></div>` : "";
  if (!(c.trauma || c.title === "System Trauma") || !c.sub || e.gearDone || !canRoll(e)) return lost;
  const item = items.get(e.itemId);
  if (!item) return lost;
  const opts = gearOptions(item, loadNpcData(localStorage));
  const done = `<button class="small" data-act="gearDone" data-id="${e.id}">${e.gearLost?.length ? "Done" : c.traumaIf ? "Passed: nothing lost" : "Mark it by hand instead"}</button>`;
  if (!opts.source) return `${lost}<div class="picker muted small">No loadout on this token to pick from. Mark it on the sheet. ${done}</div>`;
  let want = c.sub.value <= 3 ? "weapons" : "systems";
  let note = (c.traumaIf ? `Only on a ${c.traumaIf}. ` : "") + (want === "weapons" ? "Tap each weapon on one mount to destroy it." : "Tap the system to destroy.");
  if (!opts[want].length) {
    want = want === "weapons" ? "systems" : "weapons";
    note = `No valid ${want === "weapons" ? "systems" : "weapons"} left, so it becomes the other result. ${want === "weapons" ? "Tap each weapon on one mount." : "Tap a system."}`;
  }
  if (!opts[want].length) return `${lost}<div class="picker small"><b>No weapons or systems left: this becomes a Direct Hit.</b> ${done}</div>`;
  const btn = (g) => `<button class="gear" data-act="destroy" data-id="${e.id}" data-key="${esc(g.key)}">${esc(g.label)}</button>`;
  const list = want === "weapons" && opts.source === "pc"
    ? byMount(opts.weapons).map((m) => `<div class="mount"><span class="muted small">${esc(m.mount)}</span><div class="row">${m.items.map(btn).join("")}</div></div>`).join("")
    : `<div class="row">${opts[want].map(btn).join("")}</div>`;
  return `${lost}<div class="picker"><div class="muted small">${esc(note)}</div>${list}<div>${done}</div></div>`;
}

function doneCard(e) {
  const c = chosen(e);
  if (!c) return "";
  const by = e.result.by === "auto" ? " · rolled automatically" : e.result.by ? ` · rolled by ${esc(e.result.by)}` : "";
  const other = !e.result.final && e.result.sets.length > 1
    ? `<div class="muted small">Other roll: [${e.result.sets[1 - e.result.pick].dice.join(", ")}] ${esc(e.result.sets[1 - e.result.pick].title)}</div>` : "";
  return `<li class="card done">${headHtml(e)}${outcomeHtml(c)}${traumaPicker(e, c)}${other}
    ${e.result.final ? "" : `<div>${tableLine(e)}<span class="muted small">${by}</span></div>`}</li>`;
}

function render() {
  const visible = queue.entries.filter(canSee);
  const open = visible.filter((e) => e.status === "pending" || e.status === "choose");
  const done = visible.filter((e) => e.status === "done").sort((a, b) => (b.doneAt ?? b.at) - (a.doneAt ?? a.at));
  $("#open").innerHTML = open.map(openCard).join("");
  $("#done").innerHTML = done.map(doneCard).join("");
  $("#openCount").textContent = open.length ? `(${open.length})` : "";
  $("#none").hidden = open.length > 0;
  $("#clearDone").hidden = role !== "GM" || done.length === 0;
  $("#settingsBtn").hidden = role !== "GM";
  if (role !== "GM") $("#settings").hidden = true;
}

function renderSettings() {
  for (const sel of document.querySelectorAll("select[data-table]")) {
    const unit = sel.dataset.table;
    sel.innerHTML = Object.values(TABLES).map((t) => `<option value="${t.id}">${esc(t.name)}</option>`).join("");
    sel.value = tableFor(unit, settings).id;
  }
  $("#autoRoll").value = settings.autoRoll;
  $("#openPanel").checked = settings.openPanel;
}

async function refreshItems() {
  const ids = [...new Set(queue.entries.map((e) => e.itemId))];
  try {
    const list = ids.length ? await OBR.scene.items.getItems(ids) : [];
    items = new Map(list.map((i) => [i.id, i]));
  } catch { items = new Map(); }
}

async function onAction(ev) {
  const btn = ev.target.closest("[data-act]");
  if (!btn) return;
  const { act, id } = btn.dataset;
  const e = queue.entries.find((x) => x.id === id);
  if (!e) return;
  try {
    if (act === "roll") await update((q) => rollEntry(q, id, settings, Math.random, myName || null));
    else if (act === "pick") await update((q) => pickSet(q, id, Number(btn.dataset.i)));
    else if (act === "dismiss") await update((q) => dismiss(q, id));
    else if (act === "unit") await update((q) => editEntry(q, id, { unit: UNITS[(UNITS.indexOf(e.unit) + 1) % UNITS.length] }));
    else if (act === "less") await update((q) => editEntry(q, id, { dice: e.dice - 1 }));
    else if (act === "more") await update((q) => editEntry(q, id, { dice: e.dice + 1 }));
    else if (act === "destroy") {
      const key = btn.dataset.key;
      await OBR.scene.items.updateItems([e.itemId], (its) => { for (const it of its) changeGear(it, (g) => { if (!g.destroyed.includes(key)) g.destroyed.push(key); }); });
      const sys = chosen(e)?.sub?.value > 3;
      await update((q) => noteGear(q, id, { label: key, done: sys }));
    }
    else if (act === "gearDone") await update((q) => noteGear(q, id, { done: true }));
    else if (act === "twice") await update((q) => editEntry(q, id, { twice: btn.checked }));
    status("");
  } catch (err) {
    status(`Couldn't save: ${err?.message ?? err}`);
  }
}

OBR.onReady(async () => {
  try {
    const theme = await OBR.theme.getTheme();
    document.documentElement.dataset.mode = theme.mode;
    OBR.theme.onChange((t) => { document.documentElement.dataset.mode = t.mode; });
  } catch { /* default theme */ }

  role = await OBR.player.getRole();
  myName = await OBR.player.getName().catch(() => "");
  OBR.player.onChange((p) => { role = p.role; myName = p.name; render(); });

  settings = readSettings(await OBR.room.getMetadata());
  renderSettings();
  OBR.room.onMetadataChange((md) => { settings = readSettings(md); renderSettings(); render(); });

  const load = async (md) => { queue = readQueue(md); await refreshItems(); render(); };
  if (await OBR.scene.isReady()) await load(await OBR.scene.getMetadata());
  else render();
  OBR.scene.onMetadataChange(load);
  OBR.scene.onReadyChange(async (ready) => { if (ready) await load(await OBR.scene.getMetadata()); else { queue = { entries: [] }; render(); } });

  document.body.addEventListener("click", (ev) => { if (ev.target.closest("[data-act]")?.type !== "checkbox") onAction(ev); });
  document.body.addEventListener("change", (ev) => { if (ev.target.matches("input[data-act]")) onAction(ev); });
  $("#settingsBtn").addEventListener("click", () => { $("#settings").hidden = !$("#settings").hidden; });
  for (const sel of document.querySelectorAll("select[data-table]")) {
    sel.addEventListener("change", () => saveSettings({ tables: { [sel.dataset.table]: sel.value } }));
  }
  $("#autoRoll").addEventListener("change", (ev) => saveSettings({ autoRoll: ev.target.value }));
  $("#openPanel").addEventListener("change", (ev) => saveSettings({ openPanel: ev.target.checked }));
  $("#clearDone").addEventListener("click", () => update(clearDone));
});
