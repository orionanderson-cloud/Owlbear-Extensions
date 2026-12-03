// Pure logic for Lancer Structure & Stress (no Owlbear calls), so it can be tested on its own.
//
// Scene metadata:
//   "ringbearer-structure/seen"  = { [itemId]: { st, ss, stMax, ssMax } }   last Structure/Stress seen per token
//   "ringbearer-structure/queue" = { entries: [Entry] }
// Entry = { id, itemId, name, kind: "structure"|"stress", unit: "pc"|"npc"|"ultra", remaining, max, dice,
//           twice, at, source?, status: "pending"|"choose"|"done"|"cancelled", result? }
// Room metadata "ringbearer-structure/settings" = { tables: { pc, npc, ultra }, autoRoll, openPanel }

import { rollCheck, finalOutcome, tableFor } from "./tables.js";

export const ID = "ringbearer-structure";
export const SEEN_KEY = `${ID}/seen`;
export const QUEUE_KEY = `${ID}/queue`;
export const SETTINGS_KEY = `${ID}/settings`;
export const CHANNEL = `${ID}/msg`;

export const TRACKERS_KEY = "com.owl-trackers/trackers";
export const PILOT_KEY = "ringbearer-pilot-import/build";
export const NPC_KEY = "ringbearer-npc-sheets/npc";
export const ACTIVATIONS_KEY = "ringbearer-activations/state";
export const ATTACK_CHANNEL = "ringbearer-attack/msg";

const KEEP_DONE = 25;

export const DEFAULT_SETTINGS = {
  tables: { pc: "maria", npc: "rebake", ultra: "core" },
  autoRoll: "off",   // off | npc (NPCs and Ultras) | all
  openPanel: true,   // GM: open the panel when a check is queued
};

export function readSettings(roomMetadata) {
  const s = roomMetadata?.[SETTINGS_KEY];
  if (!s || typeof s !== "object") return structuredClone(DEFAULT_SETTINGS);
  return {
    tables: { ...DEFAULT_SETTINGS.tables, ...(s.tables ?? {}) },
    autoRoll: ["off", "npc", "all"].includes(s.autoRoll) ? s.autoRoll : "off",
    openPanel: s.openPanel !== false,
  };
}

export function readQueue(sceneMetadata) {
  const q = sceneMetadata?.[QUEUE_KEY];
  return { entries: Array.isArray(q?.entries) ? q.entries.filter((e) => e && e.id && e.itemId) : [] };
}

export function readSeen(sceneMetadata) {
  const s = sceneMetadata?.[SEEN_KEY];
  return s && typeof s === "object" ? s : {};
}

export const norm = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const words = (s) => ` ${String(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ")} `;
const num = (x) => (Number.isFinite(Number(x)) ? Number(x) : null);
export const tokenName = (item) => item?.text?.plainText?.trim() || item?.name?.trim() || "Token";

/** Current Structure and Stress from the token's Owl Trackers ({ st, ss }, either may be null). */
export function readTrackers(item) {
  const list = item?.metadata?.[TRACKERS_KEY];
  if (!Array.isArray(list)) return { st: null, ss: null };
  const get = (name) => {
    const t = list.find((x) => x && x.variant !== "checkbox" && norm(x.name) === name);
    return t ? num(t.value) : null;
  };
  return { st: get("structure"), ss: get("stress") };
}

/** Full Structure/Stress from the token's build, when an extension stored one. */
export function buildMax(item) {
  const b = item?.metadata?.[PILOT_KEY];
  const stats = b?.mech?.stats?.max ?? b?.mech?.stats ?? null;
  return { st: num(stats?.structure), ss: num(stats?.stress) };
}

/** True for NPCs with the Ultra template (NPC Sheets, or "Ultra" in the token name). */
export function isUltra(item) {
  const sheet = item?.metadata?.[NPC_KEY];
  const templates = Array.isArray(sheet?.templates) ? sheet.templates.map((t) => String(t).toLowerCase()) : [];
  if (templates.includes("ultra")) return true;
  return !sheet?.cls && words(`${item?.text?.plainText ?? ""} ${item?.name ?? ""}`).includes(" ultra ");
}

