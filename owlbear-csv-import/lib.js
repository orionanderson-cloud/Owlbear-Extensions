// Shared logic: CSV parsing, turning a CSV row into Owl Trackers trackers,
// matching tokens to rows, and writing trackers onto tokens.
//
// Owl Trackers stores its data on each item at:
//   item.metadata["com.owl-trackers/trackers"] = Tracker[]
//   item.metadata["com.owl-trackers/hidden"]   = boolean (hide stats from players)
// Tracker shapes (from Owl Trackers src/TrackerZod.ts):
//   { id, color, name?, showOnMap?, variant: "value-max", value, max }  -> bar
//   { id, color, name?, showOnMap?, variant: "value", value }           -> bubble
//   { id, color, name?, showOnMap?, variant: "counter", value }         -> counter
//   { id, color, name?, showOnMap?, variant: "checkbox", checked }      -> checkbox

import { loadNpcData, npcForItem, activeFeatures, featureTrackers, writeFeatureTrackers, FEATURE_NAMES_KEY, AUTOHIDE_NAMES_KEY } from "./npc-feature-trackers.js";

export const TRACKERS_KEY = "com.owl-trackers/trackers";
export const HIDDEN_KEY = "com.owl-trackers/hidden";
export const MAX_TRACKERS = 12; // Owl Trackers' MAX_TRACKER_COUNT
export const STORAGE_KEY = "ringbearer-csv-import/v1";

// Owl Trackers' 9 colours, by index.
export const COLORS = {
  fuchsia: 0, purple: 0, pink: 1, red: 2, orange: 3, yellow: 4,
  lime: 5, green: 6, emerald: 6, cyan: 7, teal: 7, blue: 8,
};

// Columns that identify the row (the first one found is used).
const NAME_HEADERS = ["name", "class", "npc", "token", "unit"];

// Columns ignored unless you give them a type in brackets.
const SKIP_HEADERS = ["role", "tier", "template", "templates", "notes", "note", "description", "tags", "size", "source", "page", "book",
  "hull", "agility", "systems", "engineering"];

// Defaults for Lancer stats, keyed by header with spaces/punctuation removed.
// type: bar = full bar (value = max = cell), bar0 = bar that starts empty (heat),
//       bubble = single number, counter, check
// Tracker set for NPCs, matching the PC tracker set (Lancer Pilot Import):
//   on the map: HP, Heat bars; Structure, Stress counters
//   off the map until non-zero/ticked (Owl Trackers Auto-hide): Overshield, Burn, Overwatch, Can Act
// Armor, Evasion, E-Def, Speed, Sensors and Save are read for reference only (they're on the NPC sheet);
// give one a type in brackets, e.g. "Armor [bubble]", to make a tracker for it.
const KNOWN = {
  hp:         { type: "bar",    color: COLORS.green,  label: "HP" },
  heat:       { type: "bar0",   color: COLORS.red,    label: "Heat" },
  heatcap:    { type: "bar0",   color: COLORS.red,    label: "Heat" },
  structure:  { type: "counter", color: COLORS.green, label: "Structure" },
  stress:     { type: "counter", color: COLORS.red,   label: "Stress" },
  overshield: { type: "counter", color: COLORS.blue,  label: "Overshield", offmap: true },
  burn:       { type: "counter", color: COLORS.fuchsia, label: "Burn", offmap: true },
  overwatch:  { type: "check",  color: COLORS.yellow, label: "Overwatch", offmap: true },
  canact:     { type: "check",  color: COLORS.cyan,   label: "Can Act", offmap: true },
  activation: { type: "check",  color: COLORS.cyan,   label: "Can Act", offmap: true },
  armor:      { type: "skip",   color: COLORS.lime,   label: "Armor", offmap: true },
  armour:     { type: "skip",   color: COLORS.lime,   label: "Armor", offmap: true },
  evasion:    { type: "skip",   color: COLORS.blue,   label: "Evasion", offmap: true },
  evade:      { type: "skip",   color: COLORS.blue,   label: "Evasion", offmap: true },
  edef:       { type: "skip",   color: COLORS.yellow, label: "E-Def", offmap: true },
  speed:      { type: "skip",   color: COLORS.orange, label: "Speed", offmap: true },
  sensors:    { type: "skip",   color: COLORS.pink,   label: "Sensors", offmap: true },
  sensor:     { type: "skip",   color: COLORS.pink,   label: "Sensors", offmap: true },
  save:       { type: "skip",   color: COLORS.cyan,   label: "Save", offmap: true },
  savetarget: { type: "skip",   color: COLORS.cyan,   label: "Save", offmap: true },
  activations:{ type: "bubble", color: COLORS.purple, label: "Activations" },
};

