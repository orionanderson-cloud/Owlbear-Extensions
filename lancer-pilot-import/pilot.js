// Reading Comp/Con pilot exports (v2 and v3) and turning them into compact "builds"
// that are stored on tokens: the mech's stats, loadout, frame, talents and so on.
//
// Comp/Con v3 exports carry the finished stats (stats.max / stats.current) and the full
// data of every item (item.data), including LCP content. Comp/Con v2 exports only carry
// item ids, so for those the stats are worked out here from the core book data in
// data/lancer-core.json (massif-press/lancer-data, GPL-3.0). LCP items in a v2 export
// show their id-derived name only.

const CORE_URL = new URL("data/lancer-core.json", import.meta.url).href;
let corePromise = null;

/** Load and index the bundled core data. */
export function loadCore() {
  corePromise ??= fetch(CORE_URL).then((r) => {
    if (!r.ok) throw new Error(`Couldn't load core data (${r.status})`);
    return r.json();
  }).then((raw) => {
    const idx = {};
    for (const [k, v] of Object.entries(raw)) {
      if (Array.isArray(v)) idx[k] = new Map(v.map((x) => [x.id, x]));
    }
    return idx;
  });
  return corePromise;
}

// ---------- small helpers ----------
export const prettyId = (id) => String(id ?? "?")
  .replace(/^(mf|mw|ms|wm|cb|t|sk|pg|tg|ml|mb|mbf|npcf)_/, "")
  .replace(/_/g, " ")
  .replace(/\b\w/g, (c) => c.toUpperCase());

const num = (x, d = 0) => (Number.isFinite(Number(x)) ? Number(x) : d);
const firstNum = (...xs) => { for (const x of xs) if (x !== undefined && x !== null && Number.isFinite(Number(x))) return Number(x); return undefined; };

export function tagText(tag, core) {
  if (!tag) return "";
  if (typeof tag === "string") return tag;
  const def = core?.tags?.get(tag.id);
  if (def?.hidden || tag.hidden || /^tg_(set_|no_cascade|irreducible|loading_after)/.test(tag.id ?? "")) return "";
  let name = tag.name ?? def?.name ?? prettyId(tag.id);
  const val = tag.val ?? tag.value;
  const hasVal = val !== undefined && val !== null && val !== "";
  if (name.includes("{VAL}")) name = hasVal ? name.replace(/\{VAL\}/g, val) : name.replace(/\s*\{VAL\}/g, "").trim();
  else if (hasVal && !def && !tag.name) name += ` ${val}`;
  return name;
}

export const damageText = (list) => (list ?? []).map((d) => `${d.val ?? d.value ?? "?"} ${d.type ?? ""}`.trim()).join(" + ");
export const rangeText = (list) => (list ?? []).map((r) => `${r.type ?? "Range"} ${r.val ?? r.value ?? ""}`.trim()).join(", ");

// A few keys we keep from an LCP item's embedded data, so the sheet can show its text.
function trimDef(d) {
  if (!d || typeof d !== "object") return undefined;
  const o = {};
  for (const k of ["effect", "on_hit", "on_crit", "on_attack", "description", "trigger", "active_name", "active_effect", "passive_name", "passive_effect", "use", "activation"]) {
    if (typeof d[k] === "string" && d[k]) o[k] = d[k];
  }
  if (Array.isArray(d.actions) && d.actions.length) {
    o.actions = d.actions.filter((a) => a && typeof a === "object").map((a) => ({ name: a.name, activation: a.activation, trigger: a.trigger, detail: a.detail }));
  }
  if (Array.isArray(d.profiles) && d.profiles.length) {
    o.profiles = d.profiles.map((p) => ({ name: p.name, damage: p.damage, range: p.range, tags: p.tags, effect: p.effect, on_hit: p.on_hit, on_crit: p.on_crit }));
  }
  if (Array.isArray(d.ranks)) o.ranks = d.ranks.map((r) => ({ name: r.name, description: r.description }));
  if (Array.isArray(d.traits)) o.traits = d.traits.map((t) => ({ name: t.name, description: t.description, use: t.use }));
  if (d.core_system) o.core_system = trimDef(d.core_system);
  return Object.keys(o).length ? o : undefined;
}

