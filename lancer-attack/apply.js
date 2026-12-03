// Writing attack results to tokens, and the messages that carry them between players.
// A player's hit is applied by the GM's client when a GM is in the room (players may not be
// allowed to change enemy tokens); otherwise by whoever rolled it.

import { TRACKERS_KEY, applyToTrackers, undoTrackers } from "./stats.js";
import { GEAR_KEY, changeGear, useGear } from "./gear-state.js";

export const ID = "ringbearer-attack";
export const CHANNEL = `${ID}/msg`;
export const POPOVER_ID = `${ID}/dialog`;
export const LOG_KEY = `${ID}/log`; // localStorage: recent attack summaries

/**
 * effects: [{ itemId, hp, heat, burn, untick: [names], useGear: { key, max, recharge } }]
 * Returns [{ itemId, undo, gearBefore, events, structureLost, stressLost }]. gearBefore: the token's gear-state
 * metadata before (null = it had none), so Undo can put it back.
 */
export async function applyEffects(OBR, effects) {
  const byId = new Map();
  for (const e of effects) {
    const prev = byId.get(e.itemId) ?? { itemId: e.itemId, hp: 0, heat: 0, burn: 0, untick: [], useGear: [] };
    if (e.npc) prev.npc = true;
    prev.hp += e.hp ?? 0; prev.heat += e.heat ?? 0; prev.burn += e.burn ?? 0;
    prev.untick.push(...(e.untick ?? []));
    if (e.useGear) prev.useGear.push(e.useGear);
    byId.set(e.itemId, prev);
  }
  const results = [];
  await OBR.scene.items.updateItems([...byId.keys()], (items) => {
    for (const item of items) {
      const e = byId.get(item.id);
      const r = applyToTrackers(item.metadata[TRACKERS_KEY], e);
      if (r.undo.length) item.metadata[TRACKERS_KEY] = r.list;
      const out = { itemId: item.id, undo: r.undo, events: r.events, structureLost: r.structureLost, stressLost: r.stressLost, npcExposed: r.npcExposed || undefined };
      if (e.useGear.length) {
        // Limited charges and Recharge go into the shared gear state that the sheets read too.
        out.gearBefore = item.metadata[GEAR_KEY] ? JSON.parse(JSON.stringify(item.metadata[GEAR_KEY])) : null;
        changeGear(item, (st) => {
          for (const g of e.useGear) {
            const text = useGear(st, g);
            if (text) out.events.push(`${g.key}: ${text}`);
          }
        });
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
      if (r.gearBefore !== undefined) {
        if (r.gearBefore) item.metadata[GEAR_KEY] = r.gearBefore;
        else delete item.metadata[GEAR_KEY];
      }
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
