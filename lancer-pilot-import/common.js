// Shared bits: storage of imported pilots, token matching, and writing Owl Trackers.
//
// Owl Trackers stores its data on each item at:
//   item.metadata["com.owl-trackers/trackers"] = Tracker[]
//   item.metadata["com.owl-trackers/hidden"]   = boolean (hide stats from players)
// The build itself (stats, loadout, talents...) goes on the token at BUILD_KEY so the
// sheet can show it to everyone in the room.

import { writeGear, pcGearKeys } from "./gear-state.js";

export const ID = "ringbearer-pilot-import";
export const BUILD_KEY = `${ID}/build`;
export const STORE_KEY = `${ID}/pilots`;
export const OPTIONS_KEY = `${ID}/options`;
export const POPOVER_ID = `${ID}/sheet`;
export const TRACKERS_KEY = "com.owl-trackers/trackers";
export const HIDDEN_KEY = "com.owl-trackers/hidden";
export const MAX_TRACKERS = 12;
const BUILD_LIMIT = 12000; // characters; keeps token metadata small

// Owl Trackers' 9 colours, by index.
const C = { fuchsia: 0, pink: 1, red: 2, orange: 3, yellow: 4, lime: 5, green: 6, cyan: 7, blue: 8 };

export const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
export const normName = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

// ---------- pilots saved in this browser ----------
export function loadPilots() {
  try { return JSON.parse(localStorage.getItem(STORE_KEY) || "{}") || {}; } catch { return {}; }
}
export function savePilots(pilots) {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(pilots)); return true; } catch { return false; }
}
export function loadOptions() {
  const d = { start: "full", hidden: "show" };
  try { return { ...d, ...(JSON.parse(localStorage.getItem(OPTIONS_KEY) || "{}") || {}) }; } catch { return d; }
}
export function saveOptions(o) {
  try { localStorage.setItem(OPTIONS_KEY, JSON.stringify(o)); } catch { /* fine */ }
}

// ---------- token names ----------
export function tokenName(item) {
  return item?.text?.plainText?.trim() || item?.name?.trim() || "";
}