/**
 * Find an item's definition: the core data if it's a core item, else the data the
 * export carried (Comp/Con v3), else nothing (LCP item in a v2 export).
 */
let missing = new Set(); // items with no data at all (LCP items in a v2 export)
function resolve(core, kind, entry) {
  const id = typeof entry === "string" ? entry : entry?.id;
  const embedded = entry && typeof entry === "object" && entry.data && typeof entry.data === "object" ? entry.data : null;
  const def = core[kind]?.get(id);
  if (def) return { id, def, core: true, name: def.name };
  if (embedded) return { id, def: embedded, core: false, name: embedded.name ?? prettyId(id) };
  missing.add(prettyId(id));
  return { id, def: null, core: false, name: prettyId(id) };
}

// ---------- bonuses ----------
const STAT_BONUS = {
  hp: "hp", heatcap: "heat", structure: "structure", stress: "stress", armor: "armor",
  evasion: "evasion", edef: "edef", speed: "speed", sensor: "sensors", sensor_range: "sensors",
  save: "save", repcap: "repairs", tech_attack: "tech", sp: "sp", limited_bonus: "limited",
  size: "size", attack: "attack", grapple: "grapple", ram: "ram",
};
const SKILL_BONUS = { hull: 0, agility: 1, agi: 1, systems: 2, sys: 2, engineering: 3, eng: 3 };
const PILOT_BONUS = { pilot_hp: "hp", pilot_armor: "armor", pilot_evasion: "evasion", pilot_edef: "edef", pilot_speed: "speed" };

function bonusValue(val, ctx) {
  if (typeof val === "number") return val;
  if (typeof val !== "string") return NaN;
  const s = val.replace(/\{grit\}/gi, ctx.grit).replace(/\{ll\}/gi, ctx.level).replace(/\s/g, "");
  if (/^[-+*/()\d.]+$/.test(s)) {
    try { return Math.floor(Function(`"use strict";return (${s})`)()); } catch { return NaN; }
  }
  return NaN;
}

function applyBonuses(target, map, list, ctx) {
  for (const b of list ?? []) {
    const key = map[b?.id];
    if (key === undefined) continue;
    const v = bonusValue(b.val, ctx);
    if (!Number.isFinite(v)) continue;
    if (b.replace) target[key] = v;
    else target[key] = (target[key] ?? 0) + v;
  }
}

// ---------- reading the export ----------
/** Accept a parsed JSON export; returns the pilot object or throws. */
export function unwrapExport(obj) {
  if (obj && typeof obj === "object" && "EXPORT_TYPE" in obj && obj.data) obj = obj.data;
  if (obj && obj.pilot && obj.pilot.mechs) obj = obj.pilot;
  if (!obj || typeof obj !== "object" || !Array.isArray(obj.mechs) || !("callsign" in obj || "name" in obj)) {
    throw new Error("That doesn't look like a Comp/Con pilot export.");
  }
  return obj;
}

function activeLoadout(mech) {
  const ls = Array.isArray(mech.loadouts) ? mech.loadouts : [];
  return ls[num(mech.active_loadout_index, 0)] ?? ls[0] ?? mech.loadout ?? {};
}

/** All weapon slots of a mech loadout, with the mount they're on. */
function weaponSlots(lo) {
  const out = [];
  const addMount = (m, label) => {
    if (!m) return;
    for (const slot of [...(m.slots ?? []), ...(m.extra ?? [])]) {
      if (slot?.weapon) out.push({ mount: label ?? m.mount_type ?? "Mount", size: slot.size, w: slot.weapon, bonus: m.bonus_effects ?? [] });
    }
  };
  for (const m of lo.mounts ?? []) addMount(m);
  addMount(lo.improved_armament, "Improved Armament");
  addMount(lo.integratedWeapon, "Integrated Weapon");
  addMount(lo.superheavy_mounting, "Superheavy Mounting");
  for (const im of lo.integratedMounts ?? []) {
    if (im?.weapon) out.push({ mount: "Integrated", size: im.weapon.size, w: im.weapon, bonus: [] });
  }
  return out;
}

