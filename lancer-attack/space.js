// Where tokens are: the scene grid, Lancer Size footprints, and range / line of sight between
// two tokens' spaces, with the blockers marked by Lancer Line of Sight.
// geometry.js is a copy of Lancer Line of Sight's, hexmath.js a copy of Lancer Auras'.

import { makeGrid, makeWorld, samplePoints, itemToShape, boundsToShape, dist } from "./geometry.js";
import { makeHexGrid, footprint, guessSize } from "./hexmath.js";

const LOS_HEX_KEY = "ringbearer-los/hexes";       // scene metadata: [[x, y], ...]
const LOS_SETTINGS_KEY = "ringbearer-los/settings"; // scene metadata: { walls, pinch }
const LOS_BLOCK_KEY = "ringbearer-los/blocks";    // item metadata: true

/** Read the grid from Owlbear (orientation, size and offset), like the other Lancer extensions. */
export async function detectGrid(OBR) {
  const type = await OBR.scene.grid.getType();
  const dpi = await OBR.scene.grid.getDpi();
  const snapC = (p) => OBR.scene.grid.snapPosition(p, 1, false, true);
  const origin = await snapC({ x: dpi * 0.37, y: dpi * 0.23 });
  if (type === "SQUARE") return { kind: "SQUARE", dpi, los: makeGrid({ kind: "SQUARE", origin, size: dpi }), hex: null };
  if (type !== "HEX_VERTICAL" && type !== "HEX_HORIZONTAL") return null;
  const h = await snapC({ x: origin.x + dpi, y: origin.y });
  const v = await snapC({ x: origin.x, y: origin.y + dpi });
  const tol = dpi * 0.02;
  let kind = type === "HEX_VERTICAL" ? "HEX_POINTY" : "HEX_FLAT", size = dpi;
  if (Math.abs(h.y - origin.y) < tol && Math.abs(h.x - origin.x) > dpi / 2) { kind = "HEX_POINTY"; size = Math.abs(h.x - origin.x); }
  else if (Math.abs(v.x - origin.x) < tol && Math.abs(v.y - origin.y) > dpi / 2) { kind = "HEX_FLAT"; size = Math.abs(v.y - origin.y); }
  return { kind, dpi, los: makeGrid({ kind, origin, size }), hex: makeHexGrid({ kind, origin, size }) };
}

/** Blockers from Lancer Line of Sight: marked hexes, tagged drawings/props and fog walls. */
export async function loadWorld(OBR, g) {
  if (!g) return null;
  const meta = await OBR.scene.getMetadata();
  const settings = { walls: true, pinch: true, ...(meta[LOS_SETTINGS_KEY] ?? {}) };
  const stored = Array.isArray(meta[LOS_HEX_KEY]) ? meta[LOS_HEX_KEY] : [];
  const keys = new Set(stored.map(([x, y]) => g.los.cellAt({ x, y }).key));
  const shapes = [];
  const items = await OBR.scene.items.getItems((it) => it.metadata?.[LOS_BLOCK_KEY] === true || (settings.walls && it.type === "WALL" && it.blocking !== false));
  for (const it of items) {
    if (it.type === "IMAGE" || it.type === "TEXT" || it.type === "LABEL") {
      try { shapes.push(boundsToShape(it.id, await OBR.scene.items.getItemBounds([it.id]))); } catch { /* gone */ }
    } else {
      const s = itemToShape(it);
      if (s) shapes.push(s);
    }
  }
  return { world: makeWorld(g.los, keys, shapes, settings), blockers: keys.size + shapes.length };
}

/** A token's on-map width in hexes (scene dpi = one hex across). */
export function widthInHexes(item, sceneDpi) {
  if (!item?.image?.width || !item?.grid?.dpi || !sceneDpi) return 1;
  return (item.image.width * (sceneDpi / item.grid.dpi) * Math.abs(item.scale?.x ?? 1)) / sceneDpi;
}

/** Lancer Size: from the stats if known, else Lancer Auras' setting, else the token's width. */
export function tokenSize(item, statsSize, auraSize, sceneDpi) {
  if (statsSize > 0) return statsSize;
  if (auraSize > 0) return auraSize;
  return guessSize(widthInHexes(item, sceneDpi));
}

/** Cells (LOS grid cells) the token occupies. */
export function space(g, item, size) {
  if (!g.hex) return [g.los.cellAt(item.position)];
  return footprint(g.hex, item.position, size).map((c) => g.los.cellByKey(c.key));
}

/**
 * Range (hexes between the nearest spaces; adjacent = 1) and line of sight between two spaces.
 * Lancer: there's line of sight if any point of one space can see any point of the other.
 * Returns { range, los, line: { a, b } } where line is the shortest clear line (or centre to centre).
 */
export function engagement(g, world, spaceA, spaceB) {
  let range = Infinity;
  let nearA = spaceA[0], nearB = spaceB[0];
  for (const a of spaceA) for (const b of spaceB) {
    const d = g.los.distance(a, b);
    if (d < range || (d === range && dist(a.center, b.center) < dist(nearA.center, nearB.center))) { range = d; nearA = a; nearB = b; }
  }
  const exclude = new Set([...spaceA, ...spaceB].map((c) => c.key));
  const center = { a: nearA.center, b: nearB.center };
  if (!world || !world.world) return { range, los: true, line: center, unknown: !world };
  const w = world.world;
  if (w.firstBlock(center.a, center.b, exclude) === null) return { range, los: true, line: center };
  // Try every corner / edge midpoint / centre of both spaces, shortest lines first.
  const ptsA = spaceA.flatMap(samplePoints), ptsB = spaceB.flatMap(samplePoints);
  const pairs = [];
  for (const p of ptsA) for (const q of ptsB) pairs.push([dist(p, q), p, q]);
  pairs.sort((x, y) => x[0] - y[0]);
  for (const [, p, q] of pairs) {
    if (w.firstBlock(p, q, exclude) === null) return { range, los: true, line: { a: p, b: q } };
  }
  return { range, los: false, line: center };
}
