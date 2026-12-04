import OBR from "./vendor/obr-sdk.js";
import {
  SEEN_KEY, QUEUE_KEY, ATTACK_CHANNEL, ACTIVATIONS_KEY,
  readSettings, readQueue, readSeen, diffTokens, applyDiff, attachSource, rollEntry,
  shouldAutoRoll, summary, chosen,
} from "./logic.js";

// Runs in every browser. One browser, the "watcher" (the first GM by connection; the first
// player if no GM is in the room), compares tokens' Structure/Stress with what it saw last
// and queues checks. Everyone else just shows the badge and notifications.

let role = "PLAYER";
let myId = null;
let myConn = null;
let watcher = false;
let sceneReady = false;
let settings = readSettings(null);
let busy = false;
let again = false;
let lastItems = null;
let gmIds = new Set();
const recentAttacks = new Map(); // itemId -> { text, at } from Lancer Attack's broadcast
let notified = new Set();         // entry ids already announced in this browser

async function electWatcher() {
  try {
    const players = await OBR.party.getPlayers();
    const me = { id: myId, connectionId: myConn, role };
    const all = [...players, me];
    gmIds = new Set(all.filter((p) => p.role === "GM").map((p) => p.id));
    const pool = all.filter((p) => p.role === "GM");
    const list = (pool.length ? pool : all).map((p) => String(p.connectionId)).sort();
    watcher = list[0] === String(myConn);
  } catch {
    watcher = role === "GM";
  }
}

async function badge(queue) {
  try {
    const n = queue.entries.filter((e) => e.status === "pending" || e.status === "choose").length;
    await OBR.action.setBadgeText(n ? String(n) : undefined);
    await OBR.action.setBadgeBackgroundColor(n ? "#e53935" : "#888");
  } catch { /* cosmetic */ }
}

/** Compare tokens with the last seen values and queue checks (watcher only). */
async function watch(items) {
  if (!sceneReady || !watcher) return;
  if (busy) { again = true; lastItems = items ?? lastItems; return; }
  busy = true;
  try {
    const list = items ?? lastItems ?? await OBR.scene.items.getItems();
    const md = await OBR.scene.getMetadata();
    const d = diffTokens(readSeen(md), list, { activations: md[ACTIVATIONS_KEY], gmIds });
    if (!d.changed && !d.add.length && !d.cancel.length) return;
    let queue = readQueue(md);
    if (d.add.length || d.cancel.length) {
      const now = Date.now();
      for (const e of d.add) {
        const src = recentAttacks.get(e.itemId);
        if (src && now - src.at < 10000) e.source = src.text;
      }
      queue = applyDiff(queue, d);
      for (const e of d.add) if (shouldAutoRoll(e, settings)) queue = rollEntry(queue, e.id, settings, Math.random, "auto");
    }
    await OBR.scene.setMetadata({ [SEEN_KEY]: d.seen, [QUEUE_KEY]: queue });
    if (d.add.length && settings.openPanel && role === "GM") {
      const open = queue.entries.some((e) => d.add.some((a) => a.id === e.id) && (e.status === "pending" || e.status === "choose"));
      if (open) OBR.action.open().catch(() => {});
    }
  } catch (err) {
    console.error("[Lancer Structure]", err);
  } finally {
    busy = false;
    if (again) { again = false; watch(lastItems); }
  }
}

/** Announce new checks and results once per browser. Players don't hear about hidden tokens. */
async function announce(queue) {
  const fresh = queue.entries.filter((e) => !notified.has(`${e.id}:${e.status}`));
  if (!fresh.length) return;
  let visible = null;
  if (role !== "GM") {
    try {
      const items = await OBR.scene.items.getItems(fresh.map((e) => e.itemId));
      visible = new Set(items.filter((i) => i.visible !== false).map((i) => i.id));
    } catch { visible = new Set(); }
  }
  for (const e of fresh) {
    notified.add(`${e.id}:${e.status}`);
    if (visible && !visible.has(e.itemId)) continue;
    if (Date.now() - e.at > 60000 && e.status === "pending") continue; // old, from before this browser opened
    if (e.status === "pending") {
      OBR.notification.show(`${e.name}: ${e.kind === "structure" ? "Structure damage" : "Overheating"} check to roll (${e.dice}d6). Open Structure & Stress.`, "WARNING");
    } else if (e.status === "done" && chosen(e)) {
      const c = chosen(e);
      OBR.notification.show(summary(e), c.severity >= 4 ? "ERROR" : c.severity >= 3 ? "WARNING" : "INFO");
    }
  }
}

let firstQueue = true;
async function onScene(md) {
  const queue = readQueue(md);
  await badge(queue);
  if (firstQueue) {
    // Don't replay what was already there when this browser joined.
    for (const e of queue.entries) notified.add(`${e.id}:${e.status}`);
    firstQueue = false;
    return;
  }
  announce(queue);
}

OBR.onReady(async () => {
  role = await OBR.player.getRole();
  myId = await OBR.player.getId();
  myConn = await OBR.player.getConnectionId();
  OBR.player.onChange(async (p) => { if (p.role !== role) { role = p.role; await electWatcher(); watch(); } });
  OBR.party.onChange(async () => { await electWatcher(); });
  await electWatcher();

  settings = readSettings(await OBR.room.getMetadata());
  OBR.room.onMetadataChange((md) => { settings = readSettings(md); });

  OBR.scene.onReadyChange(async (ready) => {
    sceneReady = ready;
    lastItems = null;
    firstQueue = true;
    notified = new Set();
    if (ready) { onScene(await OBR.scene.getMetadata()); watch(); }
  });
  OBR.scene.onMetadataChange((md) => { onScene(md); });
  OBR.scene.items.onChange((items) => { lastItems = items; watch(items); });

  // Lancer Attack says which hit caused the loss. It only labels checks; the tracker drop queues them.
  OBR.broadcast.onMessage(ATTACK_CHANNEL, async (ev) => {
    const m = ev.data;
    if (!m || m.type !== "log" || !Array.isArray(m.losses) || !m.losses.length) return;
    const now = Date.now();
    const ids = m.losses.map((l) => l.itemId);
    for (const id of ids) recentAttacks.set(id, { text: m.text, at: now });
    if (!watcher || !sceneReady) return;
    try {
      const next = attachSource(readQueue(await OBR.scene.getMetadata()), ids, m.text, now);
      if (next) await OBR.scene.setMetadata({ [QUEUE_KEY]: next });
    } catch { /* label only */ }
  });

  sceneReady = await OBR.scene.isReady();
  if (sceneReady) { onScene(await OBR.scene.getMetadata()); watch(); }
});
