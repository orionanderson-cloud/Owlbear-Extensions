import OBR, { buildCurve, buildLine, buildLabel } from "./vendor/obr-sdk.js";
import { describeToken, loadNpcData, tokenName } from "./stats.js";
import { detectGrid, loadWorld, tokenSize, space, engagement } from "./space.js";
import { outline } from "./hexmath.js";
import { ID, CHANNEL, POPOVER_ID, applyEffects, undoEffects, applyingGM, addLog } from "./apply.js";

const icon = new URL("icon.svg", import.meta.url).href;
const TOOL_ID = `${ID}/tool`;
const MODE_ID = `${ID}/mode`;
const COLORS = { attacker: "#4fc3f7", target: "#ff7043", clear: "#3fd47a", blocked: "#ff4d4d" };

let g = null;           // grid
let role = "PLAYER";
let attackerId = null;
let targetIds = [];       // several for area attacks
let multi = false;       // the dialog has an area attack picked: taps add/remove targets
let toolActive = false;
let drawn = [];         // local item ids

const isToken = (it) => it && it.type === "IMAGE" && (it.layer === "CHARACTER" || it.layer === "MOUNT");

// ---------- drawing ----------
async function clearDrawing() {
  const ids = drawn;
  drawn = [];
  if (ids.length) await OBR.scene.local.deleteItems(ids).catch(() => {});
}

function loopItem(id, loop, color, width, dash = []) {
  const o = loop[0];
  return buildCurve().id(id).position(o).points(loop.map((p) => ({ x: p.x - o.x, y: p.y - o.y })))
    .closed(true).tension(0).strokeColor(color).strokeWidth(width).strokeDash(dash)
    .fillColor(color).fillOpacity(0.12).layer("RULER").disableHit(true).locked(true).build();
}

function spaceItems(prefix, cells, color) {
  const w = Math.max(2, (g?.dpi ?? 100) * 0.04);
  const loops = g?.hex ? outline(g.hex, cells.map((c) => g.hex.cell(c.q, c.r))) : cells.map((c) => c.corners);
  return loops.map((loop, i) => loopItem(`${ID}/${prefix}-${i}`, loop, color, w));
}

/** Stats-aware Lancer Size for a token (NPC data is only in browsers that loaded it). */
function sizeOf(item) {
  const d = describeToken(item, { npcData: loadNpcData(localStorage), isGM: role === "GM" });
  return tokenSize(item, d.size, d.auraSize, g?.dpi);
}

/**
 * Draw the attacker's and targets' spaces, a line to each target and its range / LOS label.
 * Returns [{ id, range, los }] for the targets.
 */
async function redraw() {
  await clearDrawing();
  if (!g || !attackerId) return [];
  const items = await OBR.scene.items.getItems([attackerId, ...targetIds]);
  const a = items.find((i) => i.id === attackerId);
  if (!a) { attackerId = null; return []; }
  targetIds = targetIds.filter((id) => items.some((i) => i.id === id));
  const sa = space(g, a, sizeOf(a));
  const out = spaceItems("a", sa, COLORS.attacker);
  const infos = [];
  const world = targetIds.length ? await loadWorld(OBR, g).catch(() => null) : null;
  const w = Math.max(3, g.dpi * 0.05);
  targetIds.forEach((tid, n) => {
    const t = items.find((i) => i.id === tid);
    const st = space(g, t, sizeOf(t));
    out.push(...spaceItems(`t${n}`, st, COLORS.target));
    const info = engagement(g, world, sa, st);
    infos.push({ id: tid, range: info.range, los: info.los });
    const color = info.los ? COLORS.clear : COLORS.blocked;
    out.push(buildLine().id(`${ID}/line-${n}`).startPosition(info.line.a).endPosition(info.line.b)
      .strokeColor(color).strokeWidth(w).strokeDash(info.los ? [] : [w * 3, w * 2])
      .layer("RULER").disableHit(true).locked(true).build());
    const mid = { x: (info.line.a.x + info.line.b.x) / 2, y: (info.line.a.y + info.line.b.y) / 2 };
    const many = targetIds.length > 1;
    out.push(buildLabel().id(`${ID}/label-${n}`).position(mid)
      .plainText(many ? `Range ${info.range} · ${info.los ? "✓" : "✗ LOS"}` : `Range ${info.range} · ${info.los ? "✓ line of sight" : "✗ no line of sight"}`)
      .pointerDirection("DOWN").backgroundColor("#1b1d24").backgroundOpacity(0.9)
      .fillColor(color).fontWeight(600).padding(many ? 5 : 8).cornerRadius(8)
      .layer("RULER").disableHit(true).locked(true).build());
  });
  drawn = out.map((i) => i.id);
  if (out.length) await OBR.scene.local.addItems(out);
  return infos;
}

