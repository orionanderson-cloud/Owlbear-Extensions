import OBR from "./vendor/obr-sdk.js";
import {
  describeToken, loadNpcData, rollAttack, rollDamage, resolveDamage, isUnloaded, reach, makeRng,
} from "./stats.js";
import { CHANNEL, POPOVER_ID, applyEffects, undoEffects, applyingGM, applyTheme } from "./apply.js";

const params = new URLSearchParams(location.search);
const app = document.getElementById("app");
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const rng = makeRng();

const S = {
  aId: params.get("a"), tId: params.get("t"),
  range: params.has("range") ? Number(params.get("range")) : null,
  los: params.has("los") ? params.get("los") === "1" : null,
  isGM: false, myName: "",
  A: null, T: null,            // described tokens
  remote: null,                // defenses the GM's client sent for the target
  sel: null,                   // selected option id
  cover: "none", resistance: false, exposed: false, shredded: false,
  accAdj: 0, bonusDamage: "", manualArmor: 0,
  custom: { bonus: 0, damage: "", type: "kinetic", vs: "evasion" },
  result: null,                // { ... } after rolling
  busy: false, error: "",
};

function send(msg, destination) {
  return OBR.broadcast.sendMessage(CHANNEL, msg, { destination });
}

/** Wait for one message of a type with our reqId. */
function waitFor(type, reqId, ms) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => { off(); resolve(null); }, ms);
    const off = OBR.broadcast.onMessage(CHANNEL, (ev) => {
      const m = ev.data;
      if (m?.reqId !== reqId || (m.type !== type && m.type !== "failed")) return;
      clearTimeout(timer); off(); resolve(m);
    });
  });
}

// ---------- loading ----------
async function load() {
  const items = await OBR.scene.items.getItems([S.aId, S.tId]);
  const a = items.find((i) => i.id === S.aId), t = items.find((i) => i.id === S.tId);
  if (!a || !t) { app.innerHTML = `<p class="pad">One of the tokens is gone. Pick them again.</p>`; return false; }
  const npcData = loadNpcData(localStorage);
  S.A = describeToken(a, { npcData, isGM: S.isGM });
  S.T = describeToken(t, { npcData, isGM: S.isGM });
  S.remote = null;
  if (!S.isGM && (!S.T.defense || S.T.kind === "unknown")) askGM();
  if (S.sel && !S.A.options.some((o) => o.id === S.sel)) S.sel = null;
  return true;
}

/** Players without the NPC data file: ask the GM's client for the target's defences. */
async function askGM() {
  const gm = await applyingGM(OBR);
  if (!gm) return;
  const reqId = Math.random().toString(36).slice(2);
  const wait = waitFor("stats", reqId, 2500);
  await send({ type: "stats?", reqId, ids: [S.tId] }, "REMOTE");
  const m = await wait;
  const st = m?.stats?.[S.tId];
  if (st) { S.remote = st; render(); }
}

const defense = () => S.T?.defense ?? S.remote?.defense ?? null;
const targetLabel = () => (S.T.kind === "unknown" && S.remote?.label) || S.T.label || S.T.name;
const showNumbers = () => S.isGM || !S.T.hidden;

// ---------- option helpers ----------
function selected() {
  if (S.sel === "custom") {
    const c = S.custom;
    return {
      id: "custom", name: "Custom attack", kind: c.vs === "edef" ? "tech" : "weapon", bonus: Number(c.bonus) || 0, acc: 0,
      damage: c.damage.trim() ? [{ val: /^\d+$/.test(c.damage.trim()) ? Number(c.damage.trim()) : c.damage.trim(), type: c.type }] : [],
      ranges: [], rollable: true, smart: c.vs === "edef", onHit: "", onCrit: "",
    };
  }
  return S.A.options.find((o) => o.id === S.sel) ?? null;
}

const vsEdef = (o) => o.kind === "tech" || o.smart;
const usesCover = (o) => o.kind !== "tech" && !o.melee && !o.seeking;

function coverDiff(o) {
  if (!usesCover(o)) return 0;
  return S.cover === "soft" ? 1 : S.cover === "hard" ? 2 : 0;
}

