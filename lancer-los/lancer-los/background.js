import OBR, { buildLine, buildShape, buildCurve, buildLabel } from "./vendor/obr-sdk.js";
import {
  makeGrid, makeWorld, snap, checkLine, itemToShape, boundsToShape, dist,
} from "./geometry.js";
import { ID, HEX_KEY, SETTINGS_KEY, BLOCK_KEY, LINE_CHANNEL, SHARE_KEY, DEFAULT_SETTINGS, COLORS } from "./shared.js";

const icon = new URL("icon.svg", import.meta.url).href;
const iconMark = new URL("icon-mark.svg", import.meta.url).href;
const iconBlock = new URL("icon-block.svg", import.meta.url).href;
const TOOL_ID = `${ID}/tool`;
const MODE_CHECK = `${ID}/mode-check`;
const MODE_MARK = `${ID}/mode-mark`;

// ---------- state ----------
let grid = null;           // geometry grid model (null = unsupported grid / no scene)
let gridProblem = "";
let storedHexes = [];      // [[x, y], ...] centres from scene metadata
let hexKeys = new Set();
let settings = { ...DEFAULT_SETTINGS };
let itemShapes = [];       // tagged items + walls
let world = null;
let toolActive = false;
let myName = "";
let line = null;           // { a, aCell, b, bCell, mode }
let paint = null;          // { add: boolean, keys: Set } while painting hexes

function share() {
  try { return localStorage.getItem(SHARE_KEY) !== "off"; } catch { return true; }
}

// ---------- grid detection ----------
// Read the real grid from Owlbear by snapping test points, so the grid offset and
// hex orientation come from the scene instead of being hardcoded.
async function detectGrid() {
  const type = await OBR.scene.grid.getType();
  const dpi = await OBR.scene.grid.getDpi();
  if (type !== "SQUARE" && type !== "HEX_VERTICAL" && type !== "HEX_HORIZONTAL") {
    grid = null;
    gridProblem = "Line of sight works on hex and square grids only.";
    return;
  }
  const snapC = (p) => OBR.scene.grid.snapPosition(p, 1, false, true);
  const origin = await snapC({ x: dpi * 0.37, y: dpi * 0.23 });
  if (type === "SQUARE") {
    grid = makeGrid({ kind: "SQUARE", origin, size: dpi });
  } else {
    const h = await snapC({ x: origin.x + dpi, y: origin.y });
    const v = await snapC({ x: origin.x, y: origin.y + dpi });
    const tol = dpi * 0.02;
    if (Math.abs(h.y - origin.y) < tol && Math.abs(h.x - origin.x) > dpi / 2) {
      grid = makeGrid({ kind: "HEX_POINTY", origin, size: Math.abs(h.x - origin.x) });
    } else if (Math.abs(v.x - origin.x) < tol && Math.abs(v.y - origin.y) > dpi / 2) {
      grid = makeGrid({ kind: "HEX_FLAT", origin, size: Math.abs(v.y - origin.y) });
    } else {
      grid = makeGrid({ kind: type === "HEX_VERTICAL" ? "HEX_POINTY" : "HEX_FLAT", origin, size: dpi });
    }
  }
  gridProblem = "";
}

function rebuildWorld() {
  if (!grid) { world = null; return; }
  hexKeys = new Set(storedHexes.map(([x, y]) => grid.cellAt({ x, y }).key));
  world = makeWorld(grid, hexKeys, itemShapes, settings);
}

async function readMetadata(meta) {
  storedHexes = Array.isArray(meta[HEX_KEY]) ? meta[HEX_KEY] : [];
  settings = { ...DEFAULT_SETTINGS, ...(meta[SETTINGS_KEY] ?? {}) };
}

async function readItems(items) {
  const shapes = [];
  const images = [];
  for (const it of items) {
    const tagged = it.metadata?.[BLOCK_KEY] === true;
    const wall = settings.walls && it.type === "WALL" && it.blocking !== false;
    if (!tagged && !wall) continue;
    if (it.type === "IMAGE" || it.type === "TEXT" || it.type === "LABEL") images.push(it.id);
    else {
      const s = itemToShape(it);
      if (s) shapes.push(s);
    }
  }
  for (const id of images) {
    try { shapes.push(boundsToShape(id, await OBR.scene.items.getItemBounds([id]))); } catch { /* deleted meanwhile */ }
  }
  itemShapes = shapes;
}

