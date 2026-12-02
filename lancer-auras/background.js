import OBR, { buildCurve, buildPath } from "./vendor/obr-sdk.js";
import { auraParts } from "./styles.js";
import { makeHexGrid, footprint, auraCells, outline, guessSize } from "./hexmath.js";
import { ID, CONFIG_KEY, AURA_KEY, readConfig, widthInHexes } from "./shared.js";

const icon = new URL("icon.svg", import.meta.url).href;

let grid = null;
let sceneDpi = 0;
let myId = "";
let myRole = "PLAYER";
let others = new Set(); // ids of other players in the room

// ---------- grid ----------
async function detectGrid() {
  const type = await OBR.scene.grid.getType();
  sceneDpi = await OBR.scene.grid.getDpi();
  if (type !== "HEX_VERTICAL" && type !== "HEX_HORIZONTAL") { grid = null; return; }
  const snapC = (p) => OBR.scene.grid.snapPosition(p, 1, false, true);
  const origin = await snapC({ x: sceneDpi * 0.37, y: sceneDpi * 0.23 });
  const h = await snapC({ x: origin.x + sceneDpi, y: origin.y });
  const v = await snapC({ x: origin.x, y: origin.y + sceneDpi });
  const tol = sceneDpi * 0.02;
  if (Math.abs(h.y - origin.y) < tol && Math.abs(h.x - origin.x) > sceneDpi / 2) {
    grid = makeHexGrid({ kind: "HEX_POINTY", origin, size: Math.abs(h.x - origin.x) });
  } else if (Math.abs(v.x - origin.x) < tol && Math.abs(v.y - origin.y) > sceneDpi / 2) {
    grid = makeHexGrid({ kind: "HEX_FLAT", origin, size: Math.abs(v.y - origin.y) });
  } else {
    grid = makeHexGrid({ kind: type === "HEX_VERTICAL" ? "HEX_POINTY" : "HEX_FLAT", origin, size: sceneDpi });
  }
}

// ---------- who draws what ----------
// Every client runs this script, so exactly one writes each token's auras: the player who
// created the token if they're in the room, otherwise the GM.
function responsible(token) {
  if (token.createdUserId === myId) return true;
  return myRole === "GM" && !others.has(token.createdUserId);
}

export function tokenSize(token, cfg) {
  return typeof cfg.size === "number" ? cfg.size : guessSize(widthInHexes(token, sceneDpi));
}

const round = (v) => Math.round(v * 10) / 10;

/** The aura items this token should have. */
function desiredFor(token) {
  const cfg = readConfig(token);
  if (!cfg.auras.length && !cfg.showSpace) return [];
  const size = tokenSize(token, cfg);
  const foot = footprint(grid, token.position, size);
  const out = [];
  const rel = (loop) => loop.map((p) => ({ x: round(p.x - token.position.x), y: round(p.y - token.position.y) }));
  // Faint outline of the hexes the token occupies, so it's clear which way a Size 2 triangle points.
  if (cfg.showSpace !== false && size >= 2) {
    outline(grid, foot).forEach((loop, i) => out.push(
      buildCurve()
        .id(`${token.id}-space-${i}`)
        .name("Occupied hexes")
        .position(token.position).points(rel(loop)).closed(true).tension(0)
        .strokeColor("#ffffff").strokeWidth(3).strokeOpacity(0.7).strokeDash([10, 8])
        .fillColor("#ffffff").fillOpacity(0.08)
        .attachedTo(token.id)
        .disableAttachmentBehavior(["ROTATION", "SCALE", "COPY", "LOCKED"])
        .layer("DRAWING").zIndex(-500)
        .locked(true).disableHit(true)
        .metadata({ [AURA_KEY]: { token: token.id, aura: "space" } })
        .build(),
    ));
  }
  for (const a of cfg.auras) {
    const cells = auraCells(grid, foot, Number(a.range) || 0);
    const loops = outline(grid, cells);
    loops.forEach((loop, i) => {
      auraParts(a, loop, cells, token.position, grid.size).forEach((part, j) => {
        const b = part.kind === "path"
          ? buildPath().commands(part.commands.map((c) => c.map((v, k) => (k === 0 || (c[0] === 3 && k === 5) ? v : round(v - (k % 2 ? token.position.x : token.position.y))))))
          : buildCurve().points(rel(part.points)).closed(part.closed).tension(part.tension);
        const st = part.style;
        out.push(
          b.id(`${token.id}-${a.id}-${i}-${part.part}`)
            .name(a.name || `Range ${a.range} aura`)
            .position(token.position)
            .fillColor(st.fillColor).fillOpacity(st.fillOpacity)
            .strokeColor(st.strokeColor).strokeOpacity(st.strokeOpacity).strokeWidth(st.strokeWidth).strokeDash(st.strokeDash)
            .attachedTo(token.id)
            .disableAttachmentBehavior(["ROTATION", "SCALE", "COPY", "LOCKED"])
            // wider auras sit underneath narrower ones; each aura's parts stack in order
            .layer("DRAWING").zIndex(-1000 - (Number(a.range) || 0) * 40 + j)
            .visible(!a.gmOnly)
            .locked(true).disableHit(true)
            .metadata({ [AURA_KEY]: { token: token.id, aura: a.id } })
            .build(),
        );
      });
    });
  }
  return out;
}

