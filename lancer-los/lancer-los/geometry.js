// Pure geometry for Lancer Line of Sight: the grid model, corner snapping and
// blocking tests. No Owlbear calls here, so it can be tested on its own.

const SQRT3 = Math.sqrt(3);
const EPS = 1e-9;

// ---------- grid model ----------
// kind: "HEX_POINTY" (points top/bottom), "HEX_FLAT" (points left/right) or "SQUARE".
// origin: the centre of any cell. size: centre-to-centre distance of side-by-side cells
// (flat-to-flat width for hexes, side length for squares).
export function makeGrid({ kind, origin, size }) {
  if (kind === "SQUARE") return squareGrid(origin, size);
  const flat = kind === "HEX_FLAT";
  // A flat-top grid is a pointy-top grid with x and y swapped.
  const sw = flat ? (p) => ({ x: p.y, y: p.x }) : (p) => p;
  const o = sw(origin);
  const w = size;
  const R = w / SQRT3; // centre-to-corner
  const rowH = 1.5 * R;
  const angles = [30, 90, 150, 210, 270, 330].map((d) => (d * Math.PI) / 180);

  function axialRound(qf, rf) {
    const sf = -qf - rf;
    let q = Math.round(qf), r = Math.round(rf), s = Math.round(sf);
    const dq = Math.abs(q - qf), dr = Math.abs(r - rf), ds = Math.abs(s - sf);
    if (dq > dr && dq > ds) q = -r - s;
    else if (dr > ds) r = -q - s;
    return { q: q + 0, r: r + 0 }; // +0 turns -0 into 0
  }
  function centerOf(q, r) {
    return sw({ x: o.x + w * (q + r / 2), y: o.y + rowH * r });
  }
  function cell(q, r) {
    const c = sw({ x: o.x + w * (q + r / 2), y: o.y + rowH * r });
    const pc = sw(c);
    const corners = angles.map((a) => sw({ x: pc.x + R * Math.cos(a), y: pc.y + R * Math.sin(a) }));
    return { key: `${q},${r}`, q, r, center: c, corners };
  }
  return {
    kind: flat ? "HEX_FLAT" : "HEX_POINTY",
    size: w,
    radius: R,
    cellAt(p) {
      const s = sw(p);
      const rf = (s.y - o.y) / rowH;
      const qf = (s.x - o.x) / w - rf / 2;
      const { q, r } = axialRound(qf, rf);
      return cell(q, r);
    },
    cellByKey(key) {
      const [q, r] = key.split(",").map(Number);
      return cell(q, r);
    },
    centerOf,
    distance(a, b) {
      const dq = a.q - b.q, dr = a.r - b.r;
      return (Math.abs(dq) + Math.abs(dr) + Math.abs(dq + dr)) / 2;
    },
  };
}

function squareGrid(o, w) {
  function cell(i, j) {
    const c = { x: o.x + i * w, y: o.y + j * w };
    const h = w / 2;
    const corners = [
      { x: c.x - h, y: c.y - h }, { x: c.x + h, y: c.y - h },
      { x: c.x + h, y: c.y + h }, { x: c.x - h, y: c.y + h },
    ];
    return { key: `${i},${j}`, q: i, r: j, center: c, corners };
  }
  return {
    kind: "SQUARE",
    size: w,
    radius: w / Math.SQRT2,
    cellAt(p) {
      return cell(Math.round((p.x - o.x) / w) + 0, Math.round((p.y - o.y) / w) + 0);
    },
    cellByKey(key) {
      const [i, j] = key.split(",").map(Number);
      return cell(i, j);
    },
    centerOf: (i, j) => ({ x: o.x + i * w, y: o.y + j * w }),
    distance: (a, b) => Math.max(Math.abs(a.q - b.q), Math.abs(a.r - b.r)),
  };
}

// ---------- snapping ----------
export function dist(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/** Nearest cell corner to p (always a corner of the cell that contains p). */
export function nearestCorner(grid, p) {
  const c = grid.cellAt(p);
  let best = c.corners[0];
  for (const k of c.corners) if (dist(k, p) < dist(best, p)) best = k;
  return { point: best, cell: c };
}

/** mode: "corner" | "center" | "free" */
export function snap(grid, p, mode = "corner") {
  const cell = grid.cellAt(p);
  if (mode === "center") return { point: cell.center, cell };
  if (mode === "free") return { point: { x: p.x, y: p.y }, cell };
  return nearestCorner(grid, p);
}

/** Corners, edge midpoints and centre of a cell: the points tried when looking for any clear line. */
export function samplePoints(cell) {
  const pts = [cell.center, ...cell.corners];
  const n = cell.corners.length;
  for (let i = 0; i < n; i++) {
    const a = cell.corners[i], b = cell.corners[(i + 1) % n];
    pts.push({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  }
  return pts;
}

// ---------- segment tests ----------
const lerp = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });

/** Polygon shrunk toward its centroid so that touching an edge or corner doesn't count. */
export function shrink(poly, amount) {
  const c = poly.reduce((s, p) => ({ x: s.x + p.x / poly.length, y: s.y + p.y / poly.length }), { x: 0, y: 0 });
  return poly.map((p) => lerp(c, p, 1 - amount));
}

function signedArea(poly) {
  let s = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    s += a.x * b.y - b.x * a.y;
  }
  return s / 2;
}

