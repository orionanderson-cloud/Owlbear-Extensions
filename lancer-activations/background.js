import OBR from "./vendor/obr-sdk.js";
import {
  ID, STATE_KEY, TRACKERS_KEY, readState, readSettings, pruneMissing,
  wantMark, setActivationTracker, refreshReactions, restoreOnTurnStart, isUltra,
} from "./state.js";
import { addItems, isToken } from "./store.js";

// Runs in every browser. Only the GM's browser writes to tokens, so two
// browsers never fight over the same checkbox.

const icon = new URL("icon.svg", import.meta.url).href;
let role = "PLAYER";
let settings = readSettings(null);
let sceneReady = false;
let lastActive; // undefined until the first read, so a reload doesn't refresh reactions
let lastIds;    // entry ids at the last sync, to untick "Can Act" on tokens taken off the list
let busy = false;
let again = false;

async function badge(state) {
  try {
    if (!sceneReady || state.entries.length === 0) await OBR.action.setBadgeText(undefined);
    else await OBR.action.setBadgeText(`R${state.round}`);
  } catch { /* cosmetic */ }
}

async function sync() {
  if (!sceneReady) return;
  if (busy) { again = true; return; }
  busy = true;
  try {
    const state = readState(await OBR.scene.getMetadata());
    await badge(state);
    if (role !== "GM") { lastActive = state.active; return; }

    const items = await OBR.scene.items.getItems();
    const byId = new Map(items.map((i) => [i.id, i]));

    // Tokens deleted from the scene leave the list.
    const pruned = pruneMissing(state, new Set(byId.keys()));
    if (pruned) { await OBR.scene.setMetadata({ [STATE_KEY]: pruned }); return; }

    const updates = new Map();
    // A turn just started: Overwatch / reactions may come back (see restoreOnTurnStart).
    if (settings.refreshReactions && lastActive !== undefined && state.active && state.active !== lastActive) {
      const item = byId.get(state.active);
      const entry = state.entries.find((e) => e.id === state.active);
      const next = item && entry ? refreshReactions(item, restoreOnTurnStart(state, entry, isUltra(item))) : null;
      if (next) updates.set(state.active, next);
    }
    lastActive = state.active;

    const ids = new Set(state.entries.map((e) => e.id));
    if (settings.mark !== "off") {
      // Taken off the list (or the list cleared): no longer in the fight, so untick.
      for (const id of lastIds ?? []) {
        if (ids.has(id) || !byId.has(id)) continue;
        const next = setActivationTracker(updates.get(id) ?? byId.get(id).metadata?.[TRACKERS_KEY], false);
        if (next) updates.set(id, next);
      }
      for (const e of state.entries) {
        const item = byId.get(e.id);
        const base = updates.get(e.id) ?? item?.metadata?.[TRACKERS_KEY];
        const next = setActivationTracker(base, wantMark(state, e, settings.mark));
        if (next) updates.set(e.id, next);
      }
    }

    lastIds = ids;

    if (updates.size) {
      await OBR.scene.items.updateItems([...updates.keys()], (drafts) => {
        for (const d of drafts) d.metadata[TRACKERS_KEY] = updates.get(d.id);
      });
    }
  } catch (err) {
    console.error("[Lancer Activations]", err);
  } finally {
    busy = false;
    if (again) { again = false; sync(); }
  }
}

OBR.onReady(async () => {
  role = await OBR.player.getRole();
  OBR.player.onChange((p) => { role = p.role; });

  settings = readSettings(await OBR.room.getMetadata());
  OBR.room.onMetadataChange((md) => { settings = readSettings(md); sync(); });

  OBR.scene.onMetadataChange(() => sync());
  OBR.scene.onReadyChange((ready) => { sceneReady = ready; lastActive = undefined; lastIds = undefined; sync(); });
  // A token deleted from the scene leaves the list. Other token changes (moves,
  // tracker edits by hand) don't trigger a sync, so they're left alone.
  OBR.scene.items.onChange(async (items) => {
    if (role !== "GM" || !sceneReady) return;
    try {
      const pruned = pruneMissing(readState(await OBR.scene.getMetadata()), new Set(items.map((i) => i.id)));
      if (pruned) await OBR.scene.setMetadata({ [STATE_KEY]: pruned });
    } catch { /* scene closing */ }
  });
  sceneReady = await OBR.scene.isReady();
  sync();

  OBR.contextMenu.create({
    id: `${ID}/context-menu`,
    icons: [{
      icon,
      label: "Add to Activations",
      filter: {
        roles: ["GM"],
        every: [
          { key: "layer", value: "CHARACTER", coordinator: "||" },
          { key: "layer", value: "MOUNT" },
        ],
      },
    }],
    async onClick(context) {
      await addItems(context.items.filter(isToken));
      await OBR.notification.show("Added to Activations.");
    },
  });
});