const SAME = ["type", "points", "commands", "style", "visible", "name", "zIndex"];
const sig = (i) => JSON.stringify([SAME.map((k) => i[k]), round(i.position.x), round(i.position.y)]);

// ---------- sync ----------
let running = false;
let again = false;

async function sync() {
  if (running) { again = true; return; }
  running = true;
  try {
    do {
      again = false;
      await syncOnce();
    } while (again);
  } catch (err) {
    console.warn("[Lancer Auras]", err);
  } finally {
    running = false;
  }
}

async function syncOnce() {
  if (!grid) return;
  const items = await OBR.scene.items.getItems();
  const byId = new Map(items.map((i) => [i.id, i]));
  const have = new Map(items.filter((i) => i.metadata?.[AURA_KEY]).map((i) => [i.id, i]));
  const add = [], upd = [], del = [];
  const wanted = new Set();

  for (const token of items) {
    if (!token.metadata?.[CONFIG_KEY] || !responsible(token)) continue;
    for (const d of desiredFor(token)) {
      wanted.add(d.id);
      const h = have.get(d.id);
      if (!h) add.push(d);
      else if (sig(h) !== sig(d)) upd.push(d);
    }
  }
  for (const [id, h] of have) {
    if (wanted.has(id)) continue;
    const token = byId.get(h.metadata[AURA_KEY].token);
    // remove auras whose token has gone, or whose token I look after but no longer wants them
    if (token ? responsible(token) : (myRole === "GM" || h.createdUserId === myId)) del.push(id);
  }

  if (del.length) await OBR.scene.items.deleteItems(del);
  if (upd.length) {
    const want = new Map(upd.map((d) => [d.id, d]));
    await OBR.scene.items.updateItems(upd.map((d) => d.id), (drafts) => {
      for (const dr of drafts) {
        const s = want.get(dr.id);
        if (s.points) dr.points = s.points;
        if (s.commands) dr.commands = s.commands;
        dr.position = s.position;
        dr.style = s.style;
        dr.visible = s.visible;
        dr.name = s.name;
        dr.zIndex = s.zIndex;
      }
    });
  }
  if (add.length) await OBR.scene.items.addItems(add);
}

// ---------- setup ----------
OBR.onReady(async () => {
  myId = OBR.player.id;
  myRole = await OBR.player.getRole();
  OBR.player.onChange((p) => {
    if (p.role !== myRole) { myRole = p.role; sync(); }
  });
  const readParty = (players) => { others = new Set(players.map((p) => p.id)); };
  readParty(await OBR.party.getPlayers());
  OBR.party.onChange((players) => {
    const before = [...others].sort().join();
    readParty(players);
    if ([...others].sort().join() !== before) sync();
  });

  OBR.contextMenu.create({
    id: `${ID}/context`,
    icons: [{
      icon,
      label: "Auras",
      filter: { every: [{ key: "type", value: "IMAGE" }, { key: "layer", value: "CHARACTER", coordinator: "||" }, { key: "layer", value: "MOUNT" }] },
    }],
    async onClick() { await OBR.action.open(); },
  });

  let ready = false;
  const onReady = async (r) => {
    ready = r;
    if (!r) { grid = null; return; }
    await detectGrid();
    sync();
  };
  OBR.scene.onReadyChange(onReady);
  await onReady(await OBR.scene.isReady());
  OBR.scene.grid.onChange(async () => { if (ready) { await detectGrid(); sync(); } });
  OBR.scene.items.onChange(() => { if (ready) sync(); });
});