/** NPCs that roll twice and pick: Ultras (Legendary) and the Train (Engine of Death). */
export function rollsTwice(item, unit) {
  if (unit === "ultra") return true;
  const cls = String(item?.metadata?.[NPC_KEY]?.cls ?? "").toLowerCase();
  return cls === "train";
}

/**
 * "pc", "npc" or "ultra". Lancer Activations' side wins when the token is on its list
 * (the GM may have fixed it there), then Pilot Import / NPC Sheets tags, then who placed it.
 */
export function unitOf(item, { activations, gmIds } = {}) {
  const listed = activations?.entries?.find?.((e) => e.id === item.id);
  let side;
  if (listed) side = listed.side === "pc" ? "pc" : "npc";
  else if (item?.metadata?.[PILOT_KEY]) side = "pc";
  else if (item?.metadata?.[NPC_KEY]) side = "npc";
  else if (item?.createdUserId && gmIds && gmIds.size && !gmIds.has(item.createdUserId)) side = "pc";
  else side = "npc";
  if (side === "npc" && isUltra(item)) return "ultra";
  return side;
}

let seq = 0;
const newId = (now) => `${now.toString(36)}-${(seq++).toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

/**
 * Compare the tokens' Structure/Stress with what was seen last time.
 * A drop of N queues N checks (one per point, each with the Structure/Stress left after that point);
 * a rise (undo, repair) cancels that many still-unrolled checks for the token, newest first.
 * Tokens seen for the first time are only recorded.
 * Returns { seen, add: [Entry], cancel: [{ itemId, kind, n }], changed }.
 */
export function diffTokens(prevSeen, items, ctx = {}, now = Date.now()) {
  const seen = {};
  const add = [];
  const cancel = [];
  let changed = false;
  for (const item of items) {
    const cur = readTrackers(item);
    if (cur.st === null && cur.ss === null) continue;
    const before = prevSeen[item.id];
    const bm = buildMax(item);
    const rec = {
      st: cur.st, ss: cur.ss,
      stMax: Math.max(before?.stMax ?? 0, cur.st ?? 0, bm.st ?? 0),
      ssMax: Math.max(before?.ssMax ?? 0, cur.ss ?? 0, bm.ss ?? 0),
    };
    seen[item.id] = rec;
    if (!before || JSON.stringify(before) !== JSON.stringify(rec)) changed = true;
    if (!before) continue;
    let unit = null;
    for (const [kind, k, km] of [["structure", "st", "stMax"], ["stress", "ss", "ssMax"]]) {
      const a = before[k], b = rec[k];
      if (a === null || a === undefined || b === null) continue;
      if (b < a) {
        unit ??= unitOf(item, ctx);
        for (let i = 1; i <= a - b; i++) {
          const remaining = a - i;
          const max = rec[km];
          add.push({
            id: newId(now), itemId: item.id, name: tokenName(item), kind, unit,
            remaining, max, dice: Math.max(1, max - remaining), twice: rollsTwice(item, unit),
            at: now, status: "pending",
          });
        }
      } else if (b > a) cancel.push({ itemId: item.id, kind, n: b - a });
    }
  }
  for (const id of Object.keys(prevSeen)) if (!seen[id]) changed = true;
  return { seen, add, cancel, changed };
}

/** Apply a diff to the queue. Checks at 0 left resolve on the spot (destroyed / meltdown / Exposed). */
export function applyDiff(queue, { add, cancel }) {
  let entries = [...queue.entries];
  for (const c of cancel) {
    let n = c.n;
    for (let i = entries.length - 1; i >= 0 && n > 0; i--) {
      const e = entries[i];
      if (e.itemId === c.itemId && e.kind === c.kind && e.status === "pending") {
        entries[i] = { ...e, status: "cancelled" };
        n--;
      }
    }
  }
  for (const e of add) {
    if (e.remaining <= 0) entries.push({ ...e, status: "done", result: { final: true, ...finalOutcome(e.kind, e.unit, e.max) } });
    else entries.push(e);
  }
  return trim({ entries });
}

/** Keep every open check, plus the most recent finished ones. */
export function trim(queue) {
  const open = (e) => e.status === "pending" || e.status === "choose";
  const done = queue.entries.filter((e) => !open(e) && e.status !== "cancelled");
  const keepDone = new Set(done.slice(-KEEP_DONE).map((e) => e.id));
  return { entries: queue.entries.filter((e) => open(e) || keepDone.has(e.id)) };
}

const patch = (queue, id, fn) => ({ entries: queue.entries.map((e) => (e.id === id ? fn(e) : e)) });

/** Roll a pending check. One set finishes it; two sets (roll twice) wait for a pick. */
export function rollEntry(queue, id, settings, rng = Math.random, by = null) {
  return patch(queue, id, (e) => {
    if (e.status !== "pending") return e;
    const r = rollCheck(e, settings, rng);
    return { ...e, status: r.sets.length > 1 ? "choose" : "done", doneAt: Date.now(), result: { ...r, pick: r.sets.length > 1 ? null : 0, by } };
  });
}

export function pickSet(queue, id, index) {
  return patch(queue, id, (e) => (e.status === "choose" ? { ...e, status: "done", doneAt: Date.now(), result: { ...e.result, pick: index } } : e));
}

export function dismiss(queue, id) {
  return patch(queue, id, (e) => ({ ...e, status: "cancelled" }));
}

/** Change a pending check before it's rolled: unit (table), number of dice, roll twice. */
export function editEntry(queue, id, change) {
  return patch(queue, id, (e) => {
    if (e.status !== "pending") return e;
    const next = { ...e };
    if (change.unit && ["pc", "npc", "ultra"].includes(change.unit)) {
      next.unit = change.unit;
      next.twice = change.unit === "ultra" ? true : change.unit === "pc" ? false : next.twice;
    }
    if (change.dice !== undefined) next.dice = Math.max(1, Math.min(10, Math.round(change.dice)));
    if (change.twice !== undefined) next.twice = !!change.twice;
    return next;
  });
}

/** Record gear destroyed by a check's result (shown on its card). done = no more picks. */
export function noteGear(queue, id, { label, done }) {
  return patch(queue, id, (e) => ({
    ...e,
    gearLost: label ? [...(e.gearLost ?? []), label] : e.gearLost ?? [],
    gearDone: done || e.gearDone || false,
  }));
}

export function clearDone(queue) {
  return { entries: queue.entries.filter((e) => e.status === "pending" || e.status === "choose") };
}

/** Attach an attack summary to recent checks for these tokens that don't have a source yet. */
export function attachSource(queue, itemIds, text, now = Date.now(), windowMs = 10000) {
  const ids = new Set(itemIds);
  let changed = false;
  const entries = queue.entries.map((e) => {
    if (!ids.has(e.itemId) || e.source || now - e.at > windowMs) return e;
    changed = true;
    return { ...e, source: text };
  });
  return changed ? { entries } : null;
}

/** The set the check settled on (null while a roll-twice check waits for a pick). */
export function chosen(e) {
  if (!e?.result) return null;
  if (e.result.final) return e.result;
  const i = e.result.pick;
  return i === null || i === undefined ? null : e.result.sets?.[i] ?? null;
}

export const KIND_LABEL = { structure: "Structure", stress: "Overheating" };

/** One-line summary for notifications. */
export function summary(e) {
  const c = chosen(e);
  if (!c) return `${e.name}: ${KIND_LABEL[e.kind]} check`;
  if (e.result.final) return `${e.name}: ${c.title}. ${c.text}`;
  const extra = c.sub ? ` (${c.sub.label} ${c.sub.value})` : "";
  return `${e.name} ${KIND_LABEL[e.kind]} [${c.dice.join(", ")}]: ${c.title}${extra}. ${c.text}`;
}

/** Should the watcher roll this one by itself? */
export function shouldAutoRoll(e, settings) {
  if (settings.autoRoll === "all") return true;
  return settings.autoRoll === "npc" && e.unit !== "pc";
}

export { tableFor };