/** Names to try for a token: name and label, then without a trailing number or (note). */
function candidateNames(item) {
  const raw = [item?.text?.plainText, item?.name].filter((s) => typeof s === "string" && s.trim());
  const out = [];
  for (const r of raw) {
    let s = String(r).toLowerCase().trim();
    out.push(normName(s));
    let prev;
    do {
      prev = s;
      s = s.replace(/\s*(\(.*\)|\[.*\]|#?\d+|[-–—:])\s*$/, "").trim();
      if (s && s !== prev) out.push(normName(s));
    } while (s !== prev && s);
  }
  return [...new Set(out.filter(Boolean))];
}

const ON_FOOT = /\b(pilot|on foot|foot|dismounted|ejected)\b/i;

/**
 * Find which pilot/mech a token is for, by name.
 * Mech names win; a callsign or pilot name gives the active mech, or the pilot on foot
 * if the token name also says "pilot" / "on foot".
 */
export function matchToken(pilots, item) {
  const names = candidateNames(item);
  const full = tokenName(item) + " " + (item?.name ?? "");
  for (const n of names) {
    for (const p of Object.values(pilots)) {
      const m = p.mechs.find((x) => normName(x.name) === n);
      if (m) return { pilot: p, mechId: m.id };
    }
  }
  for (const n of names) {
    const stripped = normName(n.replace(ON_FOOT, " "));
    for (const p of Object.values(pilots)) {
      if ([p.callsign, p.name].some((x) => x && (normName(x) === n || normName(x) === stripped))) {
        return { pilot: p, mechId: ON_FOOT.test(full) ? "foot" : p.activeMechId ?? p.mechs[0]?.id ?? "foot" };
      }
    }
  }
  return null;
}

// ---------- builds ----------
/** The build stored on a token: pilot info plus one mech (or the pilot on foot). */
export function makeBuild(pilot, mechId) {
  const mech = mechId === "foot" ? null : pilot.mechs.find((m) => m.id === mechId) ?? null;
  const b = {
    v: 1, kind: mech ? "mech" : "pilot",
    pilot: {
      id: pilot.id, callsign: pilot.callsign, name: pilot.name, player: pilot.player, level: pilot.level,
      grit: pilot.grit, hase: pilot.hase, background: pilot.background,
      talents: pilot.talents, coreBonuses: pilot.coreBonuses, skills: pilot.skills, gear: pilot.gear,
      foot: pilot.foot.stats,
    },
    mech: mech ? { ...mech, current: undefined } : undefined,
    at: pilot.importedAt,
  };
  return shrink(b);
}

/** Drop LCP rules text from the token copy if it's getting big (this browser keeps the full copy). */
function shrink(b) {
  const size = () => JSON.stringify(b).length;
  if (size() <= BUILD_LIMIT) return b;
  b = JSON.parse(JSON.stringify(b));
  const strip = (list) => (list ?? []).forEach((x) => { if (x?.d) { delete x.d; x.cut = 1; } if (x?.mod?.d) { delete x.mod.d; x.mod.cut = 1; } });
  strip(b.pilot.talents); if (size() <= BUILD_LIMIT) return b;
  strip(b.pilot.gear); strip(b.pilot.coreBonuses); if (size() <= BUILD_LIMIT) return b;
  if (b.mech) { strip(b.mech.systems); strip(b.mech.weapons); }
  if (size() <= BUILD_LIMIT) return b;
  if (b.mech?.frame?.d) { delete b.mech.frame.d; b.mech.frame.cut = 1; }
  return b;
}

// ---------- Owl Trackers ----------
const newId = (i) => `${Date.now()}-${Math.floor(Math.random() * 10000)}-${i}`;

// Every tracker name this extension writes (so switching mech -> pilot removes stale ones).
export const OUR_TRACKERS = ["HP", "Heat", "Structure", "Stress", "Overshield", "Burn", "Repairs", "Core Power", "Overcharge", "Overwatch", "Can Act", "Activation", "Armor", "Evasion", "E-Def", "Speed"];

/**
 * Trackers for a build. start: "full" (HP full, Heat 0), "cc" (Comp/Con's current values),
 * "keep" (the token's current values where it already has the tracker).
 */
export function trackersFor(pilot, mechId, start) {
  const mech = mechId === "foot" ? null : pilot.mechs.find((m) => m.id === mechId);
  const cc = start === "cc";
  // Shown when positive/checked by the Owl Trackers Auto-hide extension; they start at 0/unticked, so off the map.
  const situational = (c) => [
    { name: "Overshield", color: C.blue, variant: "counter", value: c("overshield", 0), inlineMath: false, showOnMap: false },
    { name: "Burn", color: C.fuchsia, variant: "counter", value: c("burn", 0), inlineMath: false, showOnMap: false },
    { name: "Overwatch", color: C.yellow, variant: "checkbox", checked: false, showOnMap: false },
    { name: "Can Act", color: C.cyan, variant: "checkbox", checked: false, showOnMap: false },
  ];
  if (!mech) {
    const s = pilot.foot.stats;
    return [
      { name: "HP", color: C.green, variant: "value-max", value: cc ? pilot.foot.current.hp : s.hp, max: s.hp },
      ...situational((k, d) => d),
    ];
  }
  const s = mech.stats, c = mech.current ?? {};
  if (!(s?.hp > 0)) return []; // no stats (unknown LCP frame in an old export): leave the trackers alone
  const v = (k, full) => (cc && c[k] !== undefined ? c[k] : full);
  return [
    { name: "HP", color: C.green, variant: "value-max", value: v("hp", s.hp ?? 0), max: s.hp ?? 0 },
    { name: "Heat", color: C.red, variant: "value-max", value: v("heat", 0), max: s.heat ?? 0 },
    { name: "Structure", color: C.green, variant: "counter", value: v("structure", s.structure ?? 4), inlineMath: false },
    { name: "Stress", color: C.red, variant: "counter", value: v("stress", s.stress ?? 4), inlineMath: false },
    ...situational(v),
    // Times overcharged: 0 -> next costs 1 heat, 1 -> 1d3, 2 -> 1d6, 3 -> 1d6+4 (cost shown on the mech sheet). Never on the map.
    { name: "Overcharge", color: C.pink, variant: "counter", value: v("overcharge", 0), inlineMath: false, showOnMap: false },
    // One "loaded" checkbox per Loading weapon, always off the map.
    ...loadingTrackers(mech),
  ];
}

/** Checkbox trackers for Loading weapons, named after the weapon ("Mortar", "Mortar 2" for a second one). */
export function loadingTrackers(mech) {
  const seen = {};
  const out = [];
  for (const w of mech?.weapons ?? []) {
    const tags = [...(w.tags ?? []), ...(w.profiles ?? []).flatMap((p) => p.tags ?? [])];
    if (!tags.some((t) => /^loading\b/i.test(t))) continue;
    seen[w.name] = (seen[w.name] ?? 0) + 1;
    const name = seen[w.name] > 1 ? `${w.name} ${seen[w.name]}` : w.name;
    out.push({ name, color: C.orange, variant: "checkbox", checked: true, showOnMap: false, loading: true });
  }
  return out;
}

const KEEP_VALUE = new Set(["HP", "Heat", "Structure", "Stress", "Overshield", "Burn", "Overwatch", "Can Act", "Repairs", "Core Power", "Overcharge"]);
export const OVERCHARGE_COSTS = ["1", "1d3", "1d6", "1d6+4"];
// When a token runs out of Owl Trackers slots, these go first (they're also on the mech sheet).
const DROP_FIRST = ["Speed", "E-Def", "Evasion", "Armor", "Repairs", "Core Power"];

/**
 * Put our trackers into a token's list: same-named ones are updated in place, others kept.
 * previous: names this extension wrote last time (so a different mech's weapon checkboxes are removed).
 */
export function mergeTrackers(existing, incoming, start, previous = []) {
  const list = Array.isArray(existing) ? existing.map((t) => ({ ...t })) : [];
  incoming = incoming.map((t) => ({ ...t }));
  const key = (t) => normName(t?.name);
  // Remove trackers we manage that this build doesn't use (Heat when switching to the pilot, old weapons).
  const ours = new Set([...OUR_TRACKERS, ...previous].map(normName));
  const incomingNames = new Set(incoming.map(key));
  const result = list.filter((t) => !(ours.has(key(t)) && !incomingNames.has(key(t))));
  // Make room: Owl Trackers allows 12. Drop low-priority trackers of ours first.
  const others = result.filter((t) => !incomingNames.has(key(t))).length;
  let dropped = 0;
  for (const name of DROP_FIRST) {
    if (others + incoming.length <= MAX_TRACKERS) break;
    const i = incoming.findIndex((t) => t.name === name);
    if (i >= 0) { incoming.splice(i, 1); dropped++; }
  }
  while (others + incoming.length > MAX_TRACKERS) { incoming.pop(); dropped++; }
  const keepNames = new Set(incoming.map(key));
  const out = result.filter((t) => !(incomingNames.has(key(t)) && !keepNames.has(key(t))));
  incoming.forEach((t, i) => {
    const { loading, ...clean } = t;
    const idx = out.findIndex((e) => e && typeof e.name === "string" && key(e) === key(t));
    if (idx >= 0) {
      const old = out[idx];
      const next = { ...clean, id: old.id };
      if (start === "keep" && (KEEP_VALUE.has(t.name) || loading) && old.variant === t.variant) {
        if (t.variant === "checkbox") next.checked = old.checked;
        else next.value = t.variant === "value-max" ? Math.min(Number(old.value) || 0, t.max) : old.value;
      }
      if (old.showOnMap !== undefined && t.showOnMap === undefined) next.showOnMap = old.showOnMap;
      out[idx] = next;
    } else {
      out.push({ ...clean, id: newId(i) });
    }
  });
  return { list: out, dropped, names: incoming.filter((t) => t.loading).map((t) => t.name) };
}

/**
 * Apply builds to tokens. plan: [{ itemId, pilot, mechId }]; options: { start, hidden }.
 * Returns the number of trackers that didn't fit.
 */
export async function applyPlan(OBR, plan, options) {
  if (!plan.length) return 0;
  const byId = new Map(plan.map((p) => [p.itemId, p]));
  let dropped = 0;
  await OBR.scene.items.updateItems([...byId.keys()], (items) => {
    for (const item of items) {
      const p = byId.get(item.id);
      if (!p) continue;
      const incoming = trackersFor(p.pilot, p.mechId, options.start);
      const previous = item.metadata[BUILD_KEY]?.trk ?? [];
      let names = previous;
      if (incoming.length) {
        const merged = mergeTrackers(item.metadata[TRACKERS_KEY], incoming, options.start, previous);
        dropped += merged.dropped;
        item.metadata[TRACKERS_KEY] = merged.list;
        names = merged.names;
      }
      item.metadata[BUILD_KEY] = { ...makeBuild(p.pilot, p.mechId), trk: names };
      seedGear(item, item.metadata[BUILD_KEY], options.start);
      if (options.hidden === "hide") item.metadata[HIDDEN_KEY] = true;
      if (options.hidden === "show") item.metadata[HIDDEN_KEY] = false;
    }
  });
  return dropped;
}

/**
 * Destroyed gear / Limited charges / Recharge on the token (gear-state.js), by starting values:
 * full = everything repaired and recharged; cc = destroyed as marked in Comp/Con; keep = left as it is.
 */
export function seedGear(item, build, start) {
  if (start === "keep") return;
  const s = { destroyed: [], spent: {}, used: [] };
  if (start === "cc") {
    const k = pcGearKeys(build);
    (build.mech?.weapons ?? []).forEach((w, i) => { if (w.destroyed) s.destroyed.push(k.weapons[i]); });
    (build.mech?.systems ?? []).forEach((x, i) => { if (x.destroyed) s.destroyed.push(k.systems[i]); });
  }
  writeGear(item, s);
}

export function applyTheme(OBR) {
  return OBR.theme.getTheme().then((theme) => {
    document.documentElement.dataset.mode = theme.mode;
    OBR.theme.onChange((t) => { document.documentElement.dataset.mode = t.mode; });
  }).catch(() => {});
}

/** Open the mech sheet popover for a token. */
export async function openSheet(OBR, itemId) {
  const url = new URL("sheet.html", import.meta.url);
  url.searchParams.set("item", itemId);
  let vw = 1200, vh = 800;
  try { vw = await OBR.viewport.getWidth(); vh = await OBR.viewport.getHeight(); } catch { /* defaults */ }
  await OBR.popover.open({
    id: POPOVER_ID,
    url: url.href,
    width: Math.min(460, vw - 40),
    height: Math.max(320, Math.min(820, vh - 90)),
    anchorReference: "POSITION",
    anchorPosition: { left: vw - 16, top: 70 },
    anchorOrigin: { horizontal: "RIGHT", vertical: "TOP" },
    transformOrigin: { horizontal: "RIGHT", vertical: "TOP" },
    disableClickAway: true,
  });
}
