import OBR from "./vendor/obr-sdk.js";
import { loadCore, tagText, damageText, rangeText } from "./pilot.js";
import { POPOVER_ID, BUILD_KEY, TRACKERS_KEY, HIDDEN_KEY, OVERCHARGE_COSTS, esc, loadPilots, applyTheme } from "./common.js";
import {
  readGear, changeGear, limitedOf, isLimited, isIndestructible, rechargeOf, pcGearKeys, applyGearAction, rollRecharges, rechargeText,
  fullRepair, gearBarHTML, gearCardClass, gearSummaryHTML, wireGear,
} from "./gear-state.js";

const $ = (id) => document.getElementById(id);
const itemId = new URL(location.href).searchParams.get("item");
let core = null;
let item = null;
let isGM = false;
let gear = readGear(null); // destroyed / Limited / Recharge state on the token (gear-state.js)
let gearOnSheet = [];      // gear controls shown this render
let lastRoll = "";         // result of the last "Roll recharge"

// ---------- rules text ----------
// Lancer data uses a little HTML (<br>, <ul>, <b>...). Keep only those tags, with no attributes.
const SAFE = /&lt;(\/?)(br|ul|ol|li|b|i|em|strong|p|u)\s*\/?&gt;/gi;
const html = (s) => esc(String(s ?? "")).replace(SAFE, "<$1$2>").replace(/\[\[|\]\]/g, "");

/** The definition of an item: core book data, else the text that came with the build. */
function defOf(kind, x) {
  if (!x) return null;
  const fromCore = core?.[kind]?.get(x.id);
  if (fromCore) return fromCore;
  if (x.d) return x.d;
  // The token copy may have had LCP text trimmed; this browser may still have the full pilot.
  const local = loadPilots()[build()?.pilot?.id];
  if (local) {
    const pools = [local.talents, local.coreBonuses, local.gear, local.skills, ...local.mechs.flatMap((m) => [m.weapons, m.systems, [m.frame]])];
    for (const pool of pools) {
      const hit = (pool ?? []).find((y) => y.id === x.id && y.d);
      if (hit) return hit.d;
      const mod = (pool ?? []).find((y) => y.mod?.id === x.id && y.mod.d);
      if (mod) return mod.mod.d;
    }
  }
  return null;
}

const build = () => item?.metadata?.[BUILD_KEY];

/**
 * Gear controls for a weapon, system or piece of pilot gear. Anyone in the room can use them, like the trackers.
 * limitedBonus: the mech's +Limited from ENG (mech gear only).
 */
function gearFor(key, x, { destroyable, limitedBonus = 0 }) {
  const tags = [...(x.tags ?? []), ...(x.profiles ?? []).flatMap((p) => p.tags ?? [])];
  let max = limitedOf(tags);
  if (max != null) max += limitedBonus;
  else if (isLimited(tags) && x.maxUses) max = x.maxUses; // e.g. "Limited 2d6", rolled in Comp/Con
  const info = { key, destroyable: destroyable && !isIndestructible(tags), max, recharge: rechargeOf(tags) };
  if (!info.destroyable && info.max == null && !info.recharge) return null;
  gearOnSheet.push(info);
  return { bar: gearBarHTML(gear, info, true), cls: gearCardClass(gear, info) };
}

function actionsHTML(list) {
  return (list ?? []).map((a) => `<div class="act"><span class="an">${esc(a.name ?? "")}</span>${a.activation ? ` <span class="sub">(${esc(a.activation)})</span>` : ""}${a.trigger ? `<div><i>Trigger:</i> ${html(a.trigger)}</div>` : ""}${a.detail ? `<div>${html(a.detail)}</div>` : ""}</div>`).join("");
}

function card({ name, meta = "", tags = [], line = "", body = "", cls = "", open = false, gear: g = null }) {
  const t = tags.filter(Boolean);
  return `<article class="feat ${cls} ${g?.cls ?? ""}">
    <header><span class="fname">${esc(name)}</span>${meta ? `<span class="meta">${esc(meta)}</span>` : ""}</header>
    ${g?.bar ?? ""}
    ${line ? `<div class="wline">${line}</div>` : ""}
    ${t.length ? `<div class="tags">${t.map(esc).join(" · ")}</div>` : ""}
    ${body ? (open ? `<div class="body">${body}</div>` : `<details class="body"><summary>Details</summary>${body}</details>`) : ""}
  </article>`;
}

