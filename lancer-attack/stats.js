// Pure Lancer attack logic: reading a token's stats and attack options (Comp/Con builds from
// Lancer Pilot Import, NPCs Rebaked data from Lancer NPC Sheets), rolling, and working out
// what a hit does to the target's Owl Trackers. No Owlbear calls, so it can be tested alone.

export const PILOT_BUILD_KEY = "ringbearer-pilot-import/build"; // item metadata (Lancer Pilot Import)
export const NPC_SHEET_KEY = "ringbearer-npc-sheets/npc";       // item metadata (Lancer NPC Sheets)
export const NPC_DATA_KEY = "ringbearer-npc-sheets/data";       // localStorage (Lancer NPC Sheets)
export const AURA_CONFIG_KEY = "ringbearer-auras/config";       // item metadata (Lancer Auras): { size }
export const TRACKERS_KEY = "com.owl-trackers/trackers";
export const HIDDEN_KEY = "com.owl-trackers/hidden";
const TEMPLATE_NAMES = ["Veteran", "Ultra"];
import { readGear, pcGearKeys, limitedOf, rechargeOf, cantUse } from "./gear-state.js";

export const norm = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "");
const num = (x, d = 0) => (Number.isFinite(Number(x)) ? Number(x) : d);
export const tokenName = (item) => item?.text?.plainText?.trim() || item?.name?.trim() || "Token";

// ---------- NPC data ----------
export function loadNpcData(storage) {
  try {
    const raw = storage?.getItem(NPC_DATA_KEY);
    const d = raw ? JSON.parse(raw) : null;
    return d && Array.isArray(d.classes) ? d : null;
  } catch { return null; }
}

function getClass(data, name) {
  if (!data || !name) return null;
  const n = String(name).toLowerCase();
  if (n === "grunt") return data.grunt;
  return data.classes.find((c) => c.name.toLowerCase() === n) ?? null;
}

/** Same rules as Lancer NPC Sheets: "Assault T2 (B)", "Veteran Sniper 3". */
export function guessNpc(data, name) {
  const lower = ` ${String(name).toLowerCase().replace(/[^a-z0-9]+/g, " ")} `;
  const names = [...data.classes.map((c) => c.name), "Grunt"].sort();
  const cls = names.find((c) => lower.includes(` ${c.toLowerCase()} `)) ?? null;
  const m = lower.match(/ (?:t|tier )([123]) /);
  return {
    cls, tier: m ? Number(m[1]) : 1,
    templates: TEMPLATE_NAMES.filter((t) => lower.includes(` ${t.toLowerCase()} `)),
    picks: [], hidden: [], used: [], gruntType: null,
  };
}

export function npcForItem(data, item) {
  if (!data) return null;
  const saved = item?.metadata?.[NPC_SHEET_KEY];
  if (saved?.cls) return { picks: [], hidden: [], templates: [], used: [], tier: 1, ...saved, saved: true };
  for (const n of [item?.text?.plainText, item?.name]) {
    if (!n) continue;
    const g = guessNpc(data, n);
    if (g.cls) return g;
  }
  return null;
}

/** The NPC's features: base systems, taken picks (hidden ones only for the GM) and template features. */
export function npcFeatures(data, npc, isGM) {
  const cls = getClass(data, npc?.cls);
  if (!cls) return [];
  const picks = new Set(npc.picks ?? []);
  const hidden = new Set(npc.hidden ?? []);
  const out = [];
  const walk = (doc, scope, extra) => {
    for (const g of doc.groups ?? []) {
      const title = (g.title || "").toUpperCase();
      if (doc === data.grunt && g.sub && g.sub !== npc.gruntType) continue;
      if (title.includes("TACTIC") || title.includes("OPFOR")) continue;
      const pickable = title.includes("OPTIONAL") || title.includes("GENERAL VETERAN") || title.includes("ULTRA SYSTEMS");
      let feats = (g.features ?? []).map((f) => ({ f, scope: `${scope}/${g.title}` }));
      if (extra && title.includes("GENERAL VETERAN")) feats = [...extra.map((f) => ({ f, scope: "Veteran/class" })), ...feats];
      for (const e of feats) {
        const key = `${e.scope}:${e.f.name}`;
        if (pickable && !picks.has(key)) continue;
        if (pickable && hidden.has(key) && !isGM) continue;
        out.push(e.f);
      }
    }
  };
  walk(cls, cls.name);
  if (cls !== data.grunt) {
    for (const t of npc.templates ?? []) {
      const tdoc = data.templates?.find((x) => x.name.toLowerCase() === String(t).toLowerCase());
      if (tdoc) walk(tdoc, t, t === "Veteran" ? cls.veteranTrait ?? [] : null);
    }
  }
  return out;
}