async function refreshAll() {
  try {
    await detectGrid();
    await readMetadata(await OBR.scene.getMetadata());
    await readItems(await OBR.scene.items.getItems());
  } catch (err) {
    grid = null;
    gridProblem = "No scene open.";
  }
  rebuildWorld();
  redrawOverlay();
  redrawLine();
}

// ---------- local item sync ----------
// Each "owner" (my line, the blocker overlay, each other player's line) has a set of
// local items. We diff against what we last sent so dragging stays smooth.
const sent = new Map();   // owner -> Map(id -> item)
const wanted = new Map(); // owner -> item[]
let pumping = false;
const COPY = ["position", "startPosition", "endPosition", "points", "style", "text", "visible", "width", "height", "zIndex"];

function setOwner(owner, items) {
  wanted.set(owner, items);
  pump();
}

async function pump() {
  if (pumping) return;
  pumping = true;
  try {
    while (wanted.size) {
      const [owner, items] = wanted.entries().next().value;
      wanted.delete(owner);
      await syncOwner(owner, items);
    }
  } finally {
    pumping = false;
  }
}

async function syncOwner(owner, items) {
  const have = sent.get(owner) ?? new Map();
  const want = new Map(items.map((i) => [i.id, i]));
  const del = [...have.keys()].filter((id) => !want.has(id));
  const add = items.filter((i) => !have.has(i.id) || have.get(i.id).type !== i.type);
  const upd = items.filter((i) => have.has(i.id) && have.get(i.id).type === i.type);
  try {
    if (del.length) await OBR.scene.local.deleteItems(del);
    if (upd.length) {
      await OBR.scene.local.updateItems(upd.map((i) => have.get(i.id)), (drafts) => {
        for (const d of drafts) {
          const s = want.get(d.id);
          for (const k of COPY) if (k in s) d[k] = s[k];
        }
      }, true);
    }
    if (add.length) {
      const replace = add.filter((i) => have.has(i.id)).map((i) => i.id);
      if (replace.length) await OBR.scene.local.deleteItems(replace);
      await OBR.scene.local.addItems(add);
    }
    sent.set(owner, want);
  } catch (err) {
    // The scene may have changed under us; forget what we had so the next draw starts clean.
    sent.delete(owner);
    console.warn("[LOS]", err);
  }
}

// ---------- drawing helpers ----------
const ident = (owner, name) => `${ID}/${owner}/${name}`;

function lineItem(id, a, b, color, width, dash = [], opacity = 1) {
  return buildLine().id(id).startPosition(a).endPosition(b)
    .strokeColor(color).strokeWidth(width).strokeOpacity(opacity).strokeDash(dash)
    .layer("RULER").disableHit(true).locked(true).build();
}
function dotItem(id, p, color, size) {
  return buildShape().id(id).shapeType("CIRCLE").width(size).height(size).position(p)
    .fillColor(color).fillOpacity(1).strokeColor("#111111").strokeWidth(size * 0.15).strokeOpacity(0.8)
    .layer("RULER").disableHit(true).locked(true).build();
}
function polyItem(id, center, corners, { stroke, fill = stroke, fillOpacity = 0, width = 2, dash = [], layer = "RULER", strokeOpacity = 1 }) {
  return buildCurve().id(id).position(center)
    .points(corners.map((k) => ({ x: k.x - center.x, y: k.y - center.y })))
    .closed(true).tension(0)
    .strokeColor(stroke).strokeWidth(width).strokeOpacity(strokeOpacity).strokeDash(dash)
    .fillColor(fill).fillOpacity(fillOpacity)
    .layer(layer).disableHit(true).locked(true).build();
}
function polylineItem(id, pts, { stroke, width, dash = [] }) {
  const o = pts[0];
  return buildCurve().id(id).position(o).points(pts.map((p) => ({ x: p.x - o.x, y: p.y - o.y })))
    .closed(false).tension(0).strokeColor(stroke).strokeWidth(width).strokeDash(dash).fillOpacity(0)
    .layer("RULER").disableHit(true).locked(true).build();
}
function labelItem(id, p, text, color) {
  return buildLabel().id(id).position(p).plainText(text)
    .pointerDirection("DOWN").backgroundColor("#1b1d24").backgroundOpacity(0.9)
    .fillColor(color).fontWeight(600).padding(8).cornerRadius(8)
    .layer("RULER").disableHit(true).locked(true).build();
}

