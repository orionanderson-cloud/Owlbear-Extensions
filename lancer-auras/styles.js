// Aura looks. Each style turns the aura's outline (and its hexes) into a few drawing parts.
// Pure functions: no Owlbear calls. Points are in scene coordinates.
//
// A part is { part, kind: "curve", points, closed, tension, style }
//        or { part, kind: "path", commands, style }   (commands use Owlbear's Command numbers)

const MOVE = 0, CONIC = 3, CLOSE = 5;
const W = Math.SQRT1_2;

export const STYLES = [
  ["fill", "Filled"],
  ["outline", "Outline"],
  ["dashed", "Dashed outline"],
  ["bubble", "Bubble (force field)"],
  ["smoke", "Smoke / dust cloud"],
];

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

function style({ fill = "#000000", fillOpacity = 0, stroke = fill, strokeOpacity = 0, strokeWidth = 0, dash = [] }) {
  return { fillColor: fill, fillOpacity, strokeColor: stroke, strokeOpacity, strokeWidth, strokeDash: dash };
}

/** Mix a #rrggbb colour toward white (t > 0) or black (t < 0). */
export function shade(hex, t) {
  const n = parseInt(String(hex).replace("#", ""), 16);
  if (Number.isNaN(n)) return hex;
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) =>
    Math.round(t >= 0 ? c + (255 - c) * t : c * (1 + t)));
  return `#${ch.map((c) => c.toString(16).padStart(2, "0")).join("")}`;
}

function centroid(pts) {
  return pts.reduce((s, p) => ({ x: s.x + p.x / pts.length, y: s.y + p.y / pts.length }), { x: 0, y: 0 });
}
function bounds(pts) {
  const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
  return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
}
const shrink = (pts, c, f) => pts.map((p) => ({ x: c.x + (p.x - c.x) * f, y: c.y + (p.y - c.y) * f }));

/** Path commands for a circle (four conic quarter-arcs). */
function circle(cx, cy, r) {
  return [
    [MOVE, cx + r, cy],
    [CONIC, cx + r, cy + r, cx, cy + r, W],
    [CONIC, cx - r, cy + r, cx - r, cy, W],
    [CONIC, cx - r, cy - r, cx, cy - r, W],
    [CONIC, cx + r, cy - r, cx + r, cy, W],
    [CLOSE],
  ];
}

