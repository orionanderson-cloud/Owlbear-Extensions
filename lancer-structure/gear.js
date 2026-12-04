// Which weapons and systems a token could lose to System Trauma. Pure, no Owlbear calls.
// Destroyed gear is stored with gear-state.js (shared with NPC Sheets and the mech sheet).

import { readGear, pcGearKeys, limitedOf, chargesLeft } from "./gear-state.js";

export const PILOT_KEY = "ringbearer-pilot-import/build";
export const NPC_KEY = "ringbearer-npc-sheets/npc";
export const NPC_DATA_KEY = "ringbearer-npc-sheets/data"; // localStorage, written by NPC Sheets

const WEAPON_HEAD = /^(Auxiliary|Main|Heavy|Superheavy)\s+(CQB|Rifle|Cannon|Launcher|Melee|Nexus)\b/i;

export function loadNpcData(storage) {
  try {
    const raw = storage?.getItem(NPC_DATA_KEY);
    const d = raw ? JSON.parse(raw) : null;
    return d && Array.isArray(d.classes) ? d : null;
  } catch { return null; }
}

/** The NPC's features (same rules as NPC Sheets: base systems, picked optionals, template features). */
export function npcFeatures(data, npc) {
  if (!data || !npc?.cls) return [];
  const n = String(npc.cls).toLowerCase();
  const cls = n === "grunt" ? data.grunt : data.classes.find((c) => c.name.toLowerCase() === n);
  if (!cls) return [];
  const picks = new Set(npc.picks ?? []);
  const out = [];
  const walk = (doc, scope) => {
    for (const g of doc.groups ?? []) {
      const title = (g.title || "").toUpperCase();
      if (doc === data.grunt && g.sub && g.sub !== npc.gruntType) continue;
      if (title.includes("TACTIC") || title.includes("OPFOR")) continue;
      const pickable = title.includes("OPTIONAL") || title.includes("GENERAL VETERAN") || title.includes("ULTRA SYSTEMS");
      for (const f of g.features ?? []) {
        if (pickable && !picks.has(`${scope}/${g.title}:${f.name}`)) continue;
        out.push(f);
      }
    }
  };
  walk(cls, cls.name);
  if (cls !== data.grunt) {
    for (const t of npc.templates ?? []) {
      const tdoc = data.templates?.find((x) => x.name.toLowerCase() === String(t).toLowerCase());
      if (tdoc) walk(tdoc, t);
    }
  }
  return out;
}

/**
 * { weapons: [{ key, label, mount? }], systems: [{ key, label }], source: "pc" | "npc" | null }
 * Destroyed gear and Limited gear with no charges left are left out (not valid choices).
 */
export function gearOptions(item, npcData) {
  const s = readGear(item);
  const valid = (key, tags, tier) => {
    if (s.destroyed.includes(key)) return false;
    const max = limitedOf(tags, tier);
    return max == null || chargesLeft(s, key, max) > 0;
  };
  const build = item?.metadata?.[PILOT_KEY];
  if (build?.mech) {
    const keys = pcGearKeys(build);
    const weapons = (build.mech.weapons ?? []).map((w, i) => ({ key: keys.weapons[i], label: keys.weapons[i], mount: w.mount ?? "Mount", tags: w.tags }))
      .filter((w) => valid(w.key, w.tags ?? []))
      .map(({ key, label, mount }) => ({ key, label, mount }));
    const systems = (build.mech.systems ?? []).map((x, i) => ({ key: keys.systems[i], label: keys.systems[i], tags: x.tags }))
      .filter((x) => valid(x.key, x.tags ?? []))
      .map(({ key, label }) => ({ key, label }));
    return { weapons, systems, source: "pc" };
  }
  const npc = item?.metadata?.[NPC_KEY];
  const feats = npcFeatures(npcData, npc);
  if (!feats.length) return { weapons: [], systems: [], source: null };
  const tier = Number(npc.tier) || 1;
  const weapons = [], systems = [];
  for (const f of feats) {
    const head = String(f.tags?.[0] ?? "");
    if (!valid(f.name, f.tags ?? [], tier)) continue;
    if (WEAPON_HEAD.test(head)) weapons.push({ key: f.name, label: f.name });
    else if (/^System\b/i.test(head)) systems.push({ key: f.name, label: f.name });
  }
  return { weapons, systems, source: "npc" };
}

/** Group PC weapons under their mount label, in loadout order (neighbouring mounts with the same label share a group). */
export function byMount(weapons) {
  const groups = [];
  for (const w of weapons) {
    const last = groups[groups.length - 1];
    if (last && last.mount === w.mount) last.items.push(w);
    else groups.push({ mount: w.mount, items: [w] });
  }
  return groups;
}
