// Owlbear glue shared by the popover and the background script.
import OBR from "./vendor/obr-sdk.js";
import { STATE_KEY, readState, addEntries } from "./state.js";

export async function getState() {
  return readState(await OBR.scene.getMetadata());
}

/** Read the scene's combat state, apply fn, and save it if it changed. */
export async function update(fn) {
  const before = await getState();
  const after = fn(before);
  if (after && JSON.stringify(after) !== JSON.stringify(before)) {
    await OBR.scene.setMetadata({ [STATE_KEY]: after });
  }
  return after ?? before;
}

/** Ids of the GMs we know about (connected now, plus this player if GM). */
export async function gmIds() {
  const ids = new Set();
  if ((await OBR.player.getRole()) === "GM") ids.add(await OBR.player.getId());
  try {
    for (const p of await OBR.party.getPlayers()) if (p.role === "GM") ids.add(p.id);
  } catch { /* party not available */ }
  return ids;
}

export async function addItems(items) {
  const gms = await gmIds();
  return update((s) => addEntries(s, items, gms));
}

export const isToken = (item) => item && (item.layer === "CHARACTER" || item.layer === "MOUNT");