function netAccuracy(o) {
  return (o.acc ?? 0) - coverDiff(o) + S.accAdj;
}

function warnings(o) {
  const w = [];
  const r = reach(o);
  if (S.range !== null && r > 0 && S.range > r) w.push(`out of range (${S.range} > ${r})`);
  if (S.los === false && !o.arcing && !o.seeking) w.push("no line of sight");
  if (o.loadingName && isUnloaded(S.A.trackers, o.loadingName)) w.push("not loaded");
  if (o.used) w.push(`recharging (${o.recharge}+)`);
  if (o.destroyed) w.push("destroyed");
  if (o.rollable === false) w.push("no attack roll");
  return w;
}

function rangeText(o) {
  return (o.ranges ?? []).map((r) => (o.sensors && r.type === "Range" ? `Sensors ${r.val}` : `${r.type} ${r.val}`)).join(", ");
}
function damageText(parts) {
  return (parts ?? []).map((p) => `${p.val} ${p.type}`).join(" + ") || "no damage";
}
const signed = (n) => (n >= 0 ? `+${n}` : `${n}`);
function accText(n) {
  if (!n) return "No accuracy";
  return n > 0 ? `+${n} Accuracy` : `+${-n} Difficulty`;
}

// ---------- rendering ----------
function render() {
  if (!S.A || !S.T) return;
  const d = defense();
  const nums = showNumbers();
  const defLine = d
    ? `Evasion <b>${nums ? d.evasion ?? "?" : "?"}</b> · E-Def <b>${nums ? d.edef ?? "?" : "?"}</b> · Armor <b>${nums ? d.armor ?? 0 : "?"}</b>`
    : `<div class="unk"><span><span class="warn">Defences unknown</span> <span class="muted">(you'll call hit or miss)</span></span>
        <label>Armor <input type="number" inputmode="numeric" min="0" data-armor value="${esc(S.manualArmor)}" /></label></div>`;
  const geo = S.range === null ? "" : `Range <b>${S.range}</b> · ${S.los ? '<span class="ok">✓ line of sight</span>' : '<span class="err">✗ no line of sight</span>'}`;

  let body = "";
  if (S.result) body = renderResult();
  else body = renderOptions();

  app.innerHTML = `
  <header class="hdr">
    <div class="who"><span class="a">${esc(S.A.label || S.A.name)}</span> <span class="arrow">→</span> <span class="t">${esc(targetLabel())}</span></div>
    <button class="icon" data-act="swap" title="Swap attacker and target">⇄</button>
    <button class="icon" data-act="close" title="Close (Esc)">✕</button>
  </header>
  <div class="geo">${geo}</div>
  <section class="target">
    <div>${defLine}</div>
    <div class="chips">
      ${chip("cover", "soft", "Soft cover", S.cover === "soft")}
      ${chip("cover", "hard", "Hard cover", S.cover === "hard")}
      ${chip("mod", "resistance", "Resistance", S.resistance)}
      ${chip("mod", "exposed", "Exposed", S.exposed)}
      ${chip("mod", "shredded", "Shredded", S.shredded)}
    </div>
  </section>
  ${S.error ? `<p class="err pad">${esc(S.error)}</p>` : ""}
  ${body}`;
}

/** Re-render without losing the field being typed in. */
function renderKeepFocus() {
  const f = document.activeElement;
  const key = f?.dataset && Object.keys(f.dataset)[0];
  const pos = f?.selectionStart;
  render();
  if (!key) return;
  const el = app.querySelector(`[data-${key}]`);
  if (el) { el.focus(); try { el.setSelectionRange(pos, pos); } catch { /* number inputs */ } }
}

function chip(kind, val, label, on) {
  return `<button class="chip${on ? " on" : ""}" data-chip="${kind}" data-val="${val}">${label}</button>`;
}

function renderOptions() {
  const opts = S.A.options;
  const intro = S.A.kind === "unknown"
    ? `<p class="muted pad">No Lancer stats on <b>${esc(S.A.name)}</b>. Apply a Comp/Con build (Lancer Pilot Import) or name it after an NPC class and load the NPC data (Lancer NPC Sheets). You can still roll a custom attack.</p>`
    : "";
  const rows = opts.map((o) => optionRow(o)).join("");
  const custom = optionRow({ id: "custom", name: "Custom attack", sub: "any bonus and damage", ranges: [], damage: [] }, true);
  return `${intro}<div class="opts">${rows}${custom}</div>`;
}