/** "3/4/5" -> the value for this tier; anything else unchanged. */
export function tierValue(s, tier) {
  const str = String(s ?? "").trim();
  const parts = str.split("/");
  if (parts.length === 3 && parts.every((p) => /^[+-]?\d+$/.test(p.trim()))) return parts[tier - 1].trim();
  return str;
}

function parseSize(s) {
  const str = String(s ?? "1");
  if (/^1\/2/.test(str)) return 0.5;
  const n = parseFloat(str);
  return Number.isFinite(n) && n > 0 ? n : 1;
}

/** Plain text from book markup (**bold**, {icon}). */
export function plain(text, tier = 0) {
  let s = String(text ?? "").replace(/\*\*/g, "").replace(/\{([a-z]+) ?\}/g, (m, w) => ` ${w}`).replace(/\s+/g, " ").trim();
  if (tier) s = s.replace(/(^|[^\d/])(\d+)\/(\d+)\/(\d+)(?![\d/])/g, (m, pre, a, b, c) => pre + [a, b, c][tier - 1]);
  return s;
}

const RANGE_TYPES = ["Range", "Threat", "Line", "Cone", "Blast", "Burst"];
const DAMAGE_TYPES = ["kinetic", "explosive", "energy", "burn", "heat", "variable"];
const WEAPON_HEAD = /^(Auxiliary|Main|Heavy|Superheavy)\s+(CQB|Rifle|Cannon|Launcher|Melee|Nexus)\b/i;

/** Turn one NPC feature into an attack option, or null if it isn't one. */
export function npcOption(f, tier) {
  const tags = f.tags ?? [];
  const joined = tags.join(", ");
  const isWeapon = WEAPON_HEAD.test(tags[0] ?? "");
  const isTech = !isWeapon && /\b(Quick|Full) Tech\b/i.test(joined);
  if (!isWeapon && !isTech) return null;
  const segs = joined.split(/[,[\]]/).map((s) => s.trim()).filter(Boolean);
  let bonus = null, acc = 0;
  const ranges = [];
  const damage = [];
  const flags = {};
  for (const seg of segs) {
    let m = seg.match(/^([+-]\d+(?:\/[+-]?\d+\/[+-]?\d+)?)\s*(accuracy|difficulty)?$/i);
    if (m) {
      const v = num(tierValue(m[1], tier));
      if (!m[2]) bonus ??= v;
      else acc += /acc/i.test(m[2]) ? v : -v;
      continue;
    }
    m = seg.match(/^(Range|Threat|Line|Cone|Blast|Burst)\s+([\d/]+)$/i);
    if (m) { ranges.push({ type: cap(m[1]), val: num(tierValue(m[2], tier)) }); continue; }
    m = seg.match(/^Reliable\s+([\d/]+)$/i);
    if (m) { flags.reliable = num(tierValue(m[1], tier)); continue; }
    m = seg.match(/^(?:heat\s+([\d/]+)|([\d/]+)\s+heat)\s*\(self\)$/i);
    if (m) { flags.selfHeat = num(tierValue(m[1] ?? m[2], tier)); continue; }
    m = seg.match(/^Recharge\s+(\d)\+?$/i);
    if (m) { flags.recharge = Number(m[1]); continue; }
    if (/^(AP|Armor[- ]Piercing)$/i.test(seg)) { flags.ap = true; continue; }
    if (/^Smart$/i.test(seg)) { flags.smart = true; continue; }
    if (/^Seeking$/i.test(seg)) { flags.seeking = true; continue; }
    if (/^Arcing$/i.test(seg)) { flags.arcing = true; continue; }
    if (/^Loading$/i.test(seg)) { flags.loading = true; continue; }
    if (/^Overkill$/i.test(seg)) { flags.overkill = true; continue; }
    if (/^Melee$/i.test(seg)) { flags.melee = true; continue; }
    if (/\b(kinetic|explosive|energy|burn|heat|variable)\b/i.test(seg) || /^X\b/.test(seg)) {
      for (const part of seg.split("+")) {
        const p = part.trim().match(/^([\dX/d+-]+)\s+(kinetic|explosive|energy|burn|heat|variable)$/i);
        if (!p) continue;
        const v = tierValue(p[1], tier);
        damage.push({ val: /^\d+$/.test(v) ? Number(v) : v, type: p[2].toLowerCase() });
      }
    }
  }
  const head = tags[0]?.match(WEAPON_HEAD);
  if (head && /melee/i.test(head[2])) flags.melee = true;
  if (isTech) {
    flags.tech = true;
    // "On a success, they take 3/4/5 heat": count it as heat damage on a hit.
    const body = (f.body ?? []).join(" ");
    const h = body.match(/take \*\*([\d/]+)\*\*\s*\{heat ?\}/i);
    if (h) damage.push({ val: num(tierValue(h[1], tier)), type: "heat" });
  }
  const body = (f.body ?? []).map((p) => plain(p, tier));
  const onCrit = body.filter((p) => /^on crit/i.test(p)).join(" ");
  const onHit = body.filter((p) => !/^on crit/i.test(p)).join(" ");
  return {
    id: `npc:${f.name}`, rawTags: tags, name: String(f.name).replace(/^["“]|["”]$/g, ""),
    kind: isTech ? "tech" : "weapon", sub: (tags[0] ?? "").split(",")[0].trim(),
    bonus: bonus ?? 0, rollable: isWeapon || bonus !== null, acc,
    damage, ranges, ...flags, onHit, onCrit,
    loadingName: flags.loading ? String(f.name).replace(/^["“]|["”]$/g, "").trim() : undefined,
  };
}
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();