/** Plain data describing a drawn line, so it can be sent to other players. */
function describe() {
  if (!line || !grid || !world) return null;
  const { a, aCell, b, bCell } = line;
  const r = checkLine(world, grid, a, aCell, b, bCell);
  const hit = r.blockT === null ? null : { x: a.x + (b.x - a.x) * r.blockT, y: a.y + (b.y - a.y) * r.blockT };
  let text;
  if (r.clear) text = `✓ Line of sight · range ${r.distance}`;
  else if (r.anyClear) text = `✗ This line is blocked · clear from another point (dashed) · range ${r.distance}`;
  else text = `✗ No line of sight · range ${r.distance}`;
  return {
    a, b, hit, alt: r.alt, text, clear: r.clear, anyClear: r.anyClear,
    aCorners: aCell.corners, aCenter: aCell.center, bCorners: bCell.corners, bCenter: bCell.center,
    size: grid.size,
  };
}

function itemsFor(owner, d, who = "") {
  if (!d) return [];
  const w = Math.max(2, d.size * 0.045);
  const items = [];
  const cellStyle = { stroke: COLORS.cell, width: Math.max(1.5, d.size * 0.025), dash: [d.size * 0.08, d.size * 0.06], strokeOpacity: 0.9 };
  items.push(polyItem(ident(owner, "cellA"), d.aCenter, d.aCorners, cellStyle));
  items.push(polyItem(ident(owner, "cellB"), d.bCenter, d.bCorners, cellStyle));
  if (d.alt) items.push(lineItem(ident(owner, "alt"), d.alt.a, d.alt.b, COLORS.clear, w * 0.8, [d.size * 0.12, d.size * 0.08], 0.85));
  if (d.hit) {
    if (dist(d.a, d.hit) > 0.5) items.push(lineItem(ident(owner, "clear"), d.a, d.hit, COLORS.clear, w));
    items.push(lineItem(ident(owner, "blocked"), d.hit, d.b, COLORS.blocked, w));
    items.push(dotItem(ident(owner, "hit"), d.hit, COLORS.blocked, d.size * 0.14));
  } else {
    items.push(lineItem(ident(owner, "clear"), d.a, d.b, COLORS.clear, w));
  }
  items.push(dotItem(ident(owner, "dotA"), d.a, "#ffffff", d.size * 0.16));
  items.push(dotItem(ident(owner, "dotB"), d.b, "#ffffff", d.size * 0.16));
  const color = d.clear ? COLORS.clear : d.anyClear ? COLORS.warn : COLORS.blocked;
  const top = Math.min(...d.bCorners.map((k) => k.y));
  items.push(labelItem(ident(owner, "label"), { x: d.bCenter.x, y: top - d.size * 0.05 }, who ? `${who}: ${d.text}` : d.text, color));
  return items;
}

let lastShare = 0;
let shareTimer = null;
function redrawLine(final = false) {
  const d = describe();
  setOwner("me", itemsFor("me", d));
  if (!share()) return;
  const send = () => {
    lastShare = Date.now();
    OBR.broadcast.sendMessage(LINE_CHANNEL, { line: d, name: myName }, { destination: "REMOTE" }).catch(() => {});
  };
  clearTimeout(shareTimer);
  if (final || Date.now() - lastShare > 120) send();
  else shareTimer = setTimeout(send, 120);
}

function clearLine() {
  line = null;
  redrawLine(true);
}