function optionRow(o, isCustom = false) {
  const open = S.sel === o.id;
  const w = isCustom ? [] : warnings(o);
  const kindIcon = o.kind === "tech" ? "⌁" : o.melee ? "⚔" : "⌖";
  const summary = isCustom ? "" : [rangeText(o), damageText(o.damage), o.kind === "tech" ? "vs E-Def" : o.smart ? "Smart: vs E-Def" : ""].filter(Boolean).join(" · ");
  return `<div class="opt${open ? " open" : ""}${w.length ? " warned" : ""}">
    <button class="opt-head" data-sel="${esc(o.id)}">
      <span class="k">${isCustom ? "✎" : kindIcon}</span>
      <span class="n"><b>${esc(o.name)}</b> <span class="muted">${esc(o.sub ?? "")}${!isCustom && o.rollable !== false ? ` ${signed(o.bonus)}` : ""}</span>
        ${summary ? `<span class="s">${esc(summary)}</span>` : ""}
        ${w.length ? `<span class="w">⚠ ${esc(w.join(" · "))}</span>` : ""}
      </span>
    </button>
    ${open ? renderControls(isCustom ? selected() : o, isCustom) : ""}
  </div>`;
}

function renderControls(o, isCustom) {
  const net = netAccuracy(o);
  const parts = [];
  if (o.acc) parts.push(`${o.name.split(" (")[0]} ${o.acc > 0 ? `+${o.acc} acc` : `+${-o.acc} diff`}`);
  if (coverDiff(o)) parts.push(`${S.cover} cover +${coverDiff(o)} diff`);
  if (S.accAdj) parts.push(`yours ${S.accAdj > 0 ? `+${S.accAdj} acc` : `+${-S.accAdj} diff`}`);
  const customFields = isCustom ? `
    <div class="grid2">
      <label>Attack bonus <input type="number" inputmode="numeric" data-custom="bonus" value="${esc(S.custom.bonus)}" /></label>
      <label>Against <select data-custom="vs"><option value="evasion"${S.custom.vs === "evasion" ? " selected" : ""}>Evasion</option><option value="edef"${S.custom.vs === "edef" ? " selected" : ""}>E-Defense</option></select></label>
      <label>Damage <input type="text" data-custom="damage" placeholder="1d6+2" value="${esc(S.custom.damage)}" /></label>
      <label>Type <select data-custom="type">${["kinetic", "explosive", "energy", "burn", "heat"].map((t) => `<option${S.custom.type === t ? " selected" : ""}>${t}</option>`).join("")}</select></label>
    </div>` : "";
  const text = [o.onHit, o.onCrit && `On crit: ${o.onCrit.replace(/^on crit(ical hit)?:?\s*/i, "")}`].filter(Boolean).join(" ");
  return `<div class="ctl">
    ${customFields}
    ${text ? `<p class="fx">${esc(text)}</p>` : ""}
    <div class="acc">
      <button class="step" data-acc="-1" title="Difficulty">−</button>
      <div class="accv"><b>${accText(net)}</b>${parts.length ? `<span class="muted">${esc(parts.join(", "))}</span>` : ""}</div>
      <button class="step" data-acc="1" title="Accuracy">+</button>
    </div>
    ${o.damage?.some((p) => p.type !== "heat") || isCustom ? `<label class="bonus">Bonus damage <input type="text" data-bonus placeholder="e.g. 1d6 or 2" value="${esc(S.bonusDamage)}" /></label>` : ""}
    <button class="roll" data-act="roll" ${S.busy ? "disabled" : ""}>Roll ${o.kind === "tech" ? "tech attack" : "attack"}</button>
  </div>`;
}