// ---------- Comp/Con builds ----------
/** "1d6+2 Kinetic + 2 Heat" -> [{ val: "1d6+2", type: "kinetic" }, { val: 2, type: "heat" }] */
export function parseDamageText(text) {
  const out = [];
  for (const part of String(text ?? "").split(/\s\+\s/)) {
    const m = part.trim().match(/^(\S+)\s+(\w+)$/);
    if (!m) continue;
    const type = m[2].toLowerCase();
    if (!DAMAGE_TYPES.includes(type)) continue;
    out.push({ val: /^\d+$/.test(m[1]) ? Number(m[1]) : m[1], type });
  }
  return out;
}

export function parseRangeText(text) {
  const out = [];
  for (const part of String(text ?? "").split(",")) {
    const m = part.trim().match(/^(\w+)\s+(\d+)$/);
    if (m && RANGE_TYPES.map((t) => t.toLowerCase()).includes(m[1].toLowerCase())) out.push({ type: cap(m[1]), val: Number(m[2]) });
  }
  return out;
}

function tagFlags(tags) {
  const f = { acc: 0 };
  for (const t of tags ?? []) {
    let m;
    if (/^Accurate$/i.test(t)) f.acc += 1;
    else if (/^Inaccurate$/i.test(t)) f.acc -= 1;
    else if (/armor[- ]piercing|^AP$/i.test(t)) f.ap = true;
    else if (/^Smart$/i.test(t)) f.smart = true;
    else if (/^Seeking$/i.test(t)) f.seeking = true;
    else if (/^Arcing$/i.test(t)) f.arcing = true;
    else if (/^Overkill$/i.test(t)) f.overkill = true;
    else if (/^Loading$/i.test(t)) f.loading = true;
    else if ((m = t.match(/^Reliable\s+(\d+)/i))) f.reliable = Number(m[1]);
    else if ((m = t.match(/^Heat\s+(\d+)\s*\(self\)/i))) f.selfHeat = Number(m[1]);
  }
  return f;
}

/** Attack options for a Comp/Con weapon (one per profile). */
export function pcWeaponOptions(w, index, attackBonus) {
  const base = w.tags ?? [];
  const profiles = w.profiles?.length ? w.profiles : [null];
  return profiles.map((p, pi) => {
    const tags = p ? [...base, ...(p.tags ?? [])] : base;
    const flags = tagFlags(tags);
    const melee = /melee/i.test(w.type ?? "") || (!p && /threat/i.test(w.range ?? "") && !/range/i.test(w.range ?? ""));
    return {
      id: `pc:${index}:${pi}`,
      name: p && w.profiles.length > 1 ? `${w.name} (${p.name})` : w.name,
      kind: "weapon", sub: [w.size, w.type].filter(Boolean).join(" "),
      bonus: attackBonus, rollable: true,
      damage: parseDamageText(p ? p.damage : w.damage),
      ranges: parseRangeText(p ? p.range : w.range),
      ...flags, melee: melee || undefined,
      tags: tags.filter(Boolean),
      mod: w.mod?.name,
      onHit: w.d?.on_hit ?? "", onCrit: w.d?.on_crit ?? "",
      loadingName: flags.loading ? w.name : undefined,
    };
  });
}