// ---------- trackers ----------
function trackersHTML() {
  const list = item?.metadata?.[TRACKERS_KEY];
  if (!Array.isArray(list) || !list.length) return "";
  if (!isGM && item.metadata[HIDDEN_KEY]) return "";
  const STATIC = /^(armor|evasion|e ?def|speed)$/i; // shown in the stat grid instead
  return `<div class="trackers">${list.map((t, i) => {
    if (STATIC.test(String(t.name ?? "").replace("-", " "))) return "";
    const name = esc(t.name || "");
    if (t.variant === "checkbox") {
      return `<label class="trk"><span class="n">${name}</span><input type="checkbox" data-trk="${i}" data-f="checked" ${t.checked ? "checked" : ""}/></label>`;
    }
    const isOC = /^overcharge$/i.test(t.name ?? "");
    const max = t.variant === "value-max" ? `<span class="max">/ ${esc(t.max)}</span>`
      : isOC ? `<span class="max">next costs <b>${esc(OVERCHARGE_COSTS[Math.max(0, Math.min(3, Number(t.value) || 0))])}</b> heat</span>` : "";
    return `<div class="trk"><span class="n">${name}</span>
      <button data-step="${i}" data-d="-1">−</button>
      <input type="number" data-trk="${i}" data-f="value" value="${esc(t.value)}"/>${max}
      <button data-step="${i}" data-d="1">+</button></div>`;
  }).join("")}</div>`;
}

async function setTracker(index, field, value) {
  await OBR.scene.items.updateItems([itemId], (items) => {
    const list = items[0]?.metadata?.[TRACKERS_KEY];
    if (Array.isArray(list) && list[index]) list[index][field] = value;
  });
}

// ---------- sections ----------
function statGrid(pairs) {
  return `<div class="stats">${pairs.filter(([, v]) => v !== undefined && v !== null).map(([k, v]) => `<div class="stat"><div class="k">${esc(k)}</div><div class="v">${esc(v)}</div></div>`).join("")}</div>`;
}

function frameHTML(m) {
  const f = defOf("frames", m.frame) ?? {};
  const traits = (f.traits ?? []).map((t) => card({ name: t.name, meta: t.use && t.use !== "Unlimited" ? t.use : "", body: html(t.description) + actionsHTML(t.actions), open: true })).join("");
  const cs = f.core_system;
  let coreHTML = "";
  if (cs) {
    const body = [
      cs.passive_name || cs.passive_effect ? `<p><b>${esc(cs.passive_name ?? "Passive")}</b> (passive)</p>${html(cs.passive_effect)}` : "",
      cs.active_name || cs.active_effect ? `<p><b>${esc(cs.active_name ?? "Active")}</b>${cs.activation ? ` (${esc(cs.activation)})` : ""}</p>${html(cs.active_effect)}` : "",
      cs.deactivation ? `<p><i>Deactivation:</i> ${html(cs.deactivation)}</p>` : "",
    ].join("");
    coreHTML = card({ name: `Core: ${cs.name ?? ""}`, meta: cs.use ?? "", body, cls: "picked", open: true });
  }
  if (!traits && !coreHTML) return m.frame.cut ? `<div class="sub">Frame text was too long for the token. Load this pilot's export in this browser to see it.</div>` : "";
  return `<h2>Frame</h2><div class="group">${traits}${coreHTML}</div>`;
}

function weaponHTML(w, key, limitedBonus) {
  const d = defOf("weapons", w) ?? {};
  const line = [
    w.damage ? `<span><b>Damage</b> ${esc(w.damage)}</span>` : "",
    w.range ? `<span><b>Range</b> ${esc(w.range)}</span>` : "",
  ].join("");
  const prof = (w.profiles ?? []).map((p) => `<p><b>${esc(p.name)}:</b> ${esc([p.damage, p.range, ...(p.tags ?? [])].filter(Boolean).join(" · "))}</p>`).join("");
  const profText = (d.profiles ?? []).map((p) => (p.effect || p.on_hit ? `<p><b>${esc(p.name)}</b></p>${p.effect ? html(p.effect) : ""}${p.on_hit ? `<p><i>On hit:</i> ${html(p.on_hit)}</p>` : ""}` : "")).join("");
  let modHTML = "";
  if (w.mod) {
    const md = defOf("mods", w.mod) ?? {};
    modHTML = `<p><b>Mod: ${esc(w.mod.name)}</b></p>${html(md.effect)}`;
  }
  const body = [
    prof,
    d.effect ? html(d.effect) : "",
    d.on_attack ? `<p><i>On attack:</i> ${html(d.on_attack)}</p>` : "",
    d.on_hit ? `<p><i>On hit:</i> ${html(d.on_hit)}</p>` : "",
    d.on_crit ? `<p><i>On crit:</i> ${html(d.on_crit)}</p>` : "",
    profText, actionsHTML(d.actions), modHTML,
  ].join("");
  return card({
    name: w.name + (w.mod ? ` + ${w.mod.name}` : ""),
    meta: [w.mount, [w.size, w.type].filter(Boolean).join(" ")].filter(Boolean).join(" · "),
    tags: w.tags, line, body, gear: gearFor(key, w, { destroyable: true, limitedBonus }),
  });
}

