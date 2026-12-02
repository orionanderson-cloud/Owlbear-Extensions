import OBR from "./vendor/obr-sdk.js";
import { HEX_KEY, SETTINGS_KEY, BLOCK_KEY, LINE_CHANNEL, SHARE_KEY, DEFAULT_SETTINGS } from "./shared.js";

const $ = (id) => document.getElementById(id);
const status = (t, kind = "") => { $("status").textContent = t; $("status").className = kind; };

function getShare() { try { return localStorage.getItem(SHARE_KEY) !== "off"; } catch { return true; } }
$("share").checked = getShare();
$("share").onchange = () => {
  try { localStorage.setItem(SHARE_KEY, $("share").checked ? "on" : "off"); } catch {}
  if (!$("share").checked && window.parent !== window) {
    OBR.broadcast.sendMessage(LINE_CHANNEL, { line: null }, { destination: "REMOTE" }).catch(() => {});
  }
};

let meta = {};
let armed = false;

async function showGrid() {
  try {
    if (!(await OBR.scene.isReady())) { $("gridinfo").textContent = "No scene open."; return; }
    const type = await OBR.scene.grid.getType();
    const dpi = await OBR.scene.grid.getDpi();
    const names = { HEX_VERTICAL: "hex grid", HEX_HORIZONTAL: "hex grid", SQUARE: "square grid" };
    $("gridinfo").textContent = names[type]
      ? `Scene: ${names[type]}, ${dpi} px cells.`
      : "This scene's grid type isn't supported (hex or square only).";
  } catch { $("gridinfo").textContent = "No scene open."; }
}

async function showCounts() {
  try {
    const hexes = (meta[HEX_KEY] ?? []).length;
    const items = (await OBR.scene.items.getItems((i) => i.metadata?.[BLOCK_KEY] === true)).length;
    const walls = (await OBR.scene.items.getItems((i) => i.type === "WALL")).length;
    $("counts").textContent = `${hexes} marked hex${hexes === 1 ? "" : "es"}, ${items} blocking item${items === 1 ? "" : "s"}, ${walls} fog wall${walls === 1 ? "" : "s"} in this scene.`;
  } catch { $("counts").textContent = ""; }
}

function showSettings() {
  const s = { ...DEFAULT_SETTINGS, ...(meta[SETTINGS_KEY] ?? {}) };
  $("walls").checked = s.walls;
  $("pinch").checked = s.pinch;
}

async function setSetting(key, value) {
  const s = { ...DEFAULT_SETTINGS, ...(meta[SETTINGS_KEY] ?? {}), [key]: value };
  await OBR.scene.setMetadata({ [SETTINGS_KEY]: s });
}

if (window.parent !== window) {
  OBR.onReady(async () => {
    const theme = await OBR.theme.getTheme().catch(() => null);
    if (theme) document.documentElement.dataset.mode = theme.mode;
    OBR.theme.onChange((t) => { document.documentElement.dataset.mode = t.mode; });

    $("gm").hidden = (await OBR.player.getRole()) !== "GM";
    OBR.player.onChange((p) => { $("gm").hidden = p.role !== "GM"; });

    const load = async () => {
      await showGrid();
      try { meta = await OBR.scene.getMetadata(); } catch { meta = {}; }
      showSettings();
      showCounts();
    };
    await load();
    OBR.scene.onReadyChange(load);
    OBR.scene.grid.onChange(showGrid);
    OBR.scene.onMetadataChange((m) => { meta = m; showSettings(); showCounts(); });
    OBR.scene.items.onChange(showCounts);

    $("walls").onchange = () => setSetting("walls", $("walls").checked);
    $("pinch").onchange = () => setSetting("pinch", $("pinch").checked);
    $("importMap").onclick = () => $("mapFile").click();
    $("mapFile").onchange = async () => {
      const f = $("mapFile").files[0];
      $("mapFile").value = "";
      if (!f) return;
      try { status(await importMap(JSON.parse(await f.text())), "ok"); }
      catch (err) { status(err.message, "err"); }
    };
    $("clearHexes").onclick = async () => {
      if (!armed) {
        armed = true;
        $("clearHexes").textContent = "Click again to clear them all";
        $("clearHexes").classList.add("danger");
        setTimeout(() => {
          armed = false;
          $("clearHexes").textContent = "Clear all marked hexes";
          $("clearHexes").classList.remove("danger");
        }, 4000);
        return;
      }
      armed = false;
      await OBR.scene.setMetadata({ [HEX_KEY]: [] });
      $("clearHexes").textContent = "Clear all marked hexes";
      $("clearHexes").classList.remove("danger");
      status("Cleared all marked hexes.", "ok");
    };
  });
}

// Place a painted map's blocking hexes (given in image pixels) onto the map image in the scene.
async function importMap(data) {
  if (data?.format !== "ringbearer-los-map/1" || !Array.isArray(data.hexes)) {
    throw new Error("That isn't a map blockers file (.los.json).");
  }
  const sel = (await OBR.player.getSelection()) ?? [];
  let maps = await OBR.scene.items.getItems((i) => i.type === "IMAGE" && sel.includes(i.id));
  if (maps.length !== 1) {
    const all = await OBR.scene.items.getItems((i) => i.type === "IMAGE" && i.layer === "MAP");
    if (maps.length === 0 && all.length === 1) maps = all;
    else throw new Error("Select the map image first (click it once), then import again.");
  }
  const map = maps[0];
  const b = await OBR.scene.items.getItemBounds([map.id]);
  const sx = (b.max.x - b.min.x) / data.imageWidth;
  const sy = (b.max.y - b.min.y) / data.imageHeight;
  if (Math.abs(sx / sy - 1) > 0.02) throw new Error("The map image looks stretched or rotated, so the hexes wouldn't line up.");
  const dpi = await OBR.scene.grid.getDpi();
  const hexOnBoard = data.hexWidth * sx;
  const warn = Math.abs(hexOnBoard / dpi - 1) > 0.03
    ? ` Warning: the map's hexes are ${Math.round(hexOnBoard)} px on the board but the grid is ${dpi} px, so check the map's grid size.`
    : "";
  const r2 = (v) => Math.round(v * 100) / 100;
  const pts = data.hexes.map(([x, y]) => [r2(b.min.x + x * sx), r2(b.min.y + y * sy)]);
  const old = (await OBR.scene.getMetadata())[HEX_KEY] ?? [];
  const seen = new Set(old.map(([x, y]) => `${Math.round(x)},${Math.round(y)}`));
  const add = pts.filter(([x, y]) => !seen.has(`${Math.round(x)},${Math.round(y)}`));
  await OBR.scene.setMetadata({ [HEX_KEY]: [...old, ...add] });
  return `Marked ${add.length} blocking hexes from ${data.image ?? "the map"}.${data.note ? " " + data.note : ""}${warn}`;
}