/** Tell my open dialog the current targets with their range and line of sight. */
function sendGeometry(infos) {
  return OBR.broadcast.sendMessage(CHANNEL, { type: "geometry", targets: infos }, { destination: "LOCAL" });
}

// ---------- the dialog ----------
async function openDialog(info) {
  const url = new URL("attack.html", import.meta.url);
  url.searchParams.set("a", attackerId);
  url.searchParams.set("t", targetIds[0]);
  if (info) {
    url.searchParams.set("range", String(info.range));
    url.searchParams.set("los", info.los ? "1" : "0");
  }
  let vw = 1200, vh = 800;
  try { vw = await OBR.viewport.getWidth(); vh = await OBR.viewport.getHeight(); } catch { /* defaults */ }
  const narrow = vw < 600;
  const width = Math.min(400, vw - 16);
  const height = Math.max(300, Math.min(narrow ? Math.round(vh * 0.62) : 680, vh - 80));
  await OBR.popover.open({
    id: POPOVER_ID,
    url: url.href,
    width,
    height,
    anchorReference: "POSITION",
    // Phones: along the bottom so the map stays visible above. Desktop: top right.
    anchorPosition: narrow ? { left: vw / 2, top: vh - 8 } : { left: vw - 16, top: 70 },
    anchorOrigin: narrow ? { horizontal: "CENTER", vertical: "BOTTOM" } : { horizontal: "RIGHT", vertical: "TOP" },
    transformOrigin: narrow ? { horizontal: "CENTER", vertical: "BOTTOM" } : { horizontal: "RIGHT", vertical: "TOP" },
    disableClickAway: true,
  });
}

async function reset() {
  attackerId = null;
  targetIds = [];
  multi = false;
  await clearDrawing();
}

async function pick(item) {
  if (!isToken(item)) {
    if (attackerId && !targetIds.length) OBR.notification.show("Attack: tap your mech first, then the target.", "INFO");
    return;
  }
  // Area attack picked in the open dialog: taps add or remove targets.
  if (multi && attackerId && targetIds.length) {
    if (item.id === attackerId) return;
    if (targetIds.includes(item.id)) {
      if (targetIds.length === 1) return; // keep at least one
      targetIds = targetIds.filter((id) => id !== item.id);
    } else targetIds = [...targetIds, item.id];
    await sendGeometry(await redraw());
    return;
  }
  if (!attackerId || targetIds.length) {
    attackerId = item.id;
    targetIds = [];
    multi = false;
    await OBR.popover.close(POPOVER_ID).catch(() => {});
    await redraw();
    OBR.notification.show(`Attacking with ${tokenName(item)}. Now tap the target.`, "INFO");
    return;
  }
  if (item.id === attackerId) { await reset(); return; }
  targetIds = [item.id];
  const [info] = await redraw();
  await openDialog(info);
}

