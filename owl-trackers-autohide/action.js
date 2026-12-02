import OBR from "./vendor/obr-sdk.js";
import { TRACKERS_KEY, SETTINGS_KEY, DEFAULT_SETTINGS, readSettings, parseNames, normalize } from "./rules.js";

const $ = (id) => document.getElementById(id);
let isGM = false;

function setStatus(text, kind = "") {
  $("status").textContent = text;
  $("status").className = kind;
}

function show(settings) {
  $("enabled").checked = settings.enabled;
  $("names").value = settings.names.join("\n");
}

async function save(settings) {
  await OBR.room.setMetadata({ [SETTINGS_KEY]: settings });
  setStatus("Saved. Tokens update straight away.", "ok");
}

function current() {
  return { enabled: $("enabled").checked, names: parseNames($("names").value) };
}

async function listFound() {
  const box = $("found");
  box.innerHTML = "";
  let names = new Map();
  try {
    if (await OBR.scene.isReady()) {
      for (const item of await OBR.scene.items.getItems()) {
        const trackers = item.metadata?.[TRACKERS_KEY];
        if (!Array.isArray(trackers)) continue;
        for (const t of trackers) if (t?.name) names.set(normalize(t.name), t.name);
      }
    }
  } catch { /* scene not open */ }
  if (!names.size) { box.textContent = "None yet."; $("foundHint").hidden = true; return; }
  $("foundHint").hidden = !isGM;
  const watched = new Set(parseNames($("names").value).map(normalize));
  for (const [key, name] of [...names].sort((a, b) => a[1].localeCompare(b[1]))) {
    const chip = document.createElement("button");
    chip.className = "chip" + (watched.has(key) ? " on" : "");
    chip.textContent = name;
    chip.disabled = !isGM;
    chip.onclick = () => {
      const list = parseNames($("names").value);
      const next = watched.has(key) ? list.filter((n) => normalize(n) !== key) : [...list, name];
      $("names").value = next.join("\n");
      listFound();
      setStatus("Not saved yet.", "");
    };
    box.appendChild(chip);
  }
}

OBR.onReady(async () => {
  try {
    const theme = await OBR.theme.getTheme();
    document.documentElement.dataset.mode = theme.mode;
    OBR.theme.onChange((t) => { document.documentElement.dataset.mode = t.mode; });
  } catch { /* cosmetic */ }

  isGM = (await OBR.player.getRole()) === "GM";
  $("enabled").disabled = !isGM;
  $("names").readOnly = !isGM;
  $("gmButtons").hidden = !isGM;
  $("playerNote").hidden = isGM;

  show(readSettings(await OBR.room.getMetadata()));
  listFound();
  OBR.room.onMetadataChange((md) => { if (!isGM) { show(readSettings(md)); listFound(); } });

  $("enabled").onchange = () => save(current()).catch((e) => setStatus(String(e?.message ?? e), "err"));
  $("save").onclick = () => save(current()).then(listFound).catch((e) => setStatus(String(e?.message ?? e), "err"));
  $("reset").onclick = () => { show(DEFAULT_SETTINGS); listFound(); setStatus("Defaults filled in. Click Save to use them.", ""); };
  $("names").oninput = () => setStatus("Not saved yet.", "");
});
