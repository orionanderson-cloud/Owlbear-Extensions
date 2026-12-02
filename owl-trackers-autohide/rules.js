// Pure logic (no Owlbear calls): which Owl Trackers trackers to show or hide.
//
// Owl Trackers keeps each token's trackers at item.metadata["com.owl-trackers/trackers"],
// an array of { id, color, name?, showOnMap?, variant, value | value+max | checked }.
// showOnMap === false keeps a tracker off the token; missing or true draws it.
// This extension only flips showOnMap on trackers whose name is in the watch list.

export const TRACKERS_KEY = "com.owl-trackers/trackers";
export const SETTINGS_KEY = "ringbearer-autohide/settings"; // room metadata
// Per-token extra watch list (array of names), written by CSV Stat Import / NPC Sheets / pilot import
// for trackers like reactions whose names vary by token.
export const ITEM_NAMES_KEY = "ringbearer-autohide/names";

export const DEFAULT_NAMES = ["Overshield", "Burn", "Overwatch", "Can Act"];
export const DEFAULT_SETTINGS = { enabled: true, names: DEFAULT_NAMES };

/** "Lock-On", "lock on", "LOCKON" all become "lockon". */
export function normalize(name) {
  return String(name ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

export function readSettings(roomMetadata) {
  const s = roomMetadata?.[SETTINGS_KEY];
  if (!s || typeof s !== "object") return { ...DEFAULT_SETTINGS };
  return {
    enabled: s.enabled !== false,
    names: Array.isArray(s.names) ? upgradeNames(s.names.filter((n) => typeof n === "string" && n.trim())) : DEFAULT_NAMES,
  };
}

/** The "Activation" checkbox was renamed "Can Act": a saved list that watches the old name watches the new one too. */
function upgradeNames(names) {
  const keys = names.map(normalize);
  return keys.includes("activation") && !keys.includes("canact") ? [...names, "Can Act"] : names;
}

/** Turn the popover's text box (one name per line, or commas) into a clean list. */
export function parseNames(text) {
  const seen = new Set();
  const out = [];
  for (const raw of String(text).split(/[\n,]/)) {
    const name = raw.trim();
    if (!name || seen.has(normalize(name))) continue;
    seen.add(normalize(name));
    out.push(name);
  }
  return out;
}

/** True when the tracker holds something worth showing. */
export function isNonZero(tracker) {
  if (tracker.variant === "checkbox") return tracker.checked === true;
  const v = Number(tracker.value);
  return Number.isFinite(v) && v !== 0;
}

/** Room watch list plus the token's own list. */
export function namesForItem(item, roomNames) {
  const own = item?.metadata?.[ITEM_NAMES_KEY];
  return Array.isArray(own) ? [...roomNames, ...own.filter((n) => typeof n === "string")] : roomNames;
}

/**
 * Given a token's tracker array and the watch list, return the new array,
 * or null when nothing needs to change.
 */
export function applyRules(trackers, names) {
  if (!Array.isArray(trackers) || trackers.length === 0) return null;
  const watch = new Set(names.map(normalize));
  let changed = false;
  const next = trackers.map((t) => {
    if (!t || typeof t !== "object" || !watch.has(normalize(t.name))) return t;
    const show = isNonZero(t);
    const current = t.showOnMap !== false;
    if (show === current) return t;
    changed = true;
    return { ...t, showOnMap: show };
  });
  return changed ? next : null;
}