// ---------- messages ----------
async function onMessage(ev) {
  const m = ev.data;
  if (!m || typeof m !== "object") return;
  if (m.type === "log") {
    addLog(m.text);
    if (m.notify !== false) OBR.notification.show(m.text, m.variant ?? "DEFAULT");
    return;
  }
  if (m.type === "done") { // from my own dialog: it closed
    await reset();
    return;
  }
  if (m.type === "again") { // dialog swapped attacker and target
    if (m.attackerId) attackerId = m.attackerId;
    if (Array.isArray(m.targetIds)) targetIds = m.targetIds;
    await sendGeometry(await redraw());
    return;
  }
  if (m.type === "targets-set") { // dialog picked an area attack (multi) or removed targets
    const before = targetIds.join();
    multi = !!m.multi;
    if (Array.isArray(m.ids) && m.ids.length) targetIds = m.ids;
    if (targetIds.join() !== before) await sendGeometry(await redraw());
    return;
  }
  // Players' hits and undos, applied by the GM's client.
  if (m.type === "apply" || m.type === "undo" || m.type === "stats?") {
    if (role !== "GM") return;
    const gm = await applyingGM(OBR);
    if (!gm || gm.id !== OBR.player.id) return;
    if (m.type === "stats?") {
      const npcData = loadNpcData(localStorage);
      const items = await OBR.scene.items.getItems(m.ids ?? []);
      const stats = {};
      for (const it of items) {
        const d = describeToken(it, { npcData, isGM: false });
        if (d.kind !== "unknown") stats[it.id] = { kind: d.kind, label: d.label, defense: d.defense, size: d.size, heatCap: d.heatCap };
      }
      OBR.broadcast.sendMessage(CHANNEL, { type: "stats", reqId: m.reqId, stats }, { destination: "REMOTE" });
      return;
    }
    try {
      if (m.type === "apply") {
        const results = await applyEffects(OBR, m.effects ?? []);
        OBR.broadcast.sendMessage(CHANNEL, { type: "applied", reqId: m.reqId, results }, { destination: "REMOTE" });
      } else {
        await undoEffects(OBR, m.results ?? []);
        OBR.broadcast.sendMessage(CHANNEL, { type: "undone", reqId: m.reqId }, { destination: "REMOTE" });
      }
    } catch (err) {
      OBR.broadcast.sendMessage(CHANNEL, { type: "failed", reqId: m.reqId, error: String(err?.message ?? err) }, { destination: "REMOTE" });
    }
  }
}

// ---------- setup ----------
OBR.onReady(async () => {
  role = await OBR.player.getRole();
  OBR.player.onChange((p) => { role = p.role; });

  await OBR.tool.create({
    id: TOOL_ID,
    icons: [{ icon, label: "Lancer Attack" }],
    shortcut: "K",
    defaultMode: MODE_ID,
  });

  await OBR.tool.createMode({
    id: MODE_ID,
    icons: [{ icon, label: "Attack: tap your mech, then the target", filter: { activeTools: [TOOL_ID] } }],
    cursors: [{ cursor: "crosshair" }],
    preventDrag: { dragging: true },
    onToolClick(ctx, ev) {
      pick(ev.target).catch((err) => console.warn("[Lancer Attack]", err));
      return false;
    },
    onKeyDown(ctx, ev) {
      if (ev.key === "Escape") { OBR.popover.close(POPOVER_ID).catch(() => {}); reset(); }
    },
  });

  OBR.tool.onToolChange(async (id) => {
    const active = id === TOOL_ID;
    if (active === toolActive) return;
    toolActive = active;
    if (!active) { await reset(); return; }
    try { g = await detectGrid(OBR); } catch { g = null; }
    // A token already selected becomes the attacker, so on a phone it's one tap to the target.
    const sel = await OBR.player.getSelection();
    if (sel?.length === 1) {
      const [it] = await OBR.scene.items.getItems(sel);
      if (isToken(it)) {
        attackerId = it.id;
        await redraw();
        OBR.notification.show(`Attacking with ${tokenName(it)}. Tap the target.`, "INFO");
        return;
      }
    }
    OBR.notification.show("Attack: tap your mech, then the target.", "INFO");
  });

  OBR.broadcast.onMessage(CHANNEL, (ev) => { onMessage(ev).catch((err) => console.warn("[Lancer Attack]", err)); });
  OBR.scene.grid.onChange(async () => { try { g = await detectGrid(OBR); } catch { g = null; } });
  OBR.scene.onReadyChange((ready) => { if (!ready) { attackerId = null; targetIds = []; multi = false; drawn = []; } });
});