// Added to every token even when the CSV has no column for them.
const ALWAYS = [
  { name: "Overshield", color: COLORS.blue, variant: "counter", value: 0, inlineMath: false, showOnMap: false },
  { name: "Burn", color: COLORS.fuchsia, variant: "counter", value: 0, inlineMath: false, showOnMap: false },
  { name: "Overwatch", color: COLORS.yellow, variant: "checkbox", checked: false, showOnMap: false },
  { name: "Can Act", color: COLORS.cyan, variant: "checkbox", checked: false, showOnMap: false },
];
// Trackers older versions made that the NPC set no longer uses; removed on apply unless the CSV asks for them.
const RETIRED = ["Armor", "Evasion", "E-Def", "Speed", "Sensors", "Save", "Activation"]; // Activation was renamed Can Act

const TYPE_WORDS = {
  bar: "bar", full: "bar", bar0: "bar0", empty: "bar0",
  bubble: "bubble", value: "bubble", number: "bubble",
  counter: "counter", check: "check", checkbox: "check",
  skip: "skip", ignore: "skip",
};

export const squash = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
export const normName = (s) => String(s ?? "").toLowerCase().trim().replace(/[\s_]+/g, " ");

/** Parse CSV text into an array of string arrays. Handles quotes, CRLF, BOM, and ; or tab delimiters. */
export function parseCSV(text) {
  text = String(text ?? "").replace(/^﻿/, "");
  const firstLine = text.split(/\r?\n/, 1)[0] ?? "";
  const counts = { ",": 0, ";": 0, "\t": 0 };
  for (const ch of firstLine) if (ch in counts) counts[ch]++;
  const delim = Object.entries(counts).sort((a, b) => b[1] - a[1])[0][1] > 0
    ? Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0]
    : ",";

  const rows = [];
  let row = [], field = "", inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === delim) { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field); rows.push(row); row = []; field = "";
    } else field += c;
  }
  if (field !== "" || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((f) => f.trim() !== "") && !r[0].trim().startsWith("#"));
}

/** Read a header like "Speed [offmap, yellow]" into a column spec. */
export function parseHeader(raw) {
  const m = String(raw).match(/^(.*?)\s*(?:\[(.*)\])?\s*$/);
  const label = m[1].trim();
  const mods = (m[2] ?? "").split(/[,\s]+/).map((x) => x.trim().toLowerCase()).filter(Boolean);
  const known = KNOWN[squash(label)];
  const spec = {
    header: raw,
    label: known?.label ?? label,
    type: known?.type ?? (SKIP_HEADERS.includes(squash(label)) ? "skip" : "bubble"),
    color: known?.color,
    showOnMap: !known?.offmap,
  };
  for (const mod of mods) {
    if (mod in TYPE_WORDS) spec.type = TYPE_WORDS[mod];
    else if (mod in COLORS) spec.color = COLORS[mod];
    else if (/^\d$/.test(mod)) spec.color = Number(mod);
    else if (mod === "offmap" || mod === "hide" || mod === "hidden") spec.showOnMap = false;
    else if (mod === "onmap" || mod === "show") spec.showOnMap = true;
  }
  return spec;
}

/**
 * Turn CSV text into a table: { columns, rows, byName, warnings }.
 * rows: [{ name, cells: string[] }] in file order.
 */
export function buildTable(text) {
  const grid = parseCSV(text);
  const warnings = [];
  if (grid.length < 2) return { columns: [], rows: [], byName: new Map(), nameIndex: 0, warnings: ["The CSV needs a header row and at least one data row."] };

  const headers = grid[0].map((h) => h.trim());
  let nameIndex = headers.findIndex((h) => NAME_HEADERS.includes(squash(h.replace(/\[.*\]/, ""))));
  if (nameIndex < 0) {
    nameIndex = 0;
    warnings.push(`No "Name" column found, so the first column ("${headers[0]}") is used as the name.`);
  }
  const columns = headers.map((h, i) => (i === nameIndex ? { header: h, type: "name" } : parseHeader(h)));

  // Assign colours to columns without one, cycling like Owl Trackers does.
  let auto = 0;
  for (const col of columns) {
    if (col.type !== "name" && col.type !== "skip" && col.color === undefined) col.color = (5 + auto++ * 2) % 9;
  }

  const rows = [];
  const byName = new Map();
  for (const r of grid.slice(1)) {
    const name = (r[nameIndex] ?? "").trim();
    if (!name) continue;
    const key = normName(name);
    if (byName.has(key)) warnings.push(`"${name}" appears more than once; the last row wins.`);
    const row = { name, cells: headers.map((_, i) => (r[i] ?? "").trim()) };
    byName.set(key, row);
    rows.push(row);
  }
  const trackerCols = columns.filter((c) => c.type !== "name" && c.type !== "skip");
  if (trackerCols.length > MAX_TRACKERS) warnings.push(`There are ${trackerCols.length} stat columns, but Owl Trackers shows at most ${MAX_TRACKERS} per token.`);
  return { columns, rows, byName, nameIndex, warnings };
}

const newId = () => `${Date.now()}-${Math.floor(Math.random() * 10000)}`;

function toNumber(s) {
  // First number in the cell: "8" -> 8, "+2" -> 2, "2/4" -> 2, "N/A" -> null (no tracker)
  const m = String(s).match(/[+-]?\d+(?:\.\d+)?/);
  return m ? Number(m[0]) : null;
}