function snapWeapon(core, slot) {
  const r = resolve(core, "weapons", slot.w);
  const d = r.def ?? {};
  const profiles = Array.isArray(d.profiles) && d.profiles.length ? d.profiles : null;
  const p0 = profiles ? (profiles[num(slot.w.selectedProfile, 0)] ?? profiles[0]) : d;
  const tags = p0 === d ? [...(d.tags ?? [])] : [...(d.tags ?? []), ...(p0.tags ?? [])];
  const o = {
    id: r.id, name: slot.w.flavorName || r.name, mount: slot.mount,
    size: d.mount ?? slot.size, type: d.type,
    damage: damageText(p0.damage), range: rangeText(p0.range),
    tags: tags.map((t) => tagText(t, core)).filter(Boolean),
  };
  if (slot.w.flavorName && slot.w.flavorName !== r.name) o.base = r.name;
  if (profiles && profiles.length > 1) {
    o.profiles = profiles.map((p) => ({ name: p.name, damage: damageText(p.damage), range: rangeText(p.range), tags: (p.tags ?? []).map((t) => tagText(t, core)) }));
  }
  if (num(d.sp)) o.sp = num(d.sp);
  if (slot.w.destroyed) o.destroyed = true;
  if (num(slot.w.maxUses) > 0) o.maxUses = num(slot.w.maxUses); // Comp/Con's own count, used when Limited has no plain number
  if (slot.w.mod) {
    const m = resolve(core, "mods", slot.w.mod);
    o.mod = { id: m.id, name: m.name };
    if (!m.core) o.mod.d = trimDef(m.def);
    if (num(m.def?.sp)) o.mod.sp = num(m.def.sp);
  }
  if (!r.core) o.d = trimDef(d);
  return o;
}

function snapSystem(core, entry, integrated) {
  const r = resolve(core, "systems", entry);
  const d = r.def ?? {};
  const o = { id: r.id, name: entry.flavorName || r.name, tags: (d.tags ?? []).map((t) => tagText(t, core)).filter(Boolean) };
  if (num(d.sp)) o.sp = num(d.sp);
  if (d.type) o.type = d.type;
  if (integrated) o.integrated = true;
  if (entry.destroyed) o.destroyed = true;
  const uses = firstNum(entry.currentUses, entry.uses);
  if (uses !== undefined && (entry.maxUses || /Limited/.test(o.tags.join(" ")))) o.uses = uses;
  if (num(entry.maxUses) > 0) o.maxUses = num(entry.maxUses);
  if (!r.core) o.d = trimDef(d);
  return o;
}

/** Base frame stats, from the core data or a v3 export's frameData. */
function frameInfo(core, mech) {
  const r = resolve(core, "frames", mech.frameData ? { id: mech.frame, data: mech.frameData } : mech.frame);
  const d = r.def ?? {};
  const o = { id: r.id, name: r.name, source: d.source, mechtype: d.mechtype ?? [] };
  if (!r.core) o.d = trimDef(d);
  return { snap: o, stats: d.stats ?? null, traits: d.traits ?? [], core_system: d.core_system ?? null };
}

/**
 * Work out a mech's maximum stats from the frame and the pilot (for v2 exports,
 * or as a fallback when a v3 export has no stats block).
 */
