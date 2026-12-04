// Pure logic for Lancer Activations (no Owlbear calls), so it can be tested on its own.
//
// Combat state lives in the scene's metadata, so each map keeps its own fight:
//   scene.metadata["ringbearer-activations/state"] = {
//     round: 1,
//     active: itemId | null,        // whose turn is running now
//     lastSide: "pc" | "npc" | null, // side of the last turn that ended this round
//     first: "pc" | "npc",           // side that goes first this round
//     entries: [{ id, side: "pc" | "npc", max, used }],
//   }
// Settings live in room metadata (ringbearer-activations/settings).

export const ID = "ringbearer-activations";
export const STATE_KEY = `${ID}/state`;
export const SETTINGS_KEY = `${ID}/settings`;

export const TRACKERS_KEY = "com.owl-trackers/trackers";
export const AUTOHIDE_NAMES_KEY = "ringbearer-autohide/names"; // per-token reaction checkbox names
export const PILOT_KEY = "ringbearer-pilot-import/build";
export const NPC_KEY = "ringbearer-npc-sheets/npc";

export const SIDES = ["pc", "npc"];
export const SIDE_LABEL = { pc: "PCs", npc: "Enemies" };

// "mark": how the token's Owl Trackers "Can Act" checkbox follows the tracker.
//   canact = ticked while it has activations left this round (unticked when it starts its last turn); off.
// askMarks: when a turn ends, ask the person who ended it whether to remove the token's Marked! labels.
// tickMarks: labels that start ticked in that dialog (they usually end with the turn); others start unticked.
// skipMarks: labels the dialog never offers (they very rarely end with the turn).
export const DEFAULT_TICK_MARKS = "Impaired, Jammed, Stunned, Slowed, Blinded, Weakened";
export const DEFAULT_SKIP_MARKS = "Lock On, Hidden, Invisible, Grappled, Exposed";
export const DEFAULT_SETTINGS = {
  mark: "canact", refreshReactions: true, askMarks: true,
  tickMarks: DEFAULT_TICK_MARKS, skipMarks: DEFAULT_SKIP_MARKS,
};

// NPCs that take more than one turn a round (NPCs Rebaked / Enhanced Combat).
const MULTI_TURN_CLASSES = { "contract killer": 2, train: 2 };

const clampInt = (n, lo, hi, d) => {
  const v = Math.round(Number(n));
  return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d;
};

export function emptyState() {
  return { round: 1, active: null, lastSide: null, first: "pc", entries: [] };
}

export function readState(sceneMetadata) {
  const s = sceneMetadata?.[STATE_KEY];
  if (!s || typeof s !== "object") return emptyState();
  const entries = (Array.isArray(s.entries) ? s.entries : [])
    .filter((e) => e && typeof e.id === "string")
    .map((e) => {
      const max = clampInt(e.max, 0, 9, 1);
      return { id: e.id, side: e.side === "pc" ? "pc" : "npc", max, used: clampInt(e.used, 0, 9, 0) };
    });
  const ids = new Set(entries.map((e) => e.id));
  return {
    round: clampInt(s.round, 1, 999, 1),
    active: ids.has(s.active) ? s.active : null,
    lastSide: SIDES.includes(s.lastSide) ? s.lastSide : null,
    first: s.first === "npc" ? "npc" : "pc",
    entries,
  };
}

export function readSettings(roomMetadata) {
  const s = roomMetadata?.[SETTINGS_KEY];
  if (!s || typeof s !== "object") return { ...DEFAULT_SETTINGS };
  return {
    mark: s.mark === "off" ? "off" : "canact",
    refreshReactions: s.refreshReactions !== false,
    askMarks: s.askMarks !== false,
    tickMarks: typeof s.tickMarks === "string" ? s.tickMarks.slice(0, 500) : DEFAULT_TICK_MARKS,
    skipMarks: typeof s.skipMarks === "string" ? s.skipMarks.slice(0, 500) : DEFAULT_SKIP_MARKS,
  };
}

export const remaining = (e) => Math.max(0, e.max - e.used);
const find = (state, id) => state.entries.find((e) => e.id === id);
const other = (side) => (side === "pc" ? "npc" : "pc");

/** Which side should act next: alternate, unless the other side has nothing left. null = round over. */
export function nextSide(state) {
  const left = (side) => state.entries.some((e) => e.side === side && remaining(e) > 0 && e.id !== state.active);
  const last = find(state, state.active)?.side ?? state.lastSide;
  const want = last ? other(last) : state.first;
  if (left(want)) return want;
  if (left(other(want))) return other(want);
  return null;
}

export function roundOver(state) {
  return !state.active && state.entries.length > 0 && state.entries.every((e) => remaining(e) === 0);
}

// ---------- guessing side and activations for a new token ----------