function renderResult() {
  const r = S.result;
  const a = r.attack;
  const nums = showNumbers();
  const accPart = a.net ? ` ${a.accMod >= 0 ? "+" : "−"} ${Math.abs(a.accMod)} <span class="muted">(${Math.abs(a.net)} ${a.net > 0 ? "acc" : "diff"}: d6 ${a.d6s.join(", ")})</span>` : "";
  const vs = `${r.vsName} ${r.def === null ? "?" : nums ? r.def : "?"}`;
  let outcome = "";
  if (r.outcome === "pending") {
    outcome = `<div class="call">Did it hit? <button data-call="hit">Hit</button><button data-call="crit">Crit</button><button data-call="miss">Miss</button></div>`;
  } else {
    const cls = r.outcome === "miss" ? "err" : "ok";
    outcome = `<div class="outcome ${cls}">${r.outcome === "crit" ? "CRITICAL HIT" : r.outcome === "hit" ? "HIT" : "MISS"}</div>`;
  }
  const dmg = r.outcome === "pending" ? "" : renderDamage(r);
  const after = r.applied
    ? `<div class="applied">${r.applied.map((x) => `<div><b>${esc(x.name)}</b>: ${esc(x.events.join(", ") || "no change")}</div>`).join("")}</div>
       <div class="row"><button data-act="undo" ${S.busy ? "disabled" : ""}>Undo</button><button data-act="again">New attack</button><button data-act="close">Close</button></div>`
    : r.outcome === "pending" ? `<div class="row"><button data-act="again">Back</button></div>`
    : `<div class="row"><button class="primary" data-act="apply" ${S.busy ? "disabled" : ""}>${r.effects.length ? "Apply" : "Done"}</button><button data-act="again">Back</button></div>`;
  return `<section class="result">
    <div class="opname">${esc(r.option.name)}</div>
    <div class="atk">d20 <b>${a.d20}</b> ${a.bonus >= 0 ? "+" : "−"} ${Math.abs(a.bonus)}${accPart} = <b class="big">${a.total}</b> vs ${esc(vs)}</div>
    ${outcome}
    ${dmg}
    ${after}
  </section>`;
}

function renderDamage(r) {
  const lines = [];
  if (r.damageShown) {
    for (const p of r.damage.parts) lines.push(`<div>${esc(p.type)}: <b>${p.amount}</b> <span class="muted">${esc(p.detail)}</span></div>`);
    if (r.reliableOnly) lines.unshift(`<div class="muted">Reliable on a miss</div>`);
    const x = r.resolved;
    const total = [x.hp && `${x.hp} damage`, x.heat && `${x.heat} heat`, x.burn && `${x.burn} burn`].filter(Boolean).join(", ") || "no damage";
    lines.push(`<div class="tot">To ${esc(targetLabel())}: <b>${esc(total)}</b>${x.notes.length ? ` <span class="muted">(${esc(x.notes.join(", "))})</span>` : ""}</div>`);
  }
  const self = [];
  if (r.selfHeat) self.push(`${r.selfHeat} heat to ${esc(S.A.label || S.A.name)}${r.damage?.overkillHeat ? " (incl. Overkill)" : ""}`);
  if (r.option.loadingName) self.push(`${esc(r.option.loadingName)} unloaded`);
  if (r.option.recharge) self.push(`${esc(r.option.name)} marked used`);
  const text = r.outcome !== "miss" ? [r.option.onHit, r.outcome === "crit" && r.option.onCrit].filter(Boolean).join(" ") : "";
  return `<div class="dmg">${lines.join("")}${self.length ? `<div class="muted">${self.join(" · ")}</div>` : ""}${text ? `<p class="fx">${esc(text)}</p>` : ""}</div>`;
}

// ---------- rolling ----------
function doRoll() {
  const o = selected();
  if (!o) return;
  const d = defense();
  const vsE = vsEdef(o);
  const def = d ? (vsE ? d.edef : d.evasion) ?? null : null;
  const net = netAccuracy(o);
  const attack = rollAttack(o.bonus ?? 0, net, rng);
  let outcome = "pending";
  if (def !== null && def !== undefined) outcome = attack.total >= def ? (attack.total >= 20 ? "crit" : "hit") : "miss";
  S.result = { option: o, attack, def, vsName: vsE ? "E-Def" : "Evasion", outcome, net };
  settle();
  render();
}

