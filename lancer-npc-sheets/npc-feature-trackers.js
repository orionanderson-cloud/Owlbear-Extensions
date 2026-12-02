// NPC feature trackers, shared by CSV Stat Import and Lancer NPC Sheets (the same file is in both).
//
// For an NPC's class, tier, templates and taken optional systems (from the NPC Sheets data),
// it makes Owl Trackers checkboxes for:
//   - each Reaction ability: unticked, shown on the map only while ticked (via Owl Trackers Auto-hide)
//   - each Loading weapon: ticked (loaded), never shown on the map
// Names this file wrote are remembered on the token so stale ones are removed when the NPC changes.

export const NPC_DATA_KEY = "ringbearer-npc-sheets/data";   // localStorage, written by NPC Sheets
export const NPC_SHEET_KEY = "ringbearer-npc-sheets/npc";   // item metadata, written by NPC Sheets
export const FEATURE_NAMES_KEY = "ringbearer-npc-trackers/names"; // item metadata: names we wrote
export const AUTOHIDE_NAMES_KEY = "ringbearer-autohide/names";    // item metadata: extra names Auto-hide watches
export const TEMPLATE_NAMES = ["Veteran", "Ultra"];
const TRACKERS_KEY = "com.owl-trackers/trackers";
const MAX_TRACKERS = 12;
const REACTION_COLOR = 1; // pink
const LOADING_COLOR = 3;  // orange

const norm = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "");

export function loadNpcData() {
  try {
    const raw = localStorage.getItem(NPC_DATA_KEY);
    const d = raw ? JSON.parse(raw) : null;
    return d && Array.isArray(d.classes) ? d : null;
  } catch { return null; }
}

function getClass(data, name) {
  if (!name) return null;
  const n = String(name).toLowerCase();
  if (n === "grunt") return data.grunt;
  return data.classes.find((c) => c.name.toLowerCase() === n) ?? null;
}

/** Guess class/tier/templates from a name like "Assault T2 (B)" or "Veteran Sniper 3" (same rules as NPC Sheets). */
export function guessNpc(data, name) {
  const lower = ` ${String(name).toLowerCase().replace(/[^a-z0-9]+/g, " ")} `;
  const names = [...data.classes.map((c) => c.name), "Grunt"].sort();
  const cls = names.find((c) => lower.includes(` ${c.toLowerCase()} `)) ?? null;
  const m = lower.match(/ (?:t|tier )([123]) /);
  return {
    cls, tier: m ? Number(m[1]) : 1,
    templates: TEMPLATE_NAMES.filter((t) => lower.includes(` ${t.toLowerCase()} `)),
    picks: [], hidden: [], gruntType: null,
  };
}

/** The NPC Sheets state saved on a token, else a guess from its name(s). */
export function npcForItem(data, item, extraNames = []) {
  const saved = item?.metadata?.[NPC_SHEET_KEY];
  if (saved?.cls) return { picks: [], hidden: [], templates: [], ...saved };
  for (const n of [...extraNames, item?.text?.plainText, item?.name]) {
    if (!n) continue;
    const g = guessNpc(data, n);
    if (g.cls) return g;
  }
  return null;
}

/** Every feature the NPC has: base systems/traits, taken optional picks, template features. Hidden picks are left out. */
export function activeFeatures(data, npc) {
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
        if (pickable && (!picks.has(key) || hidden.has(key))) continue;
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

/** Checkbox trackers for an NPC's reactions and Loading weapons. Same-named ones get " 2", " 3". */
export function featureTrackers(features) {
  const out = [];
  const seen = {};
  const named = (n) => { seen[n] = (seen[n] ?? 0) + 1; return seen[n] > 1 ? `${n} ${seen[n]}` : n; };
  for (const f of features) {
    const tags = (f.tags ?? []).join(" ");
    const name = String(f.name ?? "").replace(/^["“]|["”]$/g, "").trim();
    if (!name) continue;
    if (/\bReaction\b/i.test(tags)) out.push({ name: named(name), color: REACTION_COLOR, variant: "checkbox", checked: false, showOnMap: false, reaction: true });
    else if (/\bLoading\b/i.test(tags)) out.push({ name: named(name), color: LOADING_COLOR, variant: "checkbox", checked: true, showOnMap: false });
  }
  return out;
}

const newId = (i) => `${Date.now()}-${Math.floor(Math.random() * 10000)}-f${i}`;

/**
 * Write feature checkboxes onto a token's metadata (call inside updateItems).
 * keepState: keep ticks on checkboxes that already exist (true when re-syncing from the sheet).
 * Returns how many didn't fit in Owl Trackers' 12.
 */
export function writeFeatureTrackers(item, incoming, keepState = true) {
  const prev = new Set((item.metadata[FEATURE_NAMES_KEY] ?? []).map(norm));
  const want = new Map(incoming.map((t) => [norm(t.name), t]));
  const list = (Array.isArray(item.metadata[TRACKERS_KEY]) ? item.metadata[TRACKERS_KEY] : [])
    .filter((t) => !(prev.has(norm(t.name)) && !want.has(norm(t.name))));
  let dropped = 0;
  incoming.forEach((t, i) => {
    const { reaction, ...clean } = t;
    const idx = list.findIndex((e) => norm(e?.name) === norm(t.name));
    if (idx >= 0) {
      const old = list[idx];
      list[idx] = { ...clean, id: old.id, ...(keepState && old.variant === "checkbox" ? { checked: old.checked, showOnMap: old.showOnMap ?? clean.showOnMap } : {}) };
    } else if (list.length < MAX_TRACKERS) list.push({ ...clean, id: newId(i) });
    else dropped++;
  });
  item.metadata[TRACKERS_KEY] = list;
  item.metadata[FEATURE_NAMES_KEY] = incoming.map((t) => t.name);
  item.metadata[AUTOHIDE_NAMES_KEY] = incoming.filter((t) => t.reaction).map((t) => t.name);
  return dropped;
}