const words = (s) => ` ${String(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ")} `;

/** "pc" for tokens set up by Lancer Pilot Import or placed by a player, else "npc". */
export function guessSide(item, gmIds) {
  if (item?.metadata?.[PILOT_KEY]) return "pc";
  if (item?.metadata?.[NPC_KEY]) return "npc";
  if (item?.createdUserId && gmIds && !gmIds.has(item.createdUserId)) return "pc";
  return "npc";
}

/** True for NPCs with the Ultra template (from NPC Sheets, or "Ultra" in the token name). */
export function isUltra(item) {
  const sheet = item?.metadata?.[NPC_KEY];
  const templates = Array.isArray(sheet?.templates) ? sheet.templates.map((t) => String(t).toLowerCase()) : [];
  if (templates.includes("ultra")) return true;
  return !sheet?.cls && words(`${item?.text?.plainText ?? ""} ${item?.name ?? ""}`).includes(" ultra ");
}

/** Turns per round: Ultra template, Contract Killer and Train get 2 (Ultra gets 3 facing 5+ PCs). */
export function guessActivations(item, side, pcCount = 0) {
  if (side === "pc") return 1;
  const sheet = item?.metadata?.[NPC_KEY];
  const name = words(`${item?.text?.plainText ?? ""} ${item?.name ?? ""}`);
  if (isUltra(item)) return pcCount >= 5 ? 3 : 2;
  const cls = String(sheet?.cls ?? "").toLowerCase();
  if (MULTI_TURN_CLASSES[cls]) return MULTI_TURN_CLASSES[cls];
  for (const [k, n] of Object.entries(MULTI_TURN_CLASSES)) if (!sheet?.cls && name.includes(` ${k} `)) return n;
  return 1;
}

// ---------- actions (each returns a new state) ----------

export function addEntries(state, items, gmIds) {
  const have = new Set(state.entries.map((e) => e.id));
  const fresh = items.filter((i) => i && !have.has(i.id));
  const sides = new Map(fresh.map((i) => [i.id, guessSide(i, gmIds)]));
  const pcCount = state.entries.filter((e) => e.side === "pc").length + [...sides.values()].filter((s) => s === "pc").length;
  const added = fresh.map((i) => {
    const side = sides.get(i.id);
    return { id: i.id, side, max: guessActivations(i, side, pcCount), used: 0 };
  });
  return { ...state, entries: [...state.entries, ...added] };
}

export function removeEntry(state, id) {
  return {
    ...state,
    active: state.active === id ? null : state.active,
    entries: state.entries.filter((e) => e.id !== id),
  };
}

/** Drop entries whose token no longer exists. Returns null when nothing changed. */
export function pruneMissing(state, existingIds) {
  const keep = state.entries.filter((e) => existingIds.has(e.id));
  if (keep.length === state.entries.length) return null;
  return { ...state, active: existingIds.has(state.active) ? state.active : null, entries: keep };
}

const patch = (state, id, fn) => ({ ...state, entries: state.entries.map((e) => (e.id === id ? fn(e) : e)) });

/** End the running turn: the activation stays spent. */
export function endTurn(state) {
  const cur = find(state, state.active);
  if (!cur) return { ...state, active: null };
  return { ...state, active: null, lastSide: cur.side };
}

/** Start a turn: spends one activation. Ends whatever turn was running first. */
export function startTurn(state, id) {
  let s = state.active && state.active !== id ? endTurn(state) : state;
  const e = find(s, id);
  if (!e || remaining(e) <= 0 || s.active === id) return s;
  s = patch(s, id, (x) => ({ ...x, used: x.used + 1 }));
  return { ...s, active: id };
}

/** Give back one activation (undo a turn taken by mistake). Cancels the turn if it's the one running. */
export function refundActivation(state, id) {
  const e = find(state, id);
  if (!e || e.used <= 0) return state;
  const s = patch(state, id, (x) => ({ ...x, used: x.used - 1 }));
  return state.active === id ? { ...s, active: null } : s;
}

/** Take one activation away without a turn (e.g. stunned, or a refund clicked by mistake). */
export function spendActivation(state, id) {
  const e = find(state, id);
  if (!e || remaining(e) <= 0) return state;
  return patch(state, id, (x) => ({ ...x, used: x.used + 1 }));
}

/**
 * Whose turn just ended between two states, or null. A turn ends when it stops being the
 * running one and the character is still in the fight. Not a turn end: undo (activation given
 * back), taking the token off the list, and starting the next round or restarting combat.
 */
export function endedTurn(before, after) {
  const id = before?.active;
  if (!id || after?.active === id) return null;
  const was = before.entries.find((e) => e.id === id);
  const now = after?.entries?.find((e) => e.id === id);
  if (!was || !now) return null;
  if (after.round !== before.round || now.used < was.used) return null;
  return id;
}