function computeMechStats(core, pilot, frame, lo, ctx) {
  const fs = frame.stats;
  if (!fs) return null;
  const hase = [...ctx.hase];
  const bonusLists = [];
  for (const cb of pilot.core_bonuses ?? []) bonusLists.push(resolve(core, "core_bonuses", cb).def?.bonuses);
  for (const t of pilot.talents ?? []) {
    const def = resolve(core, "talents", t).def;
    (def?.ranks ?? []).slice(0, num(t.rank, 1)).forEach((r) => bonusLists.push(r.bonuses));
  }
  for (const t of frame.traits) bonusLists.push(t.bonuses);
  bonusLists.push(frame.core_system?.passive_bonuses);
  for (const s of [...(lo.systems ?? []), ...(lo.integratedSystems ?? [])]) {
    if (!s?.destroyed) bonusLists.push(resolve(core, "systems", s).def?.bonuses);
  }
  for (const slot of weaponSlots(lo)) {
    if (slot.w.mod) bonusLists.push(resolve(core, "mods", slot.w.mod).def?.bonuses);
  }
  const skill = {};
  for (const l of bonusLists) applyBonuses(skill, SKILL_BONUS, l, ctx);
  for (const [i, v] of Object.entries(skill)) hase[i] += v;
  const [H, A, S, E] = hase;
  const g = ctx.grit;
  const st = {
    hp: num(fs.hp) + g + 2 * H,
    heat: num(fs.heatcap) + E,
    structure: num(fs.structure, 4),
    stress: num(fs.stress, 4),
    armor: num(fs.armor),
    evasion: num(fs.evasion) + A,
    edef: num(fs.edef) + S,
    speed: num(fs.speed) + Math.floor(A / 2),
    sensors: num(fs.sensor_range),
    save: num(fs.save) + g,
    repairs: num(fs.repcap) + Math.floor(H / 2),
    tech: num(fs.tech_attack) + S,
    sp: num(fs.sp) + g + Math.floor(S / 2),
    limited: Math.floor(E / 2),
    size: num(fs.size, 1),
    attack: g,
  };
  const extra = {};
  for (const l of bonusLists) applyBonuses(extra, STAT_BONUS, l, ctx);
  for (const [k, v] of Object.entries(extra)) st[k] = (st[k] ?? 0) + v;
  return st;
}

/** Map a Comp/Con v3 stats block to our stat names. */
function statsFromCC(max) {
  if (!max || typeof max !== "object") return null;
  const pick = (...ks) => firstNum(...ks.map((k) => max[k]));
  const st = {
    hp: pick("hp"), heat: pick("heatcap", "heat"), structure: pick("structure"), stress: pick("stress"),
    armor: pick("armor"), evasion: pick("evasion"), edef: pick("edef"), speed: pick("speed"),
    sensors: pick("sensorRange", "sensor_range"), save: pick("saveTarget", "save"),
    repairs: pick("repairCapacity", "repcap"), tech: pick("techAttack", "tech_attack"), sp: pick("sp"),
    limited: pick("limitedBonus"), size: pick("size"), attack: pick("attack", "grit"),
  };
  // Comp/Con v3 leaves these at 0 unless the pilot was opened in Active Mode, so ignore an empty block.
  if (!(st.hp > 0)) return null;
  for (const k of Object.keys(st)) if (st[k] === undefined) delete st[k];
  return st;
}

function currentFromMech(mech, max) {
  const c = mech.stats?.max?.hp > 0 ? (mech.stats.current ?? {}) : {};
  const pickN = (...xs) => firstNum(...xs);
  return {
    hp: pickN(c.hp, mech.current_hp, max.hp),
    heat: pickN(c.heat, mech.current_heat, 0),
    structure: pickN(c.structure, mech.current_structure, max.structure),
    stress: pickN(c.stress, mech.current_stress, max.stress),
    repairs: pickN(c.repairCapacity, mech.current_repairs, max.repairs),
    overshield: pickN(c.overshield, mech.overshield, 0),
    burn: pickN(c.burn, mech.burn, 0),
    overcharge: Math.max(0, Math.min(3, pickN(c.overcharge, mech.current_overcharge, 0))),
    core: typeof mech.corePower === "boolean" ? mech.corePower : pickN(mech.corePower, mech.current_core_energy, 1) > 0,
  };
}

