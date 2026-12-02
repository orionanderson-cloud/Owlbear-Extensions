// Pure hex maths for Lancer Auras: the grid model, Lancer token footprints by Size,
// "every hex within N" areas and their outlines. No Owlbear calls, so it can be tested alone.

const SQRT3 = Math.sqrt(3);

// kind: "HEX_POINTY" (points top/bottom) or "HEX_FLAT" (points left/right).
// origin: centre of any hex. size: centre-to-centre distance of side-by-side hexes.
export function makeHexGrid({ kind, origin, size }) {
  const flat = kind === "HEX_FLAT";
  const sw = flat ? (p) => ({ x: p.y, y: p.x }) : (p) => p; // flat-top = pointy-top with x/y swapped
  const o = sw(origin);
  const w = size;
  const R = w / SQRT3;
  const rowH = 1.5 * R;
  const angles = [30, 90, 150, 210, 270, 330].map((d) => (d * Math.PI) / 180);

  function axialRound(qf, rf) {
    const sf = -qf - rf;
    let q = Math.round(qf), r = Math.round(rf), s = Math.round(sf);
    const dq = Math.abs(q - qf), dr = Math.abs(r - rf), ds = Math.abs(s - sf);
    if (dq > dr && dq > ds) q = -r - s;
    else if (dr > ds) r = -q - s;
    return { q: q + 0, r: r + 0 };
  }
  function cell(q, r) {
    const pc = { x: o.x + w * (q + r / 2), y: o.y + rowH * r };
    return {
      key: `${q},${r}`, q, r,
      center: sw(pc),
      corners: angles.map((a) => sw({ x: pc.x + R * Math.cos(a), y: pc.y + R * Math.sin(a) })),
    };
  }
  function cellAt(p) {
    const s = sw(p);
    const rf = (s.y - o.y) / rowH;
    const qf = (s.x - o.x) / w - rf / 2;
    const { q, r } = axialRound(qf, rf);
    return cell(q, r);
  }
  return { kind: flat ? "HEX_FLAT" : "HEX_POINTY", size: w, radius: R, cell, cellAt };
}

export const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const hexDistance = (dq, dr) => (Math.abs(dq) + Math.abs(dr) + Math.abs(dq + dr)) / 2;

/** Nearest hex corner to p. */
export function nearestCorner(grid, p) {
  const c = grid.cellAt(p);
  let best = c.corners[0];
  for (const k of c.corners) if (dist(k, p) < dist(best, p)) best = k;
  return best;
}

/** The three hexes that meet at a corner. */
function hexesAtCorner(grid, corner) {
  const out = new Map();
  for (let i = 0; i < 6; i++) {
    const a = (i * 60 + 15) * (Math.PI / 180);
    const c = grid.cellAt({ x: corner.x + grid.radius * 0.3 * Math.cos(a), y: corner.y + grid.radius * 0.3 * Math.sin(a) });
    out.set(c.key, c);
  }
  return [...out.values()];
}

function grow(grid, cells, n) {
  const out = new Map();
  for (const c of cells) {
    for (let dq = -n; dq <= n; dq++) {
      for (let dr = -n; dr <= n; dr++) {
        if (hexDistance(dq, dr) > n) continue;
        const k = `${c.q + dq},${c.r + dr}`;
        if (!out.has(k)) out.set(k, grid.cell(c.q + dq, c.r + dr));
      }
    }
  }
  return [...out.values()];
}

/**
 * Hexes a Lancer token of this Size occupies, from where its centre sits.
 * Size ½ and 1: the hex under the centre. Size 2: the 3-hex triangle around the nearest corner.
 * Size 3: that hex and its 6 neighbours (7). Size 4: the size 2 triangle plus all its neighbours (12).
 * Bigger sizes keep alternating: odd sizes grow from a hex, even sizes from a corner.
 */
export function footprint(grid, center, size) {
  const s = Math.max(1, Math.round(size));
  if (s % 2 === 1) return grow(grid, [grid.cellAt(center)], (s - 1) / 2);
  return grow(grid, hexesAtCorner(grid, nearestCorner(grid, center)), (s - 2) / 2);
}

/** Every hex within n hexes of any hex in the footprint (Lancer burst / "within range N"). */
export function auraCells(grid, foot, n) {
  return grow(grid, foot, Math.max(0, Math.round(n)));
}

/** Outline loops (arrays of points) around a set of hexes. */
export function outline(grid, cells) {
  const keys = new Set(cells.map((c) => c.key));
  const pk = (p) => `${Math.round(p.x * 10)},${Math.round(p.y * 10)}`;
  const edges = new Map(); // start point key -> [edge]
  for (const c of cells) {
    for (let i = 0; i < 6; i++) {
      const a = c.corners[i], b = c.corners[(i + 1) % 6];
      const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const out = { x: m.x + (m.x - c.center.x) * 0.3, y: m.y + (m.y - c.center.y) * 0.3 };
      if (keys.has(grid.cellAt(out).key)) continue;
      const e = { a, b, used: false };
      const list = edges.get(pk(a)) ?? [];
      list.push(e);
      edges.set(pk(a), list);
    }
  }
  const loops = [];
  for (const list of edges.values()) {
    for (const start of list) {
      if (start.used) continue;
      const loop = [];
      let e = start;
      while (e && !e.used) {
        e.used = true;
        loop.push(e.a);
        e = (edges.get(pk(e.b)) ?? []).find((x) => !x.used);
      }
      loops.push(simplify(loop));
    }
  }
  return loops;
}

function simplify(loop) {
  // hex outlines have no straight runs of collinear corners, but drop any duplicate points
  return loop.filter((p, i) => dist(p, loop[(i + 1) % loop.length]) > 1e-6);
}

/** Lancer Size guess from a token's on-map width, in hexes. */
export function guessSize(widthInHexes) {
  if (!(widthInHexes > 0)) return 1;
  if (widthInHexes < 0.8) return 0.5;
  return Math.max(1, Math.min(6, Math.round(widthInHexes)));
}

/** Widest straight run of hexes across a set, along the three hex axes (for tests and labels). */
export function across(cells) {
  const span = (f) => {
    const groups = new Map();
    for (const c of cells) {
      const k = f(c)[0];
      groups.set(k, (groups.get(k) ?? 0) + 1);
    }
    return Math.max(...groups.values());
  };
  return Math.max(span((c) => [c.r]), span((c) => [c.q]), span((c) => [-c.q - c.r]));
}