export function setMax(state, id, max) {
  return patch(state, id, (x) => ({ ...x, max: clampInt(max, 0, 9, x.max) }));
}

export function setSide(state, id, side) {
  return patch(state, id, (x) => ({ ...x, side: side === "pc" ? "pc" : "npc" }));
}

export function setFirst(state, side) {
  return { ...state, first: side === "npc" ? "npc" : "pc" };
}

export function nextRound(state) {
  return {
    ...state,
    round: state.round + 1,
    active: null,
    lastSide: null,
    entries: state.entries.map((e) => ({ ...e, used: 0 })),
  };
}

export function resetCombat(state) {
  return { ...emptyState(), first: state.first, entries: state.entries.map((e) => ({ ...e, used: 0 })) };
}

// ---------- Owl Trackers sync ----------

const norm = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");

/** Should this entry's "Can Act" checkbox be ticked? null = leave it alone. */
export function wantMark(state, entry, mark) {
  if (mark === "canact") return remaining(entry) > 0;
  return null;
}

/**
 * New tracker array with the "Can Act" checkbox set to `checked`, or null if unchanged / no such tracker.
 * A checkbox still called "Activation" (its old name) is renamed "Can Act".
 */
export function setActivationTracker(trackers, checked) {
  if (!Array.isArray(trackers) || checked === null) return null;
  let changed = false;
  const next = trackers.map((t) => {
    if (!t || t.variant !== "checkbox") return t;
    const n = norm(t.name);
    if (n !== "canact" && n !== "activation") return t;
    if (n === "canact" && !!t.checked === checked) return t;
    changed = true;
    return { ...t, name: "Can Act", checked };
  });
  return changed ? next : null;
}

/**
 * What comes back when `entry` starts a turn (Orion's house rules):
 *  - round 1: nothing;
 *  - later rounds: Overwatch and reactions, on the character's first activation of the round only;
 *  - Ultra template: Overwatch on every activation, even in round 1 (other reactions follow the rules above).
 */
export function restoreOnTurnStart(state, entry, ultra) {
  const firstThisRound = entry.used === 1;
  const normal = state.round > 1 && firstThisRound;
  return { overwatch: normal || ultra, reactions: normal };
}

/** Untick Overwatch and/or the token's own reaction checkboxes. */
export function refreshReactions(item, what = { overwatch: true, reactions: true }) {
  const trackers = item?.metadata?.[TRACKERS_KEY];
  if (!Array.isArray(trackers) || (!what.overwatch && !what.reactions)) return null;
  const own = item.metadata?.[AUTOHIDE_NAMES_KEY];
  const names = new Set([
    ...(what.overwatch ? ["overwatch"] : []),
    ...(what.reactions && Array.isArray(own) ? own.map(norm).filter((n) => n !== "overwatch") : []),
  ]);
  let changed = false;
  const next = trackers.map((t) => {
    if (!t || t.variant !== "checkbox" || !t.checked || !names.has(norm(t.name))) return t;
    changed = true;
    return { ...t, checked: false };
  });
  return changed ? next : null;
}

// ---------- Marked! labels ----------
//
// Marked! (Battle-System) draws each label as a PATH item attached to the token, named after the
// label, with metadata "com.battle-system.mark/direction" = 601..604 (Top/Bottom/Right/Left). The
// label text and its counter are attached to that PATH, so deleting the PATH removes the whole label,
// which is what Marked! itself does when you toggle a label off.

export const MARK_DIRECTION_KEY = "com.battle-system.mark/direction";

export function isMarkOn(item, tokenId) {
  return !!item && item.type === "PATH" && item.attachedTo === tokenId
    && [601, 602, 603, 604].includes(item.metadata?.[MARK_DIRECTION_KEY]);
}

const nameList = (list) => String(list ?? "").split(/[,\n]/).map(norm).filter(Boolean);

/**
 * Labels on a token: [{ name, ids }] (a name can appear twice if it was added from two directions).
 * Labels named in skipMarks (comma-separated) are left out.
 */
export function marksOn(items, tokenId, skipMarks = "") {
  const skip = nameList(skipMarks);
  const byName = new Map();
  for (const i of items) {
    if (!isMarkOn(i, tokenId)) continue;
    const name = String(i.name ?? "").trim() || "(unnamed label)";
    if (skip.includes(norm(name))) continue;
    if (!byName.has(name)) byName.set(name, []);
    byName.get(name).push(i.id);
  }
  return [...byName].map(([name, ids]) => ({ name, ids })).sort((a, b) => a.name.localeCompare(b.name));
}

/** Should this label start ticked for removal? tickMarks is a comma-separated list of names. */
export function tickedByDefault(name, tickMarks) {
  return nameList(tickMarks).includes(norm(name));
}
