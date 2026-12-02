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