/** Once hit/miss is known: roll damage and work out every token change. */
function settle() {
  const r = S.result;
  const o = r.option;
  const d = defense();
  const crit = r.outcome === "crit" && S.A.pc; // NPC damage is fixed, so a crit changes nothing but On Crit effects
  r.damage = rollDamage(o, { crit, bonusDamage: S.bonusDamage, rng });
  const mods = { ap: o.ap, resistance: S.resistance, exposed: S.exposed, shredded: S.shredded, armor: d ? d.armor ?? 0 : Number(S.manualArmor) || 0 };
  r.reliableOnly = false;
  if (r.outcome === "miss") {
    if (o.reliable) {
      const type = o.damage.find((p) => !["heat", "burn"].includes(p.type))?.type ?? "kinetic";
      r.damage = { parts: [{ type, amount: o.reliable, detail: `Reliable ${o.reliable}` }], overkillHeat: 0 };
      r.reliableOnly = true;
    }
  }
  r.damageShown = r.outcome !== "miss" || r.reliableOnly;
  r.resolved = r.damageShown ? resolveDamage(r.damage.parts, mods) : { hp: 0, heat: 0, burn: 0, notes: [] };
  r.selfHeat = (o.selfHeat ?? 0) + (r.damage.overkillHeat ?? 0);
  const effects = [];
  const x = r.resolved;
  if (x.hp || x.heat || x.burn) effects.push({ itemId: S.tId, hp: x.hp, heat: x.heat, burn: x.burn });
  const self = { itemId: S.aId, heat: r.selfHeat, untick: o.loadingName ? [o.loadingName] : [], markUsed: o.recharge ? o.id.slice(4) : undefined };
  if (self.heat || self.untick.length || self.markUsed) effects.push(self);
  r.effects = effects;
}

function summary(r) {
  const nums = showNumbers();
  const vs = `${r.vsName}${r.def !== null && nums ? ` ${r.def}` : ""}`;
  const out = r.outcome === "crit" ? "CRIT" : r.outcome === "hit" ? "hit" : "miss";
  const x = r.resolved;
  const dmg = [x.hp && `${x.hp} dmg`, x.heat && `${x.heat} heat`, x.burn && `${x.burn} burn`].filter(Boolean).join(", ");
  return `${S.A.name} → ${S.T.name}: ${r.option.name} ${r.attack.total} vs ${vs}, ${out}${dmg ? ` · ${dmg}` : ""}`;
}

// ---------- applying ----------
async function apply() {
  const r = S.result;
  if (!r.effects.length) {
    await send({ type: "log", text: summary(r) }, "ALL");
    r.applied = [];
    render();
    return;
  }
  S.busy = true; S.error = ""; render();
  try {
    const results = await runEffects("apply", { effects: r.effects });
    const names = { [S.aId]: S.A.name, [S.tId]: S.T.name };
    r.applied = results.map((x) => ({ ...x, name: names[x.itemId] ?? "Token" }));
    r.results = results;
    const ev = r.applied.filter((x) => x.itemId === S.tId).flatMap((x) => x.events);
    const destroyed = ev.some((e) => /destroyed|meltdown/i.test(e));
    // structureLost / stressLost per token, so a Structure/Stress roller can listen for them.
    const losses = r.applied.filter((x) => x.structureLost || x.stressLost)
      .map((x) => ({ itemId: x.itemId, structureLost: x.structureLost ?? 0, stressLost: x.stressLost ?? 0 }));
    await send({ type: "log", text: `${summary(r)}${ev.length ? ` (${ev.join(", ")})` : ""}`, variant: destroyed ? "ERROR" : r.outcome === "miss" ? "DEFAULT" : "INFO", losses }, "ALL");
  } catch (err) {
    S.error = `Couldn't change the tokens: ${err?.message ?? err}`;
  }
  S.busy = false;
  render();
}

async function undo() {
  const r = S.result;
  if (!r?.results) return;
  S.busy = true; render();
  try {
    await runEffects("undo", { results: r.results });
    await send({ type: "log", text: `Undone: ${r.option.name} (${S.A.name} → ${S.T.name})` }, "ALL");
    r.applied = null; r.results = null;
  } catch (err) {
    S.error = `Couldn't undo: ${err?.message ?? err}`;
  }
  S.busy = false;
  render();
}