function overlayItems() {
  if (!toolActive || !grid) return [];
  const items = [];
  const keys = new Set(hexKeys);
  if (paint) for (const k of paint.keys) paint.add ? keys.add(k) : keys.delete(k);
  for (const k of keys) {
    const c = grid.cellByKey(k);
    items.push(polyItem(ident("overlay", `hex/${k}`), c.center, c.corners, {
      stroke: COLORS.blocked, fill: COLORS.blocked, fillOpacity: 0.28, width: Math.max(1.5, grid.size * 0.03),
      layer: "DRAWING", strokeOpacity: 0.9,
    }));
  }
  for (const s of itemShapes) {
    const style = { stroke: COLORS.blocked, width: Math.max(2, grid.size * 0.04), dash: [grid.size * 0.1, grid.size * 0.07] };
    if (s.kind === "polygon") {
      const c = s.points.reduce((m, p) => ({ x: m.x + p.x / s.points.length, y: m.y + p.y / s.points.length }), { x: 0, y: 0 });
      items.push(polyItem(ident("overlay", `item/${s.id}`), c, s.points, { ...style, layer: "RULER" }));
    } else {
      items.push(polylineItem(ident("overlay", `item/${s.id}`), s.points, style));
    }
  }
  return items;
}
function redrawOverlay() {
  setOwner("overlay", overlayItems());
}

// ---------- check mode ----------
function snapMode(ev) {
  if (ev.shiftKey) return "free";
  if (ev.altKey) return "center";
  return "corner";
}

function needGrid() {
  if (grid && world) return true;
  OBR.notification.show(gridProblem || "Line of sight: grid not ready yet.", "WARNING");
  return false;
}

// ---------- mark mode ----------
function toggleKeyOnScene(keys, add) {
  const set = new Map(storedHexes.map(([x, y]) => [grid.cellAt({ x, y }).key, [x, y]]));
  for (const k of keys) {
    if (add) {
      const c = grid.cellByKey(k).center;
      set.set(k, [Math.round(c.x * 100) / 100, Math.round(c.y * 100) / 100]);
    } else set.delete(k);
  }
  storedHexes = [...set.values()];
  rebuildWorld();
  return OBR.scene.setMetadata({ [HEX_KEY]: storedHexes });
}