/** Small seeded random generator, so particles stay put between redraws. */
export function rng(seedText) {
  let h = 1779033703;
  for (const ch of String(seedText)) h = Math.imul(h ^ ch.charCodeAt(0), 3432918353), h = (h << 13) | (h >>> 19);
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Drawing parts for one aura.
 * aura: { id, color, opacity, style }. loop: outline points. cells: the aura's hexes (with .center).
 * origin: the token position (so particle layouts don't depend on where the token is).
 * hex: centre-to-centre hex width in scene units.
 */
export function auraParts(aura, loop, cells, origin, hex) {
  const color = aura.color || "#2f7cff";
  const op = clamp(Number(aura.opacity) || 0.25, 0.05, 1);
  const s = hex / 96; // line widths are tuned for a 96 px grid
  const kind = aura.style ?? "fill";

  if (kind === "outline" || kind === "dashed" || kind === "fill") {
    const fill = kind === "fill";
    return [{
      part: "main", kind: "curve", points: loop, closed: true, tension: 0,
      style: style({
        fill: color, fillOpacity: fill ? op : 0, stroke: color,
        strokeOpacity: fill ? 0.9 : Math.max(0.6, op), strokeWidth: (fill ? 3 : 5) * s,
        dash: kind === "dashed" ? [18 * s, 12 * s] : [],
      }),
    }];
  }

  if (kind === "bubble") return bubble(color, op, loop, s);
  if (kind === "smoke") return smoke(aura, color, op, loop, cells, origin, hex, s);
  return [];
}

// A force-field sphere: faint body, a bright rim that glows inward, a pale inner edge
// and a specular highlight up and to the left.
function bubble(color, op, loop, s) {
  const c = centroid(loop);
  const b = bounds(loop);
  const rx = (b.x1 - b.x0) / 2, ry = (b.y1 - b.y0) / 2;
  const curve = (part, points, st, extra = {}) => ({ part, kind: "curve", points, closed: true, tension: 0, style: style(st), ...extra });
  const parts = [
    curve("body", loop, { fill: color, fillOpacity: op * 0.45 }),
    curve("core", shrink(loop, c, 0.55), { fill: shade(color, 0.35), fillOpacity: op * 0.18 }, { tension: 0.5 }),
  ];
  // inward glow from the rim: wide, faint strokes stepping toward the middle
  [[0.965, 10, 0.3], [0.93, 14, 0.2], [0.89, 18, 0.13], [0.84, 22, 0.08], [0.78, 26, 0.05]].forEach(([f, w, o], i) => {
    parts.push(curve(`glow${i}`, shrink(loop, c, f), { stroke: color, strokeOpacity: o, strokeWidth: w * s }, { tension: 0.3 }));
  });
  parts.push(curve("inner", shrink(loop, c, 0.975), { stroke: shade(color, 0.7), strokeOpacity: 0.45, strokeWidth: 2 * s }));
  parts.push(curve("rim", loop, { stroke: shade(color, 0.15), strokeOpacity: 0.95, strokeWidth: 4 * s }));
  // specular highlight: a curved streak and a small glint
  const arc = [];
  for (let d = 198; d <= 252; d += 6) {
    const a = (d * Math.PI) / 180;
    arc.push({ x: c.x + rx * 0.72 * Math.cos(a), y: c.y + ry * 0.72 * Math.sin(a) });
  }
  parts.push({ part: "shine", kind: "curve", points: arc, closed: false, tension: 0.5,
    style: style({ stroke: "#ffffff", strokeOpacity: 0.55, strokeWidth: Math.max(6, Math.min(rx, ry) * 0.07) }) });
  const g = (266 * Math.PI) / 180;
  parts.push({ part: "glint", kind: "path",
    commands: circle(c.x + rx * 0.72 * Math.cos(g), c.y + ry * 0.72 * Math.sin(g), Math.max(4, Math.min(rx, ry) * 0.045)),
    style: style({ fill: "#ffffff", fillOpacity: 0.7 }) });
  return parts;
}

// A drifting cloud: a thin haze over the whole area (denser toward the middle), overlapping
// soft puffs in light and dark tones, and a scatter of dust specks. A faint dashed line keeps
// the real edge readable.
function smoke(aura, color, op, loop, cells, origin, hex, s) {
  const rand = rng(`${aura.id}`);
  const c = centroid(loop);
  const R = hex / Math.sqrt(3);
  // stable order relative to the token, so the cloud doesn't reshuffle when the token moves
  const rel = cells
    .map((k) => ({ x: k.center.x - origin.x, y: k.center.y - origin.y }))
    .sort((a, b) => Math.round(a.y) - Math.round(b.y) || Math.round(a.x) - Math.round(b.x));
  const at = (p) => ({ x: p.x + origin.x, y: p.y + origin.y });
  const curve = (part, points, st, tension = 0) => ({ part, kind: "curve", points, closed: true, tension, style: style(st) });

  const parts = [
    curve("haze", loop, { fill: color, fillOpacity: op * 0.45 }),
    curve("thick1", shrink(loop, c, 0.8), { fill: color, fillOpacity: op * 0.25 }, 0.5),
    curve("thick2", shrink(loop, c, 0.55), { fill: color, fillOpacity: op * 0.25 }, 0.5),
  ];
  // soft puffs: each puff is three stacked circles (wide and faint to small and dense) so it
  // fades out at the edge instead of looking like a disc
  const puffs = [];
  const count = Math.max(4, Math.round(rel.length * 1.3));
  for (let i = 0; i < count; i++) {
    const p = rel[Math.floor(rand() * rel.length)];
    const ang = rand() * Math.PI * 2, d = rand() * R * 0.5;
    puffs.push({ x: p.x + Math.cos(ang) * d, y: p.y + Math.sin(ang) * d, r: R * (0.55 + rand() * 0.4), dark: rand() < 0.35 });
  }
  [[false, shade(color, 0.4)], [true, shade(color, -0.3)]].forEach(([dark, tone]) => {
    [1, 0.72, 0.45].forEach((f, layer) => {
      const cmds = [];
      for (const q of puffs) if (q.dark === dark) { const a = at(q); cmds.push(...circle(a.x, a.y, q.r * f)); }
      if (cmds.length) parts.push({ part: `puff${dark ? "d" : "l"}${layer}`, kind: "path", commands: cmds,
        style: style({ fill: tone, fillOpacity: clamp(op * (dark ? 0.22 : 0.28), 0.03, 0.2) }) });
    });
  });
  [[shade(color, 0.6), 0.45], [shade(color, -0.45), 0.4]].forEach(([tone, o], t) => {
    const cmds = [];
    for (const p of rel) {
      const q = at(p);
      const n = 3 + Math.floor(rand() * 4);
      for (let i = 0; i < n; i++) {
        const ang = rand() * Math.PI * 2, d = Math.sqrt(rand()) * R * 0.85;
        cmds.push(...circle(q.x + Math.cos(ang) * d, q.y + Math.sin(ang) * d, (1 + rand() * 2) * s));
      }
    }
    parts.push({ part: `dust${t}`, kind: "path", commands: cmds, style: style({ fill: tone, fillOpacity: o }) });
  });
  parts.push(curve("edge", loop, { stroke: shade(color, 0.3), strokeOpacity: 0.45, strokeWidth: 2.5 * s, dash: [6 * s, 10 * s] }));
  return parts;
}
