// Writing attack results to tokens, and the messages that carry them between players.
// A player's hit is applied by the GM's client when a GM is in the room (players may not be
// allowed to change enemy tokens); otherwise by whoever rolled it.

import { TRACKERS_KEY, NPC_SHEET_KEY, applyToTrackers, undoTrackers } from "./stats.js";

export const ID = "ringbearer-attack";
export const CHANNEL = `${ID}/msg`;
export const POPOVER_ID = `${ID}/dialog`;
export const LOG_KEY = `${ID}/log`; // localStorage: recent attack summaries

/**
 * effects: [{ itemId, hp, heat, burn, untick: [names], markUsed: name }]
 * Returns [{ itemId, undo, usedBefore, events, structureLost, stressLost }].
 */
export async function applyEffects(OBR, effects) {
  const byId = new Map();
  for (const e of effects) {
    const prev = byId.get(e.itemId) ?? { itemId: e.itemId, hp: 0, heat: 0, burn: 0, untick: [], markUsed: [] };
    prev.hp += e.hp ?? 0; prev.heat += e.heat ?? 0; prev.burn += e.burn ?? 0;
    prev.untick.push(...(e.untick ?? []));
    if (e.markUsed) prev.markUsed.push(e.markUsed);
    byId.set(e.itemId, prev);
  }
  const results = [];
  await OBR.scene.items.updateItems([...byId.keys()], (items) => {
    for (const item of items) {
      const e = byId.get(item.id);
      const r = applyToTrackers(item.metadata[TRACKERS_KEY], e);
      if (r.undo.length) item.metadata[TRACKERS_KEY] = r.list;
      const out = { itemId: item.id, undo: r.undo, events: r.events, structureLost: r.structureLost, stressLost: r.stressLost };
      const sheet = item.metadata[NPC_SHEET_KEY];
      if (e.markUsed.length && sheet?.cls) {
        out.usedBefore = sheet.used ?? [];
        item.metadata[NPC_SHEET_KEY] = { ...sheet, used: [...new Set([...(sheet.used ?? []), ...e.markUsed])] };
        out.events.push(`${e.markUsed.join(", ")} used`);
      }
      results.push(out);
    }
  });
  return results;
}

export async function undoEffects(OBR, results) {
  const byId = new Map(results.map((r) => [r.itemId, r]));
  await OBR.scene.items.updateItems([...byId.keys()], (items) => {
    for (const item of items) {
      const r = byId.get(item.id);
      if (r.undo?.length) item.metadata[TRACKERS_KEY] = undoTrackers(item.metadata[TRACKERS_KEY], r.undo);
      if (r.usedBefore && item.metadata[NPC_SHEET_KEY]) item.metadata[NPC_SHEET_KEY] = { ...item.metadata[NPC_SHEET_KEY], used: r.usedBefore };
    }
  });
}

/** The GM whose client applies players' hits: the first GM in the room by connection id, or null. */
export async function applyingGM(OBR) {
  const players = await OBR.party.getPlayers();
  const gms = players.filter((p) => p.role === "GM");
  const me = { id: OBR.player.id, connectionId: await OBR.player.getConnectionId(), role: await OBR.player.getRole() };
  if (me.role === "GM") gms.push(me);
  gms.sort((a, b) => String(a.connectionId).localeCompare(String(b.connectionId)));
  return gms[0] ?? null;
}

export function addLog(text) {
  try {
    const log = JSON.parse(localStorage.getItem(LOG_KEY) || "[]");
    log.unshift({ at: Date.now(), text });
    localStorage.setItem(LOG_KEY, JSON.stringify(log.slice(0, 30)));
  } catch { /* storage off */ }
}

export function readLog() {
  try { return JSON.parse(localStorage.getItem(LOG_KEY) || "[]"); } catch { return []; }
}

export function applyTheme(OBR) {
  return OBR.theme.getTheme().then((theme) => {
    document.documentElement.dataset.mode = theme.mode;
    OBR.theme.onChange((t) => { document.documentElement.dataset.mode = t.mode; });
  }).catch(() => {});
}