/** Build the list of trackers for one CSV row. Blank cells make no tracker. */
export function trackersForRow(table, row) {
  const out = [];
  table.columns.forEach((col, i) => {
    if (col.type === "name" || col.type === "skip") return;
    const cell = row.cells[i] ?? "";
    if (cell === "") return;
    const base = { id: newId() + "-" + i, color: col.color, name: col.label };
    if (!col.showOnMap) base.showOnMap = false;

    if (col.type === "bar" || col.type === "bar0") {
      let value, max;
      const frac = cell.match(/^\s*(-?[\d.]+)\s*\/\s*(-?[\d.]+)\s*$/);
      if (frac) { value = Number(frac[1]); max = Number(frac[2]); }
      else {
        max = toNumber(cell);
        if (max === null) return;
        value = col.type === "bar0" ? 0 : max;
      }
      out.push({ ...base, variant: "value-max", value, max });
    } else if (col.type === "check") {
      out.push({ ...base, variant: "checkbox", checked: /^(1|y|yes|true|x|✓|✔)$/i.test(cell) });
    } else {
      const value = toNumber(cell);
      if (value === null) return;
      out.push({ ...base, variant: col.type === "counter" ? "counter" : "value", value });
      if (col.type === "counter") out[out.length - 1].inlineMath = false;
    }
  });
  ALWAYS.forEach((t, i) => {
    if (!out.some((o) => normName(o.name) === normName(t.name))) out.push({ ...t, id: newId() + "-a" + i });
  });
  return out;
}

/** Combine new trackers with a token's existing ones. */
export function mergeTrackers(existing, incoming, replaceAll) {
  if (replaceAll || !Array.isArray(existing)) return incoming.slice(0, MAX_TRACKERS);
  const result = existing.map((t) => ({ ...t }));
  for (const t of incoming) {
    const idx = result.findIndex((e) => e && typeof e.name === "string" && normName(e.name) === normName(t.name));
    if (idx >= 0) result[idx] = { ...t, id: result[idx].id };
    else result.push(t);
  }
  return result.slice(0, MAX_TRACKERS);
}

/** Names to try for a token: its name and its label, then each with a trailing number/(note) removed. */
export function candidateNames(item) {
  const raw = [item?.name, item?.text?.plainText].filter((s) => typeof s === "string" && s.trim());
  const out = [];
  for (const r of raw) {
    let s = normName(r);
    out.push(s);
    let prev;
    do {
      prev = s;
      s = s.replace(/\s*(\(.*\)|#?\d+|[-–—:])\s*$/, "").trim();
      if (s && s !== prev) out.push(s);
    } while (s !== prev && s);
  }
  return [...new Set(out)];
}

export function findRowForItem(table, item) {
  for (const n of candidateNames(item)) {
    const row = table.byName.get(n);
    if (row) return row;
  }
  return null;
}

/**
 * Write rows onto items.
 * plan: [{ item, row }]; options: { replaceAll, hidden: "keep" | "hide" | "show" }
 */
export async function applyPlan(OBR, table, plan, options) {
  if (!plan.length) return { dropped: 0, features: 0 };
  const npcData = loadNpcData();
  const byId = new Map(plan.map((p) => [p.item.id, p]));
  const keepRetired = new Set(table.columns.filter((c) => c.type !== "skip" && c.type !== "name").map((c) => normName(c.label)));
  let dropped = 0, features = 0;
  await OBR.scene.items.updateItems([...byId.keys()], (items) => {
    for (const item of items) {
      const p = byId.get(item.id);
      if (!p) continue;
      const incoming = trackersForRow(table, p.row);
      let existing = item.metadata[TRACKERS_KEY];
      if (Array.isArray(existing)) existing = existing.filter((t) => !(RETIRED.some((r) => normName(r) === normName(t?.name)) && !keepRetired.has(normName(t?.name))));
      item.metadata[TRACKERS_KEY] = mergeTrackers(existing, incoming, options.replaceAll);
      if (options.replaceAll) { delete item.metadata[FEATURE_NAMES_KEY]; delete item.metadata[AUTOHIDE_NAMES_KEY]; }
      // Reaction and Loading checkboxes, if the NPC Sheets data is loaded in this browser.
      if (npcData) {
        const npc = npcForItem(npcData, item, [p.row.name]);
        if (npc) {
          const ft = featureTrackers(activeFeatures(npcData, npc));
          dropped += writeFeatureTrackers(item, ft, !options.replaceAll);
          features += ft.length;
        }
      }
      if (options.hidden === "hide") item.metadata[HIDDEN_KEY] = true;
      if (options.hidden === "show") item.metadata[HIDDEN_KEY] = false;
    }
  });
  return { dropped, features, npcData: !!npcData };
}

/** Saved state in this browser: { csv, fileName, options }. */
export function loadSaved() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}
export function saveState(patch) {
  try {
    const next = { ...loadSaved(), ...patch };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    /* storage blocked: the importer still works for this session */
  }
}
export const defaultOptions = { replaceAll: false, hidden: "show" };