function systemHTML(s, key, limitedBonus) {
  const d = defOf("systems", s) ?? {};
  const body = [d.effect ? html(d.effect) : "", actionsHTML(d.actions),
    ...(d.deployables ?? []).map((x) => `<div class="act"><span class="an">${esc(x.name)}</span> <span class="sub">${esc([x.type, x.size ? `Size ${x.size}` : "", x.hp ? `HP ${x.hp}` : "", x.evasion ? `Evasion ${x.evasion}` : "", x.edef ? `E-Def ${x.edef}` : ""].filter(Boolean).join(" · "))}</span>${x.detail ? `<div>${html(x.detail)}</div>` : ""}</div>`)].join("");
  const meta = [s.integrated ? "Integrated" : "", s.sp ? `${s.sp} SP` : ""].filter(Boolean).join(" · ");
  return card({ name: s.name, meta, tags: s.tags, body, gear: gearFor(key, s, { destroyable: true, limitedBonus }) });
}

function talentHTML(t) {
  const d = defOf("talents", t) ?? {};
  const ranks = (d.ranks ?? []).map((r, i) => `<div class="rank${i < t.rank ? "" : " locked"}"><span class="rn">${["I", "II", "III"][i] ?? i + 1}. ${esc(r.name ?? "")}</span>${html(r.description)}</div>`).join("");
  return card({ name: `${t.name} ${["I", "II", "III"][t.rank - 1] ?? t.rank}`, body: ranks });
}

/** Talents get their own fold-away section, ahead of the rest of the pilot's details. */
function talentsHTML(p) {
  const names = p.talents.map((t) => `${t.name} ${["I", "II", "III"][t.rank - 1] ?? t.rank}`).join(", ");
  return `<details class="cat"><summary>Talents <span class="sub">${esc(names)}</span></summary><div class="group">${p.talents.map(talentHTML).join("")}</div></details>`;
}

function pilotHTML(p, onFoot) {
  const out = [];
  if (p.talents?.length) out.push(talentsHTML(p));
  if (onFoot) {
    const s = p.foot ?? {};
    out.push(statGrid([["HP", s.hp], ["Armor", s.armor], ["Evasion", s.evasion], ["E-Def", s.edef], ["Speed", s.speed], ["Sensors", s.sensors], ["Save", s.save], ["Grit", `+${p.grit}`]]));
  }
  if (p.skills?.length) {
    out.push(`<h2>Skill triggers</h2><div class="chips">${p.skills.map((s) => `<span class="chip" title="${esc(defOf("skills", s)?.description ?? s.d?.description ?? "")}">${esc(s.name)} <b>+${2 * s.rank}</b></span>`).join("")}</div>`);
  }
  if (p.coreBonuses?.length) {
    out.push(`<h2>Core bonuses</h2><div class="group">${p.coreBonuses.map((c) => card({ name: c.name, body: html((defOf("core_bonuses", c) ?? {}).effect) })).join("")}</div>`);
  }
  if (p.gear?.length) {
    const keys = pcGearKeys(build()).gear;
    out.push(`<h2>Pilot gear</h2><div class="group">${p.gear.map((g, i) => {
      const d = defOf("pilot_gear", g) ?? {};
      const line = [g.damage ? `<span><b>Damage</b> ${esc(g.damage)}</span>` : "", g.range ? `<span><b>Range</b> ${esc(g.range)}</span>` : ""].join("");
      return card({ name: g.name, meta: g.kind, tags: g.tags ?? [], line, body: html(d.effect || d.description) + actionsHTML(d.actions), gear: gearFor(keys[i], g, { destroyable: false }) });
    }).join("")}</div>`);
  }
  return out.join("");
}

