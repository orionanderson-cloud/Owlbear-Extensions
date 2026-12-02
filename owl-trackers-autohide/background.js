import OBR from "./vendor/obr-sdk.js";
import { TRACKERS_KEY, readSettings, applyRules, namesForItem } from "./rules.js";

// Runs in every connected browser. The GM's browser updates every token;
// a player's browser only updates tokens that player created, so a player
// who edits their own mech's Overshield sees it appear even if the GM is away.
// Every browser computes the same answer, so overlapping writes are harmless.

let settings = readSettings(null);
let role = "PLAYER";
let playerId = "";
let sceneReady = false;
let busy = false;
let again = false;

function mine(item) {
  return role === "GM" || item.createdUserId === playerId;
}

async function sweep(items) {
  if (!sceneReady || !settings.enabled) return;
  if (busy) { again = true; return; }
  busy = true;
  try {
    const list = items ?? (await OBR.scene.items.getItems());
    const updates = new Map();
    for (const item of list) {
      if (!mine(item)) continue;
      const next = applyRules(item.metadata?.[TRACKERS_KEY], namesForItem(item, settings.names));
      if (next) updates.set(item.id, next);
    }
    if (updates.size) {
      await OBR.scene.items.updateItems([...updates.keys()], (drafts) => {
        for (const d of drafts) d.metadata[TRACKERS_KEY] = updates.get(d.id);
      });
    }
  } catch (err) {
    console.error("[Owl Trackers Auto-hide]", err);
  } finally {
    busy = false;
    if (again) { again = false; sweep(); }
  }
}

OBR.onReady(async () => {
  role = await OBR.player.getRole();
  playerId = await OBR.player.getId();
  OBR.player.onChange((p) => { role = p.role; });

  settings = readSettings(await OBR.room.getMetadata());
  OBR.room.onMetadataChange((md) => { settings = readSettings(md); sweep(); });

  OBR.scene.items.onChange((items) => sweep(items));
  OBR.scene.onReadyChange((ready) => { sceneReady = ready; if (ready) sweep(); });
  sceneReady = await OBR.scene.isReady();
  sweep();
});