/** Invade (Quick Tech) and the basic attacks every mech has. */
function basicOptions(stats, isMech) {
  const out = [];
  if (isMech) {
    out.push({
      id: "invade", name: "Invade", kind: "tech", sub: "Quick Tech", bonus: num(stats.tech), rollable: true, acc: 0,
      damage: [{ val: 2, type: "heat" }], ranges: [{ type: "Range", val: num(stats.sensors, 10) }], sensors: true,
      onHit: "Target takes 2 heat and an Invade option, e.g. Fragment Signal: Impaired and Slowed until the end of its next turn.",
      onCrit: "",
    });
  }
  out.push({
    id: "improvised", name: "Improvised attack", kind: "weapon", sub: "Full Action", bonus: num(stats.attack), rollable: true, acc: 0,
    damage: [{ val: "1d6", type: "kinetic" }], ranges: [{ type: "Threat", val: 1 }], melee: true, onHit: "", onCrit: "",
  });
  return out;
}

// ---------- shared gear state (destroyed, Limited charges, Recharge) ----------
/**
 * Attach the gear-state info to attack options: gear = { key, max, recharge } and blocked = the reason it
 * can't be used now (Destroyed, No charges left, Used), or null. bonus: the mech's Limited bonus.
 */
function withGear(options, state, { key, tags, bonus = 0, tier = 1, recharge }) {
  const base = limitedOf(tags, tier);
  const info = { key, max: base == null ? null : base + bonus, recharge: recharge ?? rechargeOf(tags) };
  const blocked = key ? cantUse(state, info) : null;
  return options.map((o) => ({ ...o, gear: info.max != null || info.recharge ? info : { key, max: null, recharge: null }, blocked }));
}

// ---------- token -> combatant ----------
/**
 * Everything the attack dialog needs about a token.
 * kind: "mech" | "pilot" | "npc" | "unknown"
 */
export function describeToken(item, { npcData, isGM }) {
  const name = tokenName(item);
  const trackers = Array.isArray(item?.metadata?.[TRACKERS_KEY]) ? item.metadata[TRACKERS_KEY] : [];
  const hidden = item?.metadata?.[HIDDEN_KEY] === true;
  const build = item?.metadata?.[PILOT_BUILD_KEY];
  const auraSize = item?.metadata?.[AURA_CONFIG_KEY]?.size;
  const base = { id: item?.id, name, trackers, hidden, auraSize: typeof auraSize === "number" ? auraSize : null };
  const gear = readGear(item);
  const keys = build ? pcGearKeys(build) : null;
  if (build?.kind === "mech" && build.mech) {
    const s = build.mech.stats ?? {};
    const options = [
      ...(build.mech.weapons ?? []).flatMap((w, i) => withGear(pcWeaponOptions(w, i, num(s.attack, num(build.pilot?.grit))), gear, {
        key: keys.weapons[i], tags: [...(w.tags ?? []), ...(w.profiles ?? []).flatMap((p) => p.tags ?? [])], bonus: num(s.limited),
      })),
      ...basicOptions({ ...s, attack: num(s.attack, num(build.pilot?.grit)) }, true),
    ];
    return {
      ...base, kind: "mech", label: `${build.mech.name} (${build.pilot?.callsign ?? "pilot"})`,
      size: num(s.size, 1), defense: { evasion: s.evasion, edef: s.edef, armor: num(s.armor) },
      heatCap: s.heat, techBonus: num(s.tech), options, pc: true,
    };
  }
  if (build?.kind === "pilot" && build.pilot) {
    const f = build.pilot.foot ?? {};
    const grit = num(build.pilot.grit);
    const options = [
      ...(build.pilot.gear ?? []).flatMap((w, i) => (w.kind === "Weapon" && w.damage
        ? withGear(pcWeaponOptions(w, i, grit), gear, { key: keys.gear[i], tags: w.tags ?? [], bonus: 0 })
        : [])),
      ...basicOptions({ attack: grit }, false),
    ];
    return {
      ...base, kind: "pilot", label: `${build.pilot.callsign} (on foot)`,
      size: num(f.size, 0.5), defense: { evasion: f.evasion ?? 10, edef: f.edef ?? 10, armor: num(f.armor) },
      heatCap: null, options, pc: true,
    };
  }
  const npc = npcForItem(npcData, item);
  const cls = npc && getClass(npcData, npc.cls);
  if (cls) {
    const tier = Math.max(1, Math.min(3, num(npc.tier, 1)));
    const t = (cls.tiers ?? [])[tier - 1] ?? {};
    const options = npcFeatures(npcData, npc, isGM).map((f) => npcOption(f, tier)).filter(Boolean)
      .map((o) => ({
        ...withGear([o], gear, { key: o.id.slice(4), tags: o.rawTags, tier, recharge: o.recharge })[0],
        ...(o.kind === "tech" && !o.ranges.length ? { ranges: [{ type: "Range", val: num(t.Sensors, 10) }], sensors: true } : {}),
      }));
    const heat = num(t["Heat Cap"], NaN);
    return {
      ...base, kind: "npc", label: `${npc.templates?.length ? npc.templates.join(" ") + " " : ""}${cls.name} T${tier}`,
      npc: { cls: cls.name, tier, saved: !!npc.saved, grunt: cls === npcData.grunt },
      size: parseSize(t.Size),
      defense: { evasion: num(t.Evasion, null), edef: num(t["E-Defense"], null), armor: num(t.Armor) },
      heatCap: Number.isFinite(heat) ? heat : null, options, pc: false,
    };
  }
  return { ...base, kind: "unknown", label: name, size: null, defense: null, heatCap: null, options: [], pc: false };
}

