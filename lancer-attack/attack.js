import OBR from "./vendor/obr-sdk.js";
import {
  describeToken, loadNpcData, rollAttack, rollDamage, resolveDamage, isUnloaded, reach, makeRng,
} from "./stats.js";
import { readGear } from "./gear-state.js";
import { CHANNEL, POPOVER_ID, applyEffects, undoEffects, applyingGM, applyTheme } from "./apply.js";

const params = new URLSearchParams(location.search);
const app = document.getElementById("app");
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const rng = makeRng();

/** One target: its token, geometry from the map, and its own cover / status chips. */
function newTarget(id, range = null, los = null) {
  return { id, range, los, T: null, remote: null, cover: "none", resistance: false, exposed: false, shredded: false, manualArmor: 0 };
}

const S = {
  aId: params.get("a"),
  targets: [newTarget(params.get("t"), params.has("range") ? Number(params.get("range")) : null, params.has("los") ? params.get("los") === "1" : null)],
  isGM: false,
  A: null,                     // described attacker
  sel: null,                   // selected option id
  accAdj: 0, bonusDamage: "",
  custom: { bonus: 0, damage: "", type: "kinetic", vs: "evasion" },
  result: null,                // after rolling
  busy: false, error: "",
  multi: false,                // the background adds/removes targets on taps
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
  const ids = [S.aId, ...S.targets.map((t) => t.id)];
  const items = await OBR.scene.items.getItems(ids);
  const byId = new Map(items.map((i) => [i.id, i]));
  if (!byId.get(S.aId)) { app.innerHTML = `<p class="pad">The attacker is gone. Pick the tokens again.</p>`; return false; }
  S.targets = S.targets.filter((t) => byId.get(t.id));
  if (!S.targets.length) { app.innerHTML = `<p class="pad">The target is gone. Pick the tokens again.</p>`; return false; }
  const npcData = loadNpcData(localStorage);
  attackerItem = byId.get(S.aId);
  S.A = describeToken(attackerItem, { npcData, isGM: S.isGM });
  const ask = [];
  for (const t of S.targets) {
    t.T = describeToken(byId.get(t.id), { npcData, isGM: S.isGM });
    if (!S.isGM && (!t.T.defense || t.T.kind === "unknown") && !t.remote) ask.push(t.id);
  }
  if (ask.length) askGM(ask);
  if (S.sel && S.sel !== "custom" && !S.A.options.some((o) => o.id === S.sel)) S.sel = null;
  return true;
}

/** Players without the NPC data file: ask the GM's client for the targets' defences. */
async function askGM(ids) {
  const gm = await applyingGM(OBR);
  if (!gm) return;
  const reqId = Math.random().toString(36).slice(2);
  const wait = waitFor("stats", reqId, 2500);
  await send({ type: "stats?", reqId, ids }, "REMOTE");
  const m = await wait;
  let changed = false;
  for (const t of S.targets) {
    const st = m?.stats?.[t.id];
    if (st) { t.remote = st; changed = true; }
  }
  if (changed) render();
}

const defense = (t) => t.T?.defense ?? t.remote?.defense ?? null;
const targetLabel = (t) => (t.T?.kind === "unknown" && t.remote?.label) || t.T?.label || t.T?.name || "Target";
const showNumbers = (t) => S.isGM || !t.T?.hidden;
const byTid = (id) => S.targets.find((t) => t.id === id);
let attackerItem = null;
/** Charges already spent on this option, from the attacker's shared gear state. */
const gearSpent = (o) => (attackerItem && o.gear?.key ? Number(readGear(attackerItem).spent[o.gear.key]) || 0 : 0);

// ---------- option helpers ----------
function selected() {
  if (S.sel === "custom") {
    const c = S.custom;
    return {
      id: "custom", name: "Custom attack", kind: c.vs === "edef" ? "tech" : "weapon", bonus: Number(c.bonus) || 0, acc: 0,
      damage: c.damage.trim() ? [{ val: /^\d+$/.test(c.damage.trim()) ? Number(c.damage.trim()) : c.damage.trim(), type: c.type }] : [],
      ranges: [], rollable: true, smart: c.vs === "edef", onHit: "", onCrit: "", area: true,
    };
  }
  return S.A.options.find((o) => o.id === S.sel) ?? null;
}

