import OBR from "./vendor/obr-sdk.js";
import { buildPilot, fetchShareCode, cleanShareCode } from "./pilot.js";
import {
  BUILD_KEY, esc, loadPilots, savePilots, loadOptions, saveOptions, matchToken, applyPlan, applyTheme, tokenName,
} from "./common.js";

const $ = (id) => document.getElementById(id);
let pilots = loadPilots();
let options = loadOptions();
let selection = [];
let ready = false;

function status(msg, kind = "") {
  $("status").textContent = msg;
  $("status").className = kind;
}

function render() {
  const list = Object.values(pilots).sort((a, b) => a.callsign.localeCompare(b.callsign));
  $("loaded").textContent = list.length ? `${list.length} pilot${list.length === 1 ? "" : "s"} loaded in this browser.` : "No pilots loaded.";
  $("pilots").innerHTML = list.map((p) => {
    const opts = p.mechs.map((m) => `<option value="${esc(m.id)}" ${m.id === p.activeMechId ? "selected" : ""}>${esc(m.name)} (${esc(m.frame.name)})${m.id === p.activeMechId ? " ★" : ""}</option>`).join("")
      + `<option value="foot">Pilot on foot</option>`;
    const warn = (p.warnings ?? []).map((w) => `<div class="warnline">${esc(w)}</div>`).join("");
    return `<div class="pilot" data-id="${esc(p.id)}">
      <div class="phead"><b>${esc(p.callsign)}</b><span class="muted">${esc(p.name)} · LL${p.level}</span>
        <button class="x" data-remove="${esc(p.id)}" title="Forget this pilot">✕</button></div>
      <div class="row"><select data-mech="${esc(p.id)}">${opts}</select>
        <button data-apply="${esc(p.id)}" ${selection.length ? "" : "disabled"}>Apply to selected</button></div>
      ${warn}
    </div>`;
  }).join("");
  $("applyByName").disabled = !ready || !selection.length || !list.length;
  $("refresh").disabled = !ready || !list.length;
  $("start").value = options.start;
  $("hidden").value = options.hidden;
}

async function addRaw(raw, label) {
  const p = await buildPilot(raw);
  pilots[p.id] = p;
  return p;
}

function persist() {
  if (!savePilots(pilots)) status("This browser wouldn't save the pilots (storage full or blocked). They work until you close Owlbear.", "warn");
}

// ---------- loading ----------
$("pick").onclick = () => $("file").click();
$("file").onchange = async (e) => {
  const files = [...e.target.files];
  e.target.value = "";
  const ok = [], bad = [];
  for (const f of files) {
    try {
      const p = await addRaw(JSON.parse(await f.text()), f.name);
      ok.push(`${p.callsign} (${p.mechs.length} mech${p.mechs.length === 1 ? "" : "s"})`);
    } catch (err) {
      console.error(err);
      bad.push(`${f.name}: ${err.message ?? err}`);
    }
  }
  persist();
  render();
  status([ok.length ? `Loaded ${ok.join(", ")}.` : "", ...bad].filter(Boolean).join("\n"), bad.length ? (ok.length ? "warn" : "err") : "ok");
};

$("fetch").onclick = async () => {
  const code = cleanShareCode($("code").value);
  if (!code) return status("Type a Comp/Con share code first.", "warn");
  status("Asking Comp/Con…");
  $("fetch").disabled = true;
  try {
    const p = await addRaw(await fetchShareCode(code), code);
    persist();
    render();
    $("code").value = "";
    status(`Loaded ${p.callsign} (${p.mechs.length} mech${p.mechs.length === 1 ? "" : "s"}).`, "ok");
  } catch (err) {
    console.error(err);
    const msg = err instanceof TypeError ? "Couldn't reach Comp/Con from here. Export the pilot as a file in Comp/Con and load that instead." : err.message;
    status(msg, "err");
  } finally {
    $("fetch").disabled = false;
  }
};
$("code").onkeydown = (e) => { if (e.key === "Enter") $("fetch").click(); };