/** Cyrus–Beck clip of segment a→b against a convex polygon. Returns [t0, t1] or null. */
export function clipConvex(a, b, poly) {
  const orient = signedArea(poly) > 0 ? 1 : -1;
  let t0 = 0, t1 = 1;
  const d = { x: b.x - a.x, y: b.y - a.y };
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length];
    // inward normal
    const nx = -(q.y - p.y) * orient, ny = (q.x - p.x) * orient;
    const num = nx * (a.x - p.x) + ny * (a.y - p.y); // >= 0 inside
    const den = nx * d.x + ny * d.y;
    if (Math.abs(den) < EPS) {
      if (num < 0) return null;
      continue;
    }
    const t = -num / den;
    if (den > 0) t0 = Math.max(t0, t);
    else t1 = Math.min(t1, t);
    if (t0 > t1) return null;
  }
  return [t0, t1];
}

function segIntersectT(a, b, p, q) {
  // returns t along a→b where it properly crosses p→q, or null
  const r = { x: b.x - a.x, y: b.y - a.y }, s = { x: q.x - p.x, y: q.y - p.y };
  const den = r.x * s.y - r.y * s.x;
  if (Math.abs(den) < EPS) return null;
  const t = ((p.x - a.x) * s.y - (p.y - a.y) * s.x) / den;
  const u = ((p.x - a.x) * r.y - (p.y - a.y) * r.x) / den;
  if (t < -EPS || t > 1 + EPS || u < -EPS || u > 1 + EPS) return null;
  return Math.min(1, Math.max(0, t));
}

export function pointInPolygon(p, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** First t where segment a→b is inside any (possibly concave) polygon, or null. */
export function firstHitPolygon(a, b, poly, minLen = 0.5) {
  const ts = [0, 1];
  for (let i = 0; i < poly.length; i++) {
    const t = segIntersectT(a, b, poly[i], poly[(i + 1) % poly.length]);
    if (t !== null) ts.push(t);
  }
  ts.sort((x, y) => x - y);
  const len = dist(a, b);
  for (let i = 0; i + 1 < ts.length; i++) {
    if ((ts[i + 1] - ts[i]) * len < minLen) continue;
    if (pointInPolygon(lerp(a, b, (ts[i] + ts[i + 1]) / 2), poly)) return ts[i];
  }
  return null;
}

/** First t where a→b crosses an open polyline (a wall), ignoring touches at a or b. */
export function firstHitPolyline(a, b, pts) {
  let best = null;
  for (let i = 0; i + 1 < pts.length; i++) {
    const t = segIntersectT(a, b, pts[i], pts[i + 1]);
    if (t === null || t < 1e-6 || t > 1 - 1e-6) continue;
    if (best === null || t < best) best = t;
  }
  return best;
}

function pointSegDistance(p, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const L2 = dx * dx + dy * dy;
  const t = L2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L2)) : 0;
  return { d: dist(p, lerp(a, b, t)), t };
}

// ---------- the world of blockers ----------
// hexes: Set of cell keys that block. shapes: [{ kind: "polygon"|"polyline", points: [...] }].
// options.pinch: a line squeezing through the point where two blocking cells touch is blocked.
export function makeWorld(grid, hexKeys, shapes = [], options = {}) {
  const pinch = options.pinch !== false;
  const cells = [...hexKeys].map((k) => {
    const c = grid.cellByKey(k);
    const poly = shrink(c.corners, 0.02);
    return { key: k, cell: c, poly, box: bbox(c.corners) };
  });
  // corners shared by 2+ blocking cells
  const pinchPoints = [];
  if (pinch) {
    const count = new Map();
    for (const { cell, key } of cells) {
      for (const k of cell.corners) {
        const id = `${Math.round(k.x * 10)},${Math.round(k.y * 10)}`;
        const e = count.get(id) ?? { p: k, keys: [] };
        e.keys.push(key);
        count.set(id, e);
      }
    }
    for (const e of count.values()) if (e.keys.length >= 2) pinchPoints.push(e);
  }
  const shapeData = shapes.map((s) => ({ ...s, box: bbox(s.points) }));
  const tol = grid.size * 0.01;

  /** First blocking t along a→b (0..1), or null when clear. exclude: cell keys to ignore (the two end cells). */
  function firstBlock(a, b, exclude = new Set()) {
    const sb = bbox([a, b]);
    let best = null;
    const take = (t) => { if (t !== null && (best === null || t < best)) best = t; };
    for (const c of cells) {
      if (exclude.has(c.key) || !overlaps(sb, c.box)) continue;
      const hit = clipConvex(a, b, c.poly);
      if (hit && (hit[1] - hit[0]) * dist(a, b) > 0.5) take(hit[0]);
    }
    for (const e of pinchPoints) {
      if (e.keys.filter((k) => !exclude.has(k)).length < 2) continue;
      if (dist(e.p, a) < tol || dist(e.p, b) < tol) continue;
      const { d, t } = pointSegDistance(e.p, a, b);
      if (d < tol) take(t);
    }
    for (const s of shapeData) {
      if (!overlaps(sb, s.box)) continue;
      take(s.kind === "polyline" ? firstHitPolyline(a, b, s.points) : firstHitPolygon(a, b, s.points));
    }
    return best;
  }
  return { firstBlock, cells, shapes: shapeData };
}