function snapMech(core, pilot, mech, ctx, warnings) {
  const lo = activeLoadout(mech);
  const frame = frameInfo(core, mech);
  const computed = computeMechStats(core, pilot, frame, lo, ctx);
  const fromCC = statsFromCC(mech.stats?.max);
  const stats = fromCC ? { ...(computed ?? {}), ...fromCC } : computed;
  if (!stats) warnings.push(`${mech.name}: frame "${frame.snap.name}" isn't in the core book and this export has no stats, so its numbers are missing. Re-export from Comp/Con v3 to fix.`);
  const o = {
    id: mech.id, name: mech.name || frame.snap.name, frame: frame.snap,
    stats: stats ?? {},
    statsFrom: fromCC ? "Comp/Con" : computed ? "calculated" : "none",
    current: currentFromMech(mech, stats ?? {}),
    weapons: weaponSlots(lo).map((s) => snapWeapon(core, s)),
    systems: [
      ...(lo.integratedSystems ?? []).filter(Boolean).map((s) => snapSystem(core, s, true)),
      ...(lo.systems ?? []).filter(Boolean).map((s) => snapSystem(core, s, false)),
    ],
  };
  if (lo.name && (mech.loadouts?.length ?? 0) > 1) o.loadout = lo.name;
  if (mech.destroyed) o.destroyed = true;
  return o;
}

function pilotGear(core, pilot) {
  const lo = pilot.loadout ?? (Array.isArray(pilot.loadouts) ? pilot.loadouts[0] : null) ?? {};
  const list = (arr, kind) => (arr ?? []).filter(Boolean).map((e) => {
    const r = resolve(core, "pilot_gear", e);
    const d = r.def ?? {};
    const o = { id: r.id, name: e.flavorName || r.name, kind };
    if (d.damage) o.damage = damageText(d.damage);
    if (d.range) o.range = rangeText(d.range);
    const tags = (d.tags ?? []).map((t) => tagText(t, core)).filter((t) => t && !/^(Gear|Armor|Pilot Weapon)$/i.test(t));
    if (tags.length) o.tags = tags;
    if (!r.core) o.d = trimDef(d);
    return { snap: o, bonuses: d.bonuses };
  });
  return [
    ...list(lo.armor, "Armor"),
    ...list([...(lo.weapons ?? []), ...(lo.extendedWeapons ?? [])], "Weapon"),
    ...list([...(lo.gear ?? []), ...(lo.extendedGear ?? [])], "Gear"),
  ];
}

/**
 * Turn a Comp/Con pilot export into everything the extension needs.
 * Returns { id, callsign, name, player, level, ..., mechs: [mech], activeMechId, foot, warnings }.
 */