// ---------- dice ----------
export function makeRng(seed) {
  if (seed === undefined) return () => Math.random();
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}
const die = (rng, n) => 1 + Math.floor(rng() * n);

/** Roll a damage expression like "1d6+2", "2d6", "3". Returns { total, dice: [{n, v}], flat, ones }. */
export function rollExpr(expr, rng, { overkill = false } = {}) {
  const s = String(expr).replace(/\s/g, "");
  if (/^\d+$/.test(s)) return { total: Number(s), dice: [], flat: Number(s), rerolls: 0 };
  let total = 0, flat = 0, rerolls = 0;
  const dice = [];
  const re = /([+-]?)(\d*)d(\d+)|([+-]?)(\d+)/gi;
  let m;
  while ((m = re.exec(s))) {
    if (m[3]) {
      const sign = m[1] === "-" ? -1 : 1;
      const count = m[2] ? Number(m[2]) : 1;
      const sides = Number(m[3]);
      for (let i = 0; i < count; i++) {
        let v = die(rng, sides);
        while (overkill && v === 1 && sides > 1) { rerolls++; v = die(rng, sides); }
        dice.push({ n: sides, v: sign * v });
        total += sign * v;
      }
    } else if (m[5]) {
      const v = (m[4] === "-" ? -1 : 1) * Number(m[5]);
      flat += v; total += v;
    }
  }
  return { total, dice, flat, rerolls };
}

/** d20 + bonus + accuracy/difficulty (net; roll that many d6 and take the highest). */
export function rollAttack(bonus, net, rng) {
  const d20 = die(rng, 20);
  const k = Math.abs(net);
  const d6s = Array.from({ length: k }, () => die(rng, 6));
  const best = k ? Math.max(...d6s) : 0;
  const accMod = net > 0 ? best : net < 0 ? -best : 0;
  return { d20, bonus, net, d6s, accMod, total: d20 + bonus + accMod };
}

/**
 * Roll damage for an option. crit: roll the dice twice and keep the higher (PCs).
 * bonusDamage: extra expression (e.g. "1d6") added as the first part's type, or kinetic.
 */
export function rollDamage(option, { crit = false, bonusDamage = "", bonusType = "", rng }) {
  const parts = [...(option.damage ?? [])];
  if (String(bonusDamage).trim()) parts.push({ val: String(bonusDamage).trim(), type: bonusType || parts.find((p) => !["heat", "burn"].includes(p.type))?.type || "kinetic", bonus: true });
  let rerolls = 0;
  const rolled = parts.map((p) => {
    if (typeof p.val === "number") return { ...p, amount: p.val, detail: String(p.val) };
    if (!/\d/.test(String(p.val))) return { ...p, amount: 0, detail: `${p.val}?`, unknown: true };
    const a = rollExpr(p.val, rng, { overkill: option.overkill });
    let pick = a;
    let detail = describeRoll(p.val, a);
    if (crit && a.dice.length) {
      const b = rollExpr(p.val, rng, { overkill: option.overkill });
      pick = b.total > a.total ? b : a;
      detail = `${describeRoll(p.val, a)} / ${describeRoll(p.val, b)}, kept ${pick.total}`;
      rerolls += b.rerolls;
    }
    rerolls += a.rerolls;
    return { ...p, amount: Math.max(0, pick.total), detail };
  });
  return { parts: rolled, overkillHeat: rerolls };
}