// ---------- setup ----------
OBR.onReady(async () => {
  myName = await OBR.player.getName();
  OBR.player.onChange((p) => { myName = p.name; });

  await OBR.tool.create({
    id: TOOL_ID,
    icons: [{ icon, label: "Line of Sight" }],
    shortcut: "L",
    defaultMode: MODE_CHECK,
  });

  await OBR.tool.createMode({
    id: MODE_CHECK,
    icons: [{ icon, label: "Check line of sight (drag; snaps to hex corners)", filter: { activeTools: [TOOL_ID] } }],
    cursors: [{ cursor: "crosshair" }],
    onToolDragStart(ctx, ev) {
      if (!needGrid()) return;
      const s = snap(grid, ev.pointerPosition, snapMode(ev));
      line = { a: s.point, aCell: s.cell, b: s.point, bCell: s.cell };
      redrawLine();
    },
    onToolDragMove(ctx, ev) {
      if (!line || !grid) return;
      const s = snap(grid, ev.pointerPosition, snapMode(ev));
      if (dist(s.point, line.b) < 1e-6 && s.cell.key === line.bCell.key) return;
      line.b = s.point;
      line.bCell = s.cell;
      redrawLine();
    },
    onToolDragEnd() {
      if (line) redrawLine(true);
    },
    onToolDragCancel() { clearLine(); },
    onToolClick() { clearLine(); return false; },
    onKeyDown(ctx, ev) { if (ev.key === "Escape") clearLine(); },
  });

  await OBR.tool.createMode({
    id: MODE_MARK,
    icons: [{ icon: iconMark, label: "Mark blocking hexes (click or drag)", filter: { activeTools: [TOOL_ID] } }],
    cursors: [{ cursor: "cell" }],
    onToolClick(ctx, ev) {
      if (!needGrid()) return false;
      const k = grid.cellAt(ev.pointerPosition).key;
      toggleKeyOnScene([k], !hexKeys.has(k)).then(redrawOverlay);
      redrawOverlay();
      return false;
    },
    onToolDragStart(ctx, ev) {
      if (!needGrid()) return;
      const k = grid.cellAt(ev.pointerPosition).key;
      paint = { add: !hexKeys.has(k), keys: new Set([k]) };
      redrawOverlay();
    },
    onToolDragMove(ctx, ev) {
      if (!paint || !grid) return;
      const k = grid.cellAt(ev.pointerPosition).key;
      if (paint.keys.has(k)) return;
      paint.keys.add(k);
      redrawOverlay();
    },
    async onToolDragEnd() {
      if (!paint) return;
      const p = paint;
      paint = null;
      await toggleKeyOnScene(p.keys, p.add);
      redrawOverlay();
    },
    onToolDragCancel() { paint = null; redrawOverlay(); },
  });

  await OBR.tool.createAction({
    id: `${ID}/clear-line`,
    icons: [{ icon, label: "Clear my line (Esc)", filter: { activeTools: [TOOL_ID], activeModes: [MODE_CHECK] } }],
    onClick() { clearLine(); },
  });

  // Right-click a drawing, wall line or prop: make it block line of sight.
  const blockTypes = ["SHAPE", "CURVE", "LINE", "IMAGE", "PATH"].map((t, i, arr) => ({
    key: "type", value: t, coordinator: i < arr.length - 1 ? "||" : undefined,
  }));
  OBR.contextMenu.create({
    id: `${ID}/context`,
    icons: [
      {
        icon: iconBlock,
        label: "Stop blocking line of sight",
        filter: { roles: ["GM"], every: [{ key: ["metadata", BLOCK_KEY], value: true }] },
      },
      {
        icon: iconBlock,
        label: "Blocks line of sight",
        filter: { roles: ["GM"], some: blockTypes },
      },
    ],
    async onClick(context) {
      const on = !context.items.every((i) => i.metadata?.[BLOCK_KEY] === true);
      await OBR.scene.items.updateItems(context.items.map((i) => i.id), (drafts) => {
        for (const d of drafts) {
          if (on) d.metadata[BLOCK_KEY] = true;
          else delete d.metadata[BLOCK_KEY];
        }
      });
      OBR.notification.show(on ? "Now blocks line of sight." : "No longer blocks line of sight.", "INFO");
    },
  });

  OBR.tool.onToolChange((id) => {
    const active = id === TOOL_ID;
    if (active === toolActive) return;
    toolActive = active;
    if (!active) clearLine();
    redrawOverlay();
  });
  toolActive = (await OBR.tool.getActiveTool()) === TOOL_ID;

  // Lines from other players
  OBR.broadcast.onMessage(LINE_CHANNEL, ({ data, connectionId }) => {
    const d = data?.line ?? null;
    setOwner(`p-${connectionId}`, itemsFor(`p-${connectionId}`, d, data?.name ?? ""));
  });
  OBR.party.onChange((players) => {
    const live = new Set(players.map((p) => `p-${p.connectionId}`));
    for (const owner of sent.keys()) if (owner.startsWith("p-") && !live.has(owner)) setOwner(owner, []);
  });

  // Scene changes
  let ready = false;
  const onReady = async (r) => {
    ready = r;
    sent.clear();
    line = null;
    if (r) await refreshAll();
    else { grid = null; world = null; gridProblem = "No scene open."; }
  };
  OBR.scene.onReadyChange(onReady);
  await onReady(await OBR.scene.isReady());

  OBR.scene.grid.onChange(async () => { if (ready) await refreshAll(); });
  OBR.scene.onMetadataChange(async (meta) => {
    const before = JSON.stringify([storedHexes, settings]);
    await readMetadata(meta);
    if (JSON.stringify([storedHexes, settings]) === before) return;
    await readItems(await OBR.scene.items.getItems());
    rebuildWorld();
    redrawOverlay();
    if (line) redrawLine(true);
  });
  OBR.scene.items.onChange(async (items) => {
    const before = JSON.stringify(itemShapes);
    await readItems(items);
    if (JSON.stringify(itemShapes) === before) return;
    rebuildWorld();
    redrawOverlay();
    if (line) redrawLine(true);
  });
});