/** GMs (and players with no GM around) change tokens themselves; players ask the GM's client. */
async function runEffects(type, payload) {
  const gm = S.isGM ? null : await applyingGM(OBR);
  if (!gm) return type === "apply" ? applyEffects(OBR, payload.effects) : (await undoEffects(OBR, payload.results), []);
  const reqId = Math.random().toString(36).slice(2);
  const wait = waitFor(type === "apply" ? "applied" : "undone", reqId, 5000);
  await send({ type, reqId, ...payload }, "REMOTE");
  const m = await wait;
  if (!m) throw new Error("the GM's client didn't answer (is Lancer Attack on for them?)");
  if (m.type === "failed") throw new Error(m.error);
  return m.results ?? [];
}

// ---------- events ----------
app.addEventListener("click", async (e) => {
  const el = e.target.closest("button");
  if (!el) return;
  if (el.dataset.sel) {
    S.sel = S.sel === el.dataset.sel ? null : el.dataset.sel;
    S.accAdj = 0; S.bonusDamage = "";
    render();
    return;
  }
  if (el.dataset.chip) {
    const v = el.dataset.val;
    if (el.dataset.chip === "cover") S.cover = S.cover === v ? "none" : v;
    else S[v] = !S[v];
    if (S.result && S.result.outcome !== "pending" && !S.result.applied) settle();
    render();
    return;
  }
  if (el.dataset.acc) { S.accAdj += Number(el.dataset.acc); render(); return; }
  if (el.dataset.call) { S.result.outcome = el.dataset.call; settle(); render(); return; }
  const act = el.dataset.act;
  if (act === "roll") doRoll();
  else if (act === "apply") apply();
  else if (act === "undo") undo();
  else if (act === "again") { S.result = null; S.error = ""; await load(); render(); }
  else if (act === "close") close();
  else if (act === "swap") swap();
});

app.addEventListener("input", (e) => {
  const el = e.target;
  if (el.dataset.custom) S.custom[el.dataset.custom] = el.value;
  else if ("bonus" in el.dataset) S.bonusDamage = el.value;
  else if ("armor" in el.dataset) {
    S.manualArmor = el.value;
    if (S.result && S.result.outcome !== "pending" && !S.result.applied) { settle(); renderKeepFocus(); }
  }
});
app.addEventListener("change", (e) => {
  if (e.target.tagName === "SELECT") render();
});

document.addEventListener("keydown", (e) => { if (e.key === "Escape") close(); });

async function close() {
  await send({ type: "done" }, "LOCAL");
  await OBR.popover.close(POPOVER_ID);
}

async function swap() {
  [S.aId, S.tId] = [S.tId, S.aId];
  S.sel = null; S.result = null; S.accAdj = 0;
  const geo = new Promise((resolve) => {
    const timer = setTimeout(() => { off(); resolve(null); }, 3000);
    const off = OBR.broadcast.onMessage(CHANNEL, (ev) => {
      if (ev.data?.type !== "geometry") return;
      clearTimeout(timer); off(); resolve(ev.data);
    });
  });
  await send({ type: "again", attackerId: S.aId, targetId: S.tId }, "LOCAL");
  const g = await geo;
  if (g && g.range !== undefined) { S.range = g.range; S.los = g.los; }
  if (await load()) render();
}

// ---------- start ----------
OBR.onReady(async () => {
  applyTheme(OBR);
  S.isGM = (await OBR.player.getRole()) === "GM";
  if (await load()) {
    // One option? Open it straight away.
    if (S.A.options.length === 0) S.sel = "custom";
    render();
  }
  OBR.scene.items.onChange(async (items) => {
    if (S.busy) return;
    const a = items.find((i) => i.id === S.aId), t = items.find((i) => i.id === S.tId);
    if (!a || !t) return;
    // Keep tracker-dependent warnings (Loading) fresh without losing the dialog's state.
    const npcData = loadNpcData(localStorage);
    S.A = describeToken(a, { npcData, isGM: S.isGM });
    S.T = describeToken(t, { npcData, isGM: S.isGM });
    const focused = document.activeElement;
    if (focused && (focused.tagName === "INPUT" || focused.tagName === "SELECT")) return;
    render();
  });
});