function describeRoll(expr, r) {
  if (!r.dice.length) return String(r.total);
  return `${expr} [${r.dice.map((d) => Math.abs(d.v)).join(",")}${r.flat ? (r.flat > 0 ? `+${r.flat}` : r.flat) : ""}]=${r.total}`;
}

// ---------- applying a hit to Owl Trackers ----------
const findTracker = (list, name) => list.findIndex((t) => norm(t?.name) === norm(name));

/**
 * Work out the effect of damage parts on a target.
 * parts: [{ amount, type }]; mods: { ap, resistance, exposed, shredded, armor }.
 * Returns { hp, heat, burn, armorUsed, notes } (numbers to subtract/add).
 */
export function resolveDamage(parts, mods) {
  let main = 0, heat = 0, burn = 0;
  for (const p of parts) {
    let a = Math.max(0, num(p.amount));
    if (p.type === "heat") heat += a;
    else if (p.type === "burn") burn += a;
    else main += mods.exposed ? a * 2 : a;
  }
  const notes = [];
  if (mods.exposed && main) notes.push("Exposed: doubled");
  let armorUsed = 0;
  if (!mods.ap && !mods.shredded && !mods.cantReduce && main > 0) {
    armorUsed = Math.min(num(mods.armor), main);
    main -= armorUsed;
    if (armorUsed) notes.push(`Armor −${armorUsed}`);
  } else if (num(mods.armor) && main > 0) notes.push(mods.shredded ? "Shredded: armor ignored" : mods.cantReduce ? "can't be reduced" : "AP: armor ignored");
  if (mods.resistance && !mods.shredded && !mods.cantReduce) {
    main = Math.ceil(main / 2); heat = Math.ceil(heat / 2); burn = Math.ceil(burn / 2);
    notes.push("Resistance: halved");
  }
  return { hp: main, heat, burn, armorUsed, notes };
}

/**
 * Apply an effect to a tracker list. effect: { hp, heat, burn, untick: [names], npc (target is an NPC) }.
 * Returns { list, events: [text], undo: [{ id, value?, checked? }] } and never mutates the input.
 */