const vsEdef = (o) => o.kind === "tech" || o.smart;
const usesCover = (o) => o.kind !== "tech" && !o.melee && !o.seeking;
/** Blast, Burst, Line and Cone attacks (and custom attacks) can have several targets. */
export const isArea = (o) => !!o && (o.area || (o.ranges ?? []).some((r) => ["Blast", "Burst", "Line", "Cone"].includes(r.type)));

function coverDiff(o, t) {
  if (!usesCover(o)) return 0;
  return t.cover === "soft" ? 1 : t.cover === "hard" ? 2 : 0;
}

function netAccuracy(o, t) {
  return (o.acc ?? 0) - coverDiff(o, t) + S.accAdj;
}

function warnings(o) {
  const w = [];
  const r = reach(o);
  const far = Math.max(...S.targets.map((t) => (t.range === null ? -1 : t.range)));
  if (far >= 0 && r > 0 && far > r) w.push(`out of range (${far} > ${r})`);
  // Blast and Burst areas need sight of their centre, not of every target, so only single-target LOS counts.
  const blastOrBurst = (o.ranges ?? []).some((x) => x.type === "Blast" || x.type === "Burst");
  if (S.targets.some((t) => t.los === false) && !o.arcing && !o.seeking && !(blastOrBurst && S.targets.length > 1)) w.push("no line of sight");
  if (S.targets.length > 1 && !isArea(o)) w.push("one target only");
  if (o.loadingName && isUnloaded(S.A.trackers, o.loadingName)) w.push("not loaded");
  if (o.blocked) w.push(o.blocked.toLowerCase());
  else if (o.gear?.max != null) w.push(`${Math.max(0, o.gear.max - (gearSpent(o) ?? 0))}/${o.gear.max} charges`);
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

// ---------- multi-target mode ----------
/** Tell the map whether taps add targets (area option picked) and which targets we have. */
function syncMulti() {
  const want = !S.result && isArea(selected());
  if (!want && S.targets.length > 1 && !S.result) {
    S.targets = S.targets.slice(0, 1);
  }
  S.multi = want;
  send({ type: "targets-set", ids: S.targets.map((t) => t.id), multi: want }, "LOCAL");
}

/** The background sends range / LOS for every target whenever they change (taps in multi mode). */
async function onGeometry(list) {
  if (!Array.isArray(list) || S.result) return;
  const old = new Map(S.targets.map((t) => [t.id, t]));
  S.targets = list.map((g) => {
    const t = old.get(g.id) ?? newTarget(g.id);
    t.range = g.range ?? null; t.los = g.los ?? null;
    return t;
  });
  if (S.targets.length && await load()) render();
}

// ---------- rendering ----------
function render() {
  if (!S.A || !S.targets[0]?.T) return;
  const body = S.result ? renderResult() : renderOptions();
  const many = S.targets.length > 1;
  const who = many ? `${S.targets.length} targets` : targetLabel(S.targets[0]);
  const hint = S.multi && !S.result
    ? `<p class="hint pad">Area attack: tap more tokens on the map to add them as targets, tap one again to remove it.</p>` : "";
  app.innerHTML = `
  <header class="hdr">
    <div class="who"><span class="a">${esc(S.A.label || S.A.name)}</span> <span class="arrow">→</span> <span class="t">${esc(who)}</span></div>
    ${many ? "" : `<button class="icon" data-act="swap" title="Swap attacker and target">⇄</button>`}
    <button class="icon" data-act="close" title="Close (Esc)">✕</button>
  </header>
  ${hint}
  ${S.result ? "" : S.targets.map((t) => renderTarget(t, many)).join("")}
  ${S.error ? `<p class="err pad">${esc(S.error)}</p>` : ""}
  ${body}`;
}

function renderTarget(t, many) {
  const d = defense(t);
  const nums = showNumbers(t);
  const defLine = d
    ? `Evasion <b>${nums ? d.evasion ?? "?" : "?"}</b> · E-Def <b>${nums ? d.edef ?? "?" : "?"}</b> · Armor <b>${nums ? d.armor ?? 0 : "?"}</b>`
    : `<div class="unk"><span><span class="warn">Defences unknown</span> <span class="muted">(you'll call hit or miss)</span></span>
        <label>Armor <input type="number" inputmode="numeric" min="0" data-armor="${esc(t.id)}" value="${esc(t.manualArmor)}" /></label></div>`;
  const geo = t.range === null ? "" : `Range <b>${t.range}</b> · ${t.los ? '<span class="ok">✓ LOS</span>' : '<span class="err">✗ no LOS</span>'}`;
  return `<section class="target">
    <div class="trow">${many ? `<b class="tname">${esc(targetLabel(t))}</b>` : ""}<span class="geo">${geo}</span>
      ${many ? `<button class="icon small${t.open ? " on" : ""}" data-topen="${esc(t.id)}" title="Cover and status">${statusBadge(t)}</button><button class="icon small" data-remove="${esc(t.id)}" title="Remove this target">✕</button>` : ""}</div>
    <div>${defLine}</div>
    <div class="chips"${many && !t.open ? " hidden" : ""}>
      ${chip(t, "cover", "soft", "Soft cover", t.cover === "soft")}
      ${chip(t, "cover", "hard", "Hard cover", t.cover === "hard")}
      ${chip(t, "mod", "resistance", "Resistance", t.resistance)}
      ${chip(t, "mod", "exposed", "Exposed", t.exposed)}
      ${chip(t, "mod", "shredded", "Shredded", t.shredded)}
    </div>
  </section>`;
}

/** Short label for a target's cover / status chips when they're folded away. */
function statusBadge(t) {
  const on = [t.cover !== "none" && (t.cover === "soft" ? "SC" : "HC"), t.resistance && "Res", t.exposed && "Exp", t.shredded && "Shr"].filter(Boolean);
  return on.length ? esc(on.join(" ")) : "⚙";
}

/** Re-render without losing the field being typed in. */
function renderKeepFocus() {
  const f = document.activeElement;
  const key = f?.dataset && Object.keys(f.dataset)[0];
  const val = key ? f.dataset[key] : "";
  const pos = f?.selectionStart;
  render();
  if (!key) return;
  const el = app.querySelector(`[data-${key}="${CSS.escape(val)}"]`) ?? app.querySelector(`[data-${key}]`);
  if (el) { el.focus(); try { el.setSelectionRange(pos, pos); } catch { /* number inputs */ } }
}

function chip(t, kind, val, label, on) {
  return `<button class="chip${on ? " on" : ""}" data-chip="${kind}" data-val="${val}" data-tid="${esc(t.id)}">${label}</button>`;
}

function renderOptions() {
  const opts = S.A.options;
  const intro = S.A.kind === "unknown"
    ? `<p class="muted pad">No Lancer stats on <b>${esc(S.A.name)}</b>. Apply a Comp/Con build (Lancer Pilot Import) or name it after an NPC class and load the NPC data (Lancer NPC Sheets). You can still roll a custom attack.</p>`
    : "";
  const rows = opts.map((o) => optionRow(o)).join("");
  const custom = optionRow({ id: "custom", name: "Custom attack", sub: "any bonus and damage, any number of targets", ranges: [], damage: [] }, true);
  return `${intro}<div class="opts">${rows}${custom}</div>`;
}

function optionRow(o, isCustom = false) {
  const open = S.sel === o.id;
  const w = isCustom ? [] : warnings(o);
  const kindIcon = o.kind === "tech" ? "⌁" : o.melee ? "⚔" : isArea(o) ? "✸" : "⌖";
  const summary = isCustom ? "" : [rangeText(o), damageText(o.damage), o.kind === "tech" ? "vs E-Def" : o.smart ? "Smart: vs E-Def" : ""].filter(Boolean).join(" · ");
  return `<div class="opt${open ? " open" : ""}${w.length ? " warned" : ""}${o.blocked ? " blocked" : ""}">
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
  const t0 = S.targets[0];
  const many = S.targets.length > 1;
  const net = netAccuracy(o, t0);
  const parts = [];
  if (o.acc) parts.push(`${o.name.split(" (")[0]} ${o.acc > 0 ? `+${o.acc} acc` : `+${-o.acc} diff`}`);
  if (!many && coverDiff(o, t0)) parts.push(`${t0.cover} cover +${coverDiff(o, t0)} diff`);
  if (many && usesCover(o) && S.targets.some((t) => coverDiff(o, t))) parts.push("plus each target's cover");
  if (S.accAdj) parts.push(`yours ${S.accAdj > 0 ? `+${S.accAdj} acc` : `+${-S.accAdj} diff`}`);
  const shownNet = many ? (o.acc ?? 0) + S.accAdj : net;
  const customFields = isCustom ? `
    <div class="grid2">
      <label>Attack bonus <input type="number" inputmode="numeric" data-custom="bonus" value="${esc(S.custom.bonus)}" /></label>
      <label>Against <select data-custom="vs"><option value="evasion"${S.custom.vs === "evasion" ? " selected" : ""}>Evasion</option><option value="edef"${S.custom.vs === "edef" ? " selected" : ""}>E-Defense</option></select></label>
      <label>Damage <input type="text" data-custom="damage" placeholder="1d6+2" value="${esc(S.custom.damage)}" /></label>
      <label>Type <select data-custom="type">${["kinetic", "explosive", "energy", "burn", "heat"].map((t) => `<option${S.custom.type === t ? " selected" : ""}>${t}</option>`).join("")}</select></label>
    </div>` : "";
  const text = [o.onHit, o.onCrit && `On crit: ${o.onCrit.replace(/^on crit(ical hit)?:?\s*/i, "")}`].filter(Boolean).join(" ");
  const label = many ? `Roll vs ${S.targets.length} targets` : `Roll ${o.kind === "tech" ? "tech attack" : "attack"}`;
  return `<div class="ctl">
    ${customFields}
    ${text ? `<p class="fx">${esc(text)}</p>` : ""}
    <div class="acc">
      <button class="step" data-acc="-1" title="Difficulty">−</button>
      <div class="accv"><b>${accText(shownNet)}</b>${parts.length ? `<span class="muted">${esc(parts.join(", "))}</span>` : ""}</div>
      <button class="step" data-acc="1" title="Accuracy">+</button>
    </div>
    ${o.damage?.some((p) => p.type !== "heat") || isCustom ? `<label class="bonus">Bonus damage${many ? " (halved: several targets)" : ""} <input type="text" data-bonus placeholder="e.g. 1d6 or 2" value="${esc(S.bonusDamage)}" /></label>` : ""}
    <button class="roll" data-act="roll" ${S.busy || (many && !isArea(o)) || o.blocked ? "disabled" : ""}>${o.blocked ? esc(o.blocked) : label}</button>
  </div>`;
}

const outcomeWord = (o) => (o === "crit" ? "CRIT" : o === "hit" ? "HIT" : o === "miss" ? "MISS" : "?");

function renderResult() {
  const r = S.result;
  const many = r.rows.length > 1;
  const rows = r.rows.map((row) => {
    const a = row.attack, t = row.t;
    const nums = showNumbers(t);
    const accPart = a.net ? ` ${a.accMod >= 0 ? "+" : "−"} ${Math.abs(a.accMod)} <span class="muted">(${Math.abs(a.net)} ${a.net > 0 ? "acc" : "diff"}: d6 ${a.d6s.join(", ")})</span>` : "";
    const vs = `${row.vsName} ${row.def === null ? "?" : nums ? row.def : "?"}`;
    const outcome = row.outcome === "pending"
      ? `<div class="call">Did it hit? <button data-call="hit" data-tid="${esc(t.id)}">Hit</button><button data-call="crit" data-tid="${esc(t.id)}">Crit</button><button data-call="miss" data-tid="${esc(t.id)}">Miss</button></div>`
      : `<span class="outcome ${row.outcome === "miss" ? "err" : "ok"}${many ? " small" : ""}">${row.outcome === "crit" ? "CRITICAL HIT" : outcomeWord(row.outcome)}</span>`;
    const x = row.resolved;
    const total = [x.hp && `${x.hp} damage`, x.heat && `${x.heat} heat`, x.burn && `${x.burn} burn`].filter(Boolean).join(", ");
    const dmg = row.outcome === "pending" ? "" : row.damageShown
      ? `<div class="tot">${row.reliableOnly ? `<span class="muted">Reliable on a miss:</span> ` : ""}<b>${esc(total || "no damage")}</b>${x.notes.length ? ` <span class="muted">(${esc(x.notes.join(", "))})</span>` : ""}</div>` : "";
    const applied = r.applied?.find((y) => y.itemId === t.id);
    return `<div class="trow-result">
      ${many ? `<div class="tname">${esc(targetLabel(t))}</div>` : ""}
      <div class="atk">d20 <b>${a.d20}</b> ${a.bonus >= 0 ? "+" : "−"} ${Math.abs(a.bonus)}${accPart} = <b class="big">${a.total}</b> vs ${esc(vs)}</div>
      ${outcome}
      ${dmg}
      ${applied ? `<div class="muted">${esc(applied.events.join(", ") || "no change")}</div>` : ""}
    </div>`;
  }).join("");
  const pending = r.rows.some((row) => row.outcome === "pending");
  const selfApplied = r.applied?.find((y) => y.itemId === S.aId);
  const after = r.applied
    ? `${selfApplied ? `<div class="applied"><b>${esc(S.A.name)}</b>: ${esc(selfApplied.events.join(", ") || "no change")}</div>` : ""}
       <div class="row"><button data-act="undo" ${S.busy ? "disabled" : ""}>Undo</button><button data-act="again">New attack</button><button data-act="close">Close</button></div>`
    : pending ? `<div class="row"><button data-act="again">Back</button></div>`
    : `<div class="row"><button class="primary" data-act="apply" ${S.busy ? "disabled" : ""}>${r.effects.length ? "Apply" : "Done"}</button><button data-act="again">Back</button></div>`;
  return `<section class="result">
    <div class="opname">${esc(r.option.name)}${many ? ` <span class="muted">· damage rolled once for all targets</span>` : ""}</div>
    ${pending ? "" : renderDamageRoll(r)}
    ${rows}
    ${after}
  </section>`;
}

function renderDamageRoll(r) {
  const lines = [];
  const anyDamage = r.rows.some((row) => row.damageShown && !row.reliableOnly);
  if (anyDamage) {
    for (const p of r.damage.parts) lines.push(`<div>${esc(p.type)}: <b>${p.amount}</b> <span class="muted">${esc(p.detail)}</span></div>`);
    if (r.critDamage && r.rows.some((row) => row.outcome === "crit")) lines.push(`<div class="muted">Crit: ${esc(r.critDamage.parts.map((p) => `${p.type} ${p.amount}`).join(", "))} (higher of two rolls)</div>`);
  }
  const self = [];
  if (r.selfHeat) self.push(`${r.selfHeat} heat to ${esc(S.A.label || S.A.name)}${r.overkillHeat ? " (incl. Overkill)" : ""}`);
  if (r.option.loadingName) self.push(`${esc(r.option.loadingName)} unloaded`);
  if (r.option.gear?.max != null) self.push(`${esc(r.option.name)} uses a charge`);
  if (r.option.gear?.recharge) self.push(`${esc(r.option.name)} marked used`);
  const hit = r.rows.some((row) => row.outcome === "hit" || row.outcome === "crit");
  const crit = r.rows.some((row) => row.outcome === "crit");
  const text = hit ? [r.option.onHit, crit && r.option.onCrit].filter(Boolean).join(" ") : "";
  return `<div class="dmg">${lines.join("")}${self.length ? `<div class="muted">${self.join(" · ")}</div>` : ""}${text ? `<p class="fx">${esc(text)}</p>` : ""}</div>`;
}

// ---------- rolling ----------
/** Lancer: one attack roll per target, damage rolled once and dealt to every target that's hit. */
function doRoll() {
  const o = selected();
  if (!o) return;
  const targets = isArea(o) ? S.targets : S.targets.slice(0, 1);
  const rows = targets.map((t) => {
    const d = defense(t);
    const vsE = vsEdef(o);
    const def = d ? (vsE ? d.edef : d.evasion) ?? null : null;
    const attack = rollAttack(o.bonus ?? 0, netAccuracy(o, t), rng);
    let outcome = "pending";
    if (def !== null && def !== undefined) outcome = attack.total >= def ? (attack.total >= 20 ? "crit" : "hit") : "miss";
    return { t, attack, def, vsName: vsE ? "E-Def" : "Evasion", outcome };
  });
  const bonusDamage = S.bonusDamage;
  const damage = rollDamage(o, { crit: false, bonusDamage, rng });
  // A second roll for crits (PCs only: NPC damage is fixed). Each part keeps the higher of the two.
  let critDamage = null;
  if (S.A.pc && damage.parts.some((p) => !/^\d+$/.test(String(p.val)))) {
    const second = rollDamage(o, { crit: false, bonusDamage, rng });
    critDamage = {
      parts: damage.parts.map((p, i) => (second.parts[i]?.amount > p.amount ? second.parts[i] : p)),
      overkillHeat: second.overkillHeat,
    };
  }
  if (rows.length > 1) {
    // Several targets: bonus damage is halved.
    for (const set of [damage, critDamage].filter(Boolean)) {
      set.parts = set.parts.map((p) => (p.bonus ? { ...p, amount: Math.ceil(p.amount / 2), detail: `${p.detail}, halved` } : p));
    }
  }
  S.result = { option: o, rows, damage, critDamage, targetsUsed: targets };
  settle();
  syncMulti();
  render();
}

/** Once hit/miss is known for every target: work out every token change. */
function settle() {
  const r = S.result;
  const o = r.option;
  const effects = [];
  let critUsed = false;
  for (const row of r.rows) {
    const t = row.t;
    const d = defense(t);
    const mods = { ap: o.ap, resistance: t.resistance, exposed: t.exposed, shredded: t.shredded, armor: d ? d.armor ?? 0 : Number(t.manualArmor) || 0 };
    row.reliableOnly = false;
    let parts = [];
    if (row.outcome === "crit" && r.critDamage) { parts = r.critDamage.parts; critUsed = true; }
    else if (row.outcome === "hit" || row.outcome === "crit") parts = r.damage.parts;
    else if (row.outcome === "miss" && o.reliable) {
      const type = o.damage.find((p) => !["heat", "burn"].includes(p.type))?.type ?? "kinetic";
      parts = [{ type, amount: o.reliable }];
      row.reliableOnly = true;
    }
    row.damageShown = parts.length > 0 && row.outcome !== "pending";
    row.resolved = row.damageShown ? resolveDamage(parts, mods) : { hp: 0, heat: 0, burn: 0, notes: [] };
    const x = row.resolved;
    if (x.hp || x.heat || x.burn) effects.push({ itemId: t.id, hp: x.hp, heat: x.heat, burn: x.burn, npc: t.T?.kind === "npc" });
  }
  r.overkillHeat = (r.damage.overkillHeat ?? 0) + (critUsed ? r.critDamage.overkillHeat ?? 0 : 0);
  r.selfHeat = (o.selfHeat ?? 0) + r.overkillHeat;
  const g = o.gear;
  const useG = g && (g.max != null || g.recharge) ? g : undefined;
  const self = { itemId: S.aId, npc: S.A.kind === "npc", heat: r.selfHeat, untick: o.loadingName ? [o.loadingName] : [], useGear: useG };
  if (self.heat || self.untick.length || self.useGear) effects.push(self);
  r.effects = effects;
}

function summary(r) {
  const parts = r.rows.map((row) => {
    const t = row.t;
    const vs = `${row.vsName}${row.def !== null && showNumbers(t) ? ` ${row.def}` : ""}`;
    const out = row.outcome === "crit" ? "CRIT" : row.outcome === "hit" ? "hit" : "miss";
    const x = row.resolved;
    const dmg = [x.hp && `${x.hp} dmg`, x.heat && `${x.heat} heat`, x.burn && `${x.burn} burn`].filter(Boolean).join(", ");
    return `${t.T.name} ${row.attack.total} vs ${vs}, ${out}${dmg ? ` · ${dmg}` : ""}`;
  });
  return r.rows.length > 1
    ? `${S.A.name}: ${r.option.name} → ${parts.join("; ")}`
    : `${S.A.name} → ${parts[0].replace(/^(.*?) (\d+ vs)/, (m, n, rest) => `${n}: ${r.option.name} ${rest}`)}`;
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
    const names = { [S.aId]: S.A.name };
    for (const t of S.targets) names[t.id] = t.T?.name;
    r.applied = results.map((x) => ({ ...x, name: names[x.itemId] ?? "Token" }));
    r.results = results;
    const ev = r.applied.filter((x) => x.itemId !== S.aId).flatMap((x) => x.events);
    const destroyed = ev.some((e) => /destroyed|meltdown/i.test(e));
    // structureLost / stressLost per token, so a Structure/Stress roller can listen for them.
    const losses = r.applied.filter((x) => x.structureLost || x.stressLost)
      .map((x) => ({ itemId: x.itemId, structureLost: x.structureLost ?? 0, stressLost: x.stressLost ?? 0, ...(x.npcExposed ? { npcExposed: true } : {}) }));
    const allMissed = r.rows.every((row) => row.outcome === "miss");
    await send({ type: "log", text: `${summary(r)}${ev.length ? ` (${ev.join(", ")})` : ""}`, variant: destroyed ? "ERROR" : allMissed ? "DEFAULT" : "INFO", losses }, "ALL");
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
    await send({ type: "log", text: `Undone: ${r.option.name} (${S.A.name} → ${r.rows.map((row) => row.t.T.name).join(", ")})` }, "ALL");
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
    syncMulti();
    render();
    return;
  }
  if (el.dataset.chip) {
    const t = byTid(el.dataset.tid);
    if (!t) return;
    const v = el.dataset.val;
    if (el.dataset.chip === "cover") t.cover = t.cover === v ? "none" : v;
    else t[v] = !t[v];
    render();
    return;
  }
  if (el.dataset.topen) {
    const t = byTid(el.dataset.topen);
    if (t) { t.open = !t.open; render(); }
    return;
  }
  if (el.dataset.remove) {
    S.targets = S.targets.filter((t) => t.id !== el.dataset.remove);
    syncMulti();
    render();
    return;
  }
  if (el.dataset.acc) { S.accAdj += Number(el.dataset.acc); render(); return; }
  if (el.dataset.call) {
    const row = S.result?.rows.find((x) => x.t.id === el.dataset.tid);
    if (row) { row.outcome = el.dataset.call; settle(); render(); }
    return;
  }
  const act = el.dataset.act;
  if (act === "roll") doRoll();
  else if (act === "apply") apply();
  else if (act === "undo") undo();
  else if (act === "again") { S.result = null; S.error = ""; await load(); syncMulti(); render(); }
  else if (act === "close") close();
  else if (act === "swap") swap();
});

app.addEventListener("input", (e) => {
  const el = e.target;
  if (el.dataset.custom) S.custom[el.dataset.custom] = el.value;
  else if ("bonus" in el.dataset) S.bonusDamage = el.value;
  else if ("armor" in el.dataset) {
    const t = byTid(el.dataset.armor);
    if (t) t.manualArmor = el.value;
  }
});
app.addEventListener("change", (e) => {
  if (e.target.tagName === "SELECT") { syncMulti(); render(); }
});

document.addEventListener("keydown", (e) => { if (e.key === "Escape") close(); });

async function close() {
  await send({ type: "done" }, "LOCAL");
  await OBR.popover.close(POPOVER_ID);
}

async function swap() {
  if (S.targets.length !== 1) return;
  const oldA = S.aId;
  S.aId = S.targets[0].id;
  S.targets = [newTarget(oldA)];
  S.sel = null; S.result = null; S.accAdj = 0;
  await send({ type: "again", attackerId: S.aId, targetIds: [oldA] }, "LOCAL");
  if (await load()) { syncMulti(); render(); }
}

// ---------- start ----------
OBR.onReady(async () => {
  applyTheme(OBR);
  S.isGM = (await OBR.player.getRole()) === "GM";
  OBR.broadcast.onMessage(CHANNEL, (ev) => {
    if (ev.data?.type === "geometry") onGeometry(ev.data.targets);
  });
  if (await load()) {
    if (S.A.options.length === 0) S.sel = "custom";
    syncMulti();
    render();
  }
  OBR.scene.items.onChange(async (items) => {
    if (S.busy) return;
    const byId = new Map(items.map((i) => [i.id, i]));
    const a = byId.get(S.aId);
    if (!a || S.targets.some((t) => !byId.get(t.id))) return;
    // Keep tracker-dependent warnings (Loading) fresh without losing the dialog's state.
    const npcData = loadNpcData(localStorage);
    attackerItem = a;
    S.A = describeToken(a, { npcData, isGM: S.isGM });
    for (const t of S.targets) t.T = describeToken(byId.get(t.id), { npcData, isGM: S.isGM });
    const focused = document.activeElement;
    if (focused && (focused.tagName === "INPUT" || focused.tagName === "SELECT")) return;
    render();
  });
});