function render() {
  const b = build();
  if (!b) {
    document.body.innerHTML = `<div class="empty"><b>This token has no Comp/Con build.</b><div class="muted">Apply one from Lancer Pilot Import first.</div><div class="row"><button id="close">Close</button></div></div>`;
    $("close").onclick = () => OBR.popover.close(POPOVER_ID);
    return;
  }
  const p = b.pilot, m = b.mech;
  const scroll = document.querySelector(".scroll")?.scrollTop ?? 0;
  const title = m ? m.name : p.callsign;
  const sub = m
    ? `${p.callsign}${p.name ? ` (${p.name})` : ""} · ${m.frame.name}${m.frame.mechtype?.length ? ` · ${m.frame.mechtype.join("/")}` : ""} · LL${p.level}`
    : `${p.name || "Pilot"} on foot · LL${p.level}${p.background ? ` · ${p.background}` : ""}`;
  const parts = [];
  gearOnSheet = [];
  const keys = pcGearKeys(b);
  if (m) {
    const s = m.stats ?? {};
    parts.push(statGrid([
      ["HP", s.hp], ["Heat cap", s.heat], ["Structure", s.structure], ["Stress", s.stress],
      ["Armor", s.armor], ["Evasion", s.evasion], ["E-Def", s.edef], ["Speed", s.speed],
      ["Sensors", s.sensors], ["Save", s.save], ["Tech atk", s.tech !== undefined ? `+${s.tech}` : undefined], ["Repairs", s.repairs],
      ["Grit", `+${p.grit}`], ["Size", s.size], ["Limited", s.limited ? `+${s.limited}` : undefined], ["SP", s.sp],
    ]));
    parts.push(frameHTML(m));
    const lb = Number(s.limited) || 0;
    if (m.weapons?.length) parts.push(`<h2>Weapons</h2><div class="group">${m.weapons.map((w, i) => weaponHTML(w, keys.weapons[i], lb)).join("")}</div>`);
    if (m.systems?.length) parts.push(`<h2>Systems</h2><div class="group">${m.systems.map((x, i) => systemHTML(x, keys.systems[i], lb)).join("")}</div>`);
    parts.push(`<details class="cat"><summary>Pilot: ${esc(p.callsign)}</summary>${pilotHTML(p, true)}</details>`);
  } else {
    parts.push(pilotHTML(p, true));
  }
  document.body.innerHTML = `<div class="sheet">
    <div class="top">
      <div class="title"><h1>${esc(title)}</h1><button class="close" id="close" title="Close">✕</button></div>
      <div class="sub">${esc(sub)}${p.player ? ` · ${esc(p.player)}` : ""}</div>
      <div class="hase"><span>HULL ${p.hase[0]}</span><span>AGI ${p.hase[1]}</span><span>SYS ${p.hase[2]}</span><span>ENG ${p.hase[3]}</span></div>
      ${trackersHTML()}
    </div>
    <div class="scroll">${gearSummaryHTML(gear, gearOnSheet, true, lastRoll)}${parts.join("")}
      <div class="sub">Imported from Comp/Con${b.at ? ` ${new Date(b.at).toLocaleDateString()}` : ""}${m?.statsFrom === "calculated" ? ". Stats calculated from the build" : ""}.</div>
    </div>
  </div>`;
  document.querySelector(".scroll").scrollTop = scroll;
  $("close").onclick = () => OBR.popover.close(POPOVER_ID);
  wireTrackers();
  wireGear(document, {
    onAction: (act, key, max) => { lastRoll = ""; saveGear((g) => applyGearAction(g, act, key, max)); },
    onAll: async (what) => {
      if (what === "roll") {
        let r;
        await saveGear((g) => { r = rollRecharges(g, gearOnSheet); });
        lastRoll = rechargeText(r);
        render();
        OBR.notification.show(`${build()?.mech?.name ?? build()?.pilot?.callsign ?? "Mech"} recharge: ${lastRoll}`, "INFO").catch(() => {});
      } else if (what === "repair") {
        lastRoll = "";
        await saveGear(fullRepair);
      }
    },
  });
}

async function saveGear(fn) {
  let next = gear;
  await OBR.scene.items.updateItems([itemId], (items) => {
    for (const it of items) next = changeGear(it, fn);
  });
  gear = next;
}

function wireTrackers() {
  document.querySelectorAll("[data-step]").forEach((btn) => {
    btn.onclick = () => {
      const i = Number(btn.dataset.step);
      const t = item.metadata[TRACKERS_KEY][i];
      let v = (Number(t.value) || 0) + Number(btn.dataset.d);
      if (t.variant === "value-max") v = Math.max(0, Math.min(v, Number(t.max) || v));
      if (/^overcharge$/i.test(t.name ?? "")) v = Math.max(0, Math.min(3, v));
      setTracker(i, "value", v);
    };
  });
  document.querySelectorAll("input[data-trk]").forEach((inp) => {
    inp.onchange = () => {
      const i = Number(inp.dataset.trk);
      if (inp.dataset.f === "checked") setTracker(i, "checked", inp.checked);
      else setTracker(i, "value", Number(inp.value) || 0);
    };
  });
}

OBR.onReady(async () => {
  applyTheme(OBR);
  try { isGM = (await OBR.player.getRole()) === "GM"; } catch { /* player */ }
  try { core = await loadCore(); } catch (err) { console.error(err); }
  const [found] = await OBR.scene.items.getItems([itemId]);
  item = found;
  if (!item) { OBR.popover.close(POPOVER_ID); return; }
  gear = readGear(item);
  render();
  OBR.scene.items.onChange((items) => {
    const next = items.find((i) => i.id === itemId);
    if (!next) { OBR.popover.close(POPOVER_ID); return; }
    const focused = document.activeElement?.matches?.("input[type=number]");
    item = next;
    gear = readGear(item);
    if (!focused) render();
  });
});