export async function buildPilot(raw) {
  const core = await loadCore();
  const p = unwrapExport(raw);
  const warnings = [];
  missing = new Set();
  const level = num(p.level);
  const grit = Math.ceil(level / 2);
  const hase = [0, 1, 2, 3].map((i) => num(p.mechSkills?.[i]));
  const ctx = { level, grit, hase };

  const talents = (p.talents ?? []).filter(Boolean).map((t) => {
    const r = resolve(core, "talents", t);
    const o = { id: r.id, name: r.name, rank: num(t.rank, 1) };
    if (!r.core) o.d = trimDef(r.def);
    return o;
  });
  const coreBonuses = (p.core_bonuses ?? []).filter(Boolean).map((cb) => {
    const r = resolve(core, "core_bonuses", cb);
    const o = { id: r.id, name: r.name };
    if (!r.core) o.d = trimDef(r.def);
    return o;
  });
  const skills = (p.skills ?? []).filter(Boolean).map((s) => {
    const r = resolve(core, "skills", s);
    const custom = s.custom || !r.def;
    const name = custom ? (s.skill ?? s.title ?? s.data?.name ?? r.name) : r.name;
    return { id: r.id, name, rank: num(s.rank, 1), ...(custom && (s.description || s.detail) ? { d: { description: s.description ?? s.detail } } : {}) };
  });

  const gear = pilotGear(core, p);
  // Pilot on foot
  const foot = { hp: 6 + grit, armor: 0, evasion: 10, edef: 10, speed: 4, sensors: 5, save: 10 + grit, size: 0.5 };
  for (const g of gear) applyBonuses(foot, PILOT_BONUS, g.bonuses, ctx);
  for (const t of p.talents ?? []) {
    const def = resolve(core, "talents", t).def;
    (def?.ranks ?? []).slice(0, num(t.rank, 1)).forEach((r) => applyBonuses(foot, PILOT_BONUS, r.bonuses, ctx));
  }
  for (const cb of p.core_bonuses ?? []) applyBonuses(foot, PILOT_BONUS, resolve(core, "core_bonuses", cb).def?.bonuses, ctx);
  const ccFoot = statsFromCC(p.stats?.max);
  if (ccFoot) for (const k of ["hp", "armor", "evasion", "edef", "speed"]) if (ccFoot[k] !== undefined) foot[k] = ccFoot[k];
  const footCurrent = { hp: firstNum(p.stats?.current?.hp, p.current_hp, foot.hp) };

  const mechs = (p.mechs ?? []).filter(Boolean).map((m) => snapMech(core, p, m, ctx, warnings));
  const activeId = p.favorite_mech ?? p.state?.active_mech_id ?? p.mechs.find((m) => m.active)?.id ?? mechs[0]?.id ?? null;

  if (missing.size) warnings.push(`No data for: ${[...missing].join(", ")} (LCP content in an older Comp/Con export). Names import, but bonuses and rules text from these are missing.`);

  return {
    id: p.id ?? p.callsign ?? p.name, callsign: p.callsign || p.name || "Pilot", name: p.name || "", player: p.player_name || "",
    level, grit, hase, background: p.background || "",
    talents, coreBonuses, skills, gear: gear.map((g) => g.snap),
    foot: { stats: foot, current: footCurrent },
    mechs, activeMechId: activeId,
    ccVersion: p.cc_ver || (p.mechs.some((m) => m.frameData || m.stats) ? "3" : "2"),
    importedAt: Date.now(),
    warnings,
  };
}

// ---------- share codes ----------
// Comp/Con's public share-code API, as used by the Foundry VTT Lancer system.
const CC_API_KEY = "fcFvjjrnQy2hypelJQi4X9dRI55r5KuI4bC07Maf";
const CC_API_URI = "https://api.compcon.app";
const CC_BUCKET_URI = "https://ds69h3g1zxwgy.cloudfront.net";

export function cleanShareCode(s) {
  return String(s ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

/** Fetch a pilot export by Comp/Con share code (12 characters for v3, 6 for v2). */
export async function fetchShareCode(input) {
  const code = cleanShareCode(input);
  const headers = { "x-api-key": CC_API_KEY };
  if (code.length === 12) {
    const res = await fetch(`${CC_API_URI}/v3/code?codes=${encodeURIComponent(JSON.stringify([code]))}&scope=items`, { headers });
    if (!res.ok) throw new Error(`Comp/Con didn't find that code (${res.status}).`);
    const list = await res.json();
    const uri = Array.isArray(list) ? list[0]?.uri : null;
    if (!uri) throw new Error("Comp/Con didn't find that code. Share codes expire; make a new one in Comp/Con.");
    const pilot = await fetch(`${CC_BUCKET_URI}/${uri}`);
    if (!pilot.ok) throw new Error(`Couldn't download the pilot (${pilot.status}).`);
    return pilot.json();
  }
  if (code.length === 6) {
    const res = await fetch(`${CC_API_URI}/share?code=${code}`, { headers });
    if (!res.ok) throw new Error(`Comp/Con didn't find that code (${res.status}).`);
    const obj = await res.json();
    if (!obj?.presigned) throw new Error("Comp/Con didn't find that code. Old 6-character codes may no longer work.");
    const pilot = await fetch(obj.presigned);
    if (!pilot.ok) throw new Error(`Couldn't download the pilot (${pilot.status}).`);
    return pilot.json();
  }
  throw new Error("A share code is 12 letters and numbers (or 6 for old Comp/Con v2 codes).");
}