export function applyToTrackers(trackers, effect) {
  const list = (trackers ?? []).map((t) => ({ ...t }));
  const undo = [];
  const events = [];
  const snap = (i) => {
    const t = list[i];
    if (!undo.some((u) => u.id === t.id)) undo.push({ id: t.id, name: t.name, value: t.value, checked: t.checked });
  };
  const get = (name) => { const i = findTracker(list, name); return i >= 0 ? i : null; };

  let structureLost = 0, stressLost = 0, npcExposed = false;
  let dmg = Math.max(0, num(effect.hp));
  if (dmg > 0) {
    const os = get("Overshield");
    if (os !== null && num(list[os].value) > 0) {
      const used = Math.min(num(list[os].value), dmg);
      snap(os); list[os].value = num(list[os].value) - used; dmg -= used;
      events.push(`Overshield −${used}`);
    }
    const hp = get("HP");
    if (hp !== null && dmg > 0) {
      snap(hp);
      let left = num(list[hp].value) - dmg;
      if (left > 0) { list[hp].value = left; events.push(`HP −${dmg}`); }
      else {
        // Damage past 0 HP wraps around: each time HP runs out, lose 1 Structure and carry the rest into full HP.
        const st = get("Structure");
        const max = num(list[hp].max, 0);
        if (st !== null) {
          snap(st);
          let lost = 0;
          while (left <= 0 && num(list[st].value) > 0) {
            list[st].value = num(list[st].value) - 1;
            lost++;
            if (list[st].value > 0 && max > 0) left += max;
            else break;
          }
          structureLost = lost;
          if (num(list[st].value) <= 0) { list[hp].value = 0; events.push(`HP 0: −${lost} Structure, Structure 0: destroyed`); }
          else { list[hp].value = left; events.push(`−${lost} Structure (${list[st].value} left), HP ${left}/${max}: roll structure damage${lost > 1 ? ` ×${lost}` : ""}`); }
        } else { list[hp].value = 0; events.push("HP 0: down"); }
      }
    } else if (hp === null && dmg > 0) events.push(`${dmg} damage (no HP tracker)`);
  }
  const heatIn = Math.max(0, num(effect.heat));
  if (heatIn > 0) {
    const h = get("Heat");
    if (h !== null) {
      snap(h);
      const max = num(list[h].max, Infinity);
      const v = num(list[h].value) + heatIn;
      if (v > max) {
        const s = get("Stress");
        if (s !== null) {
          snap(s);
          // Heat past the cap wraps around: each time it goes over, lose 1 Stress and carry the excess into an empty bar.
          let left = v;
          const stressBefore = num(list[s].value);
          while (left > max && num(list[s].value) > 0) {
            list[s].value = num(list[s].value) - 1;
            stressLost++;
            left -= max;
            if (!(max > 0)) { left = 0; break; }
          }
          list[h].value = num(list[s].value) <= 0 ? Math.min(left, max) : left;
          // 1-Stress NPCs (Orion's table): going to 0 Stress makes them Exposed, with no overheating roll.
          if (effect.npc && stressBefore === 1 && num(list[s].value) <= 0) {
            npcExposed = true;
            events.push(`Heat +${heatIn}: Stress 0, Exposed (no overheating roll)`);
          } else events.push(num(list[s].value) <= 0
            ? `Heat +${heatIn}: −${stressLost} Stress, Stress 0: reactor meltdown / destroyed`
            : `Heat +${heatIn}: −${stressLost} Stress (${list[s].value} left), Heat ${list[h].value}/${max}: roll overheating${stressLost > 1 ? ` ×${stressLost}` : ""}`);
        } else { list[h].value = max; events.push(`Heat +${heatIn} (at cap)`); }
      } else { list[h].value = v; events.push(`Heat +${heatIn}`); }
    } else events.push(`${heatIn} heat (no Heat tracker)`);
  }
  const burnIn = Math.max(0, num(effect.burn));
  if (burnIn > 0) {
    const b = get("Burn");
    if (b !== null) { snap(b); list[b].value = num(list[b].value) + burnIn; events.push(`Burn +${burnIn}`); }
    else events.push(`${burnIn} burn (no Burn tracker)`);
  }
  for (const n of effect.untick ?? []) {
    // Loading weapons: untick the first ticked checkbox for this weapon ("Mortar", "Mortar 2").
    const i = list.findIndex((t) => t?.variant === "checkbox" && t.checked && (norm(t.name) === norm(n) || new RegExp(`^${norm(n)}\\d+$`).test(norm(t.name))));
    if (i >= 0) { snap(i); list[i].checked = false; events.push(`${list[i].name} unloaded`); }
  }
  return { list, events, undo, structureLost, stressLost, npcExposed };
}

/** Put tracker values back from an undo list. */
export function undoTrackers(trackers, undo) {
  const list = (trackers ?? []).map((t) => ({ ...t }));
  for (const u of undo ?? []) {
    const i = list.findIndex((t) => t.id === u.id);
    if (i < 0) continue;
    if (u.value !== undefined) list[i].value = u.value;
    if (u.checked !== undefined) list[i].checked = u.checked;
  }
  return list;
}

/** Is the weapon's Loading checkbox unticked (fired, not reloaded)? undefined when there's no checkbox. */
export function isUnloaded(trackers, name) {
  const matches = (trackers ?? []).filter((t) => t?.variant === "checkbox" && (norm(t.name) === norm(name) || new RegExp(`^${norm(name)}\\d+$`).test(norm(t.name))));
  if (!matches.length) return undefined;
  return !matches.some((t) => t.checked);
}

/** Longest reach of an option in hexes (Range + Blast, Threat, Line, Cone, Burst). */
export function reach(option) {
  let best = 0;
  const get = (t) => option.ranges?.find((r) => r.type === t)?.val;
  const blast = get("Blast") ?? 0;
  for (const r of option.ranges ?? []) {
    if (r.type === "Range") best = Math.max(best, r.val + blast);
    else if (r.type !== "Blast") best = Math.max(best, r.val);
  }
  if (!best && blast) best = blast;
  return best;
}