$("pilots").onclick = async (e) => {
  const rm = e.target.closest("[data-remove]");
  if (rm) {
    delete pilots[rm.dataset.remove];
    persist();
    render();
    return;
  }
  const ap = e.target.closest("[data-apply]");
  if (ap && ready) {
    const p = pilots[ap.dataset.apply];
    const mechId = document.querySelector(`select[data-mech="${CSS.escape(p.id)}"]`).value;
    try {
      const dropped = await applyPlan(OBR, selection.map((itemId) => ({ itemId, pilot: p, mechId })), options);
      const what = mechId === "foot" ? `${p.callsign} (on foot)` : p.mechs.find((m) => m.id === mechId)?.name;
      status(`Applied ${what} to ${selection.length} token${selection.length === 1 ? "" : "s"}.${dropped ? ` ${dropped} tracker(s) didn't fit (Owl Trackers allows 12).` : ""}`, dropped ? "warn" : "ok");
    } catch (err) {
      console.error(err);
      status(`Failed: ${err.message ?? err}`, "err");
    }
  }
};

// ---------- applying ----------
$("applyByName").onclick = async () => {
  const items = await OBR.scene.items.getItems(selection);
  const plan = [], missed = [];
  for (const item of items) {
    const m = matchToken(pilots, item);
    if (m) plan.push({ itemId: item.id, pilot: m.pilot, mechId: m.mechId, label: `${tokenName(item)} → ${m.mechId === "foot" ? `${m.pilot.callsign} on foot` : m.pilot.mechs.find((x) => x.id === m.mechId)?.name}` });
    else missed.push(tokenName(item) || "(unnamed)");
  }
  try {
    const dropped = await applyPlan(OBR, plan, options);
    const lines = [plan.length ? `Applied: ${plan.map((p) => p.label).join(", ")}.` : "", missed.length ? `No pilot or mech named: ${[...new Set(missed)].join(", ")}.` : "", dropped ? `${dropped} tracker(s) didn't fit (Owl Trackers allows 12).` : ""];
    status(lines.filter(Boolean).join("\n"), missed.length || dropped ? (plan.length ? "warn" : "err") : "ok");
  } catch (err) {
    console.error(err);
    status(`Failed: ${err.message ?? err}`, "err");
  }
};

$("refresh").onclick = async () => {
  const items = await OBR.scene.items.getItems((it) => it.metadata?.[BUILD_KEY]?.pilot?.id && pilots[it.metadata[BUILD_KEY].pilot.id]);
  const plan = [];
  const gone = [];
  for (const it of items) {
    const b = it.metadata[BUILD_KEY];
    const p = pilots[b.pilot.id];
    let mechId = b.kind === "pilot" ? "foot" : b.mech?.id;
    if (mechId !== "foot" && !p.mechs.some((m) => m.id === mechId)) { gone.push(tokenName(it)); continue; }
    plan.push({ itemId: it.id, pilot: p, mechId });
  }
  try {
    await applyPlan(OBR, plan, { ...options, start: "keep" });
    status(`Updated ${plan.length} token${plan.length === 1 ? "" : "s"} in this scene.${gone.length ? `\nTheir mech is no longer in the export: ${gone.join(", ")}` : ""}`, gone.length ? "warn" : "ok");
  } catch (err) {
    console.error(err);
    status(`Failed: ${err.message ?? err}`, "err");
  }
};

$("start").onchange = (e) => { options.start = e.target.value; saveOptions(options); };
$("hidden").onchange = (e) => { options.hidden = e.target.value; saveOptions(options); };

render();

OBR.onReady(async () => {
  applyTheme(OBR);
  const update = async (sel) => {
    const ids = sel ?? [];
    const items = ids.length ? await OBR.scene.items.getItems(ids) : [];
    selection = items.filter((i) => i.layer === "CHARACTER" || i.layer === "MOUNT").map((i) => i.id);
    render();
  };
  const sceneReady = async (isReady) => {
    ready = isReady;
    if (isReady) await update(await OBR.player.getSelection());
    else { selection = []; render(); }
  };
  OBR.player.onChange((p) => { if (ready) update(p.selection); });
  OBR.scene.onReadyChange(sceneReady);
  sceneReady(await OBR.scene.isReady());
});