function bbox(pts) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of pts) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
  return { x0, y0, x1, y1 };
}
function overlaps(a, b) {
  return a.x0 <= b.x1 && b.x0 <= a.x1 && a.y0 <= b.y1 && b.y0 <= a.y1;
}

/**
 * Full check between two snapped endpoints.
 * Returns { blockT, clear, alt, distance } where alt is a clear line between any point
 * of the two cells when the drawn line is blocked (or null if there's none).
 */
export function checkLine(world, grid, a, aCell, b, bCell) {
  const exclude = new Set([aCell.key, bCell.key]);
  const blockT = world.firstBlock(a, b, exclude);
  let alt = null;
  let anyClear = blockT === null;
  if (blockT !== null && aCell.key !== bCell.key) {
    // prefer the clear line whose ends are nearest the drawn ends
    let bestScore = Infinity;
    for (const p of samplePoints(aCell)) {
      for (const q of samplePoints(bCell)) {
        const score = dist(p, a) + dist(q, b);
        if (score >= bestScore) continue;
        if (world.firstBlock(p, q, exclude) === null) { alt = { a: p, b: q }; bestScore = score; }
      }
    }
    anyClear = alt !== null;
  }
  return { blockT, clear: blockT === null, anyClear, alt, distance: grid.distance(aCell, bCell) };
}

// ---------- item shapes → world polygons ----------
function transform(item, p) {
  const rad = ((item.rotation ?? 0) * Math.PI) / 180;
  const sx = item.scale?.x ?? 1, sy = item.scale?.y ?? 1;
  const x = p.x * sx, y = p.y * sy;
  return {
    x: item.position.x + x * Math.cos(rad) - y * Math.sin(rad),
    y: item.position.y + x * Math.sin(rad) + y * Math.cos(rad),
  };
}

/** Turn an Owlbear item into a blocker shape, or null if unsupported. */
export function itemToShape(item) {
  let local = null, kind = "polygon";
  if (item.type === "SHAPE") {
    const w = item.width, h = item.height;
    if (item.shapeType === "RECTANGLE") local = [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }];
    else if (item.shapeType === "CIRCLE") {
      local = [];
      for (let i = 0; i < 32; i++) {
        const a = (i / 32) * 2 * Math.PI;
        local.push({ x: (w / 2) * Math.cos(a), y: (h / 2) * Math.sin(a) });
      }
    } else if (item.shapeType === "TRIANGLE") local = [{ x: 0, y: 0 }, { x: w / 2, y: h }, { x: -w / 2, y: h }];
    else if (item.shapeType === "HEXAGON") {
      local = [];
      for (let i = 0; i < 6; i++) {
        const a = ((i * 60 - 90) * Math.PI) / 180;
        local.push({ x: (w / 2) * Math.cos(a), y: (h / 2) * Math.sin(a) });
      }
    }
  } else if (item.type === "CURVE") {
    local = item.points;
    if (!item.style?.closed) kind = "polyline";
  } else if (item.type === "LINE") {
    local = [item.startPosition, item.endPosition];
    kind = "polyline";
  } else if (item.type === "WALL") {
    local = item.points;
    kind = "polyline";
  }
  if (!local || local.length < 2) return null;
  return { id: item.id, kind, points: local.map((p) => transform(item, p)) };
}

export function boundsToShape(id, b) {
  return {
    id, kind: "polygon",
    points: [{ x: b.min.x, y: b.min.y }, { x: b.max.x, y: b.min.y }, { x: b.max.x, y: b.max.y }, { x: b.min.x, y: b.max.y }],
  };
}
