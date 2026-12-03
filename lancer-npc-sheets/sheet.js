import OBR from "./vendor/obr-sdk.js";
import { activeFeatures, featureTrackers, writeFeatureTrackers } from "./npc-feature-trackers.js";
import {
  GEAR_KEY, readGear, writeGear, changeGear, limitedOf, rechargeOf, isIndestructible, applyGearAction, rollRecharges, rechargeText,
  fullRepair, gearBarHTML, gearCardClass, gearSummaryHTML, wireGear,
} from "./gear-state.js";
import {
  POPOVER_ID, SHEET_KEY, TRACKERS_KEY, TEMPLATE_NAMES,
  loadData, saveData, allClassNames, getClass, getTemplate, sheetForItem, tokenName,
  renderParagraph, renderFeature, applyTheme,
} from "./common.js";

const $ = (id) => document.getElementById(id);
const params = new URL(location.href).searchParams;
const itemId = params.get("item");
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

let data = loadData();
let item = null;
let sheet = {
  cls: params.get("cls"), tier: Number(params.get("tier")) || 1, templates: [], picks: [], hidden: [], gruntType: null, guessed: false,
};
let isGM = true;      // players get a read-only view
let hiddenShown = 0;  // hidden picks met while rendering (player view shows a warning)
let gear = readGear(null); // destroyed / Limited / Recharge state on the token (gear-state.js)
let gearOnSheet = [];      // gear controls shown this render
let lastRoll = "";         // result of the last "Roll recharge"

// Weapons and systems can be destroyed; traits, reactions and template features can't.
const DESTROYABLE = /^(Auxiliary|Main|Heavy|Superheavy)\s+\w+|^System\b|^(Quick|Full) Tech\b/i;

// Every feature gets gear controls where they apply: Destroy/Repair, Limited charges, Recharge Ready/Used.
// Taken-but-unticked options in the GM's pick lists (opts.pickable && !opts.picked) get none.
function feat(f, opts = {}) {
  if (!opts.pickable || opts.picked) {
    const tags = f.tags ?? [];
    const info = {
      key: f.name,
      destroyable: DESTROYABLE.test(String(tags[0] ?? "").trim()) && !isIndestructible(tags),
      max: limitedOf(tags, sheet.tier || 1),
      recharge: rechargeOf(tags),
    };
    if (info.destroyable || info.max != null || info.recharge) {
      gearOnSheet.push(info);
      opts = { ...opts, gear: { bar: gearBarHTML(gear, info, isGM && !!item), cls: gearCardClass(gear, info) } };
    }
  }
  return renderFeature(f, showTier, opts);
}
let showTier = sheet.tier; // 0 = show every tier's numbers
let inOBR = false;

// ---------- saving ----------
async function persist() {
  if (!item || !inOBR || !isGM) return;
  const { guessed, used, ...save } = sheet; // "used" moved to the shared gear state
  // Reaction and Loading checkboxes on the token follow the class, templates and taken picks.
  const ft = data ? featureTrackers(activeFeatures(data, save)) : null;
  await OBR.scene.items.updateItems([item.id], (items) => {
    for (const it of items) {
      if (!it.metadata[GEAR_KEY]) writeGear(it, readGear(it)); // carry over Recharge marks saved by NPC Sheets 1.3
      it.metadata[SHEET_KEY] = save;
      if (ft) writeFeatureTrackers(it, ft, true);
    }
  });
  sheet.guessed = false;
}

// Change the token's gear state (and the copy this sheet renders from).
async function saveGear(fn) {
  if (!item || !isGM) return;
  if (!inOBR) { fn(gear); return; } // standalone preview
  let next = gear;
  await OBR.scene.items.updateItems([item.id], (items) => {
    for (const it of items) next = changeGear(it, fn);
  });
  gear = next;
}

// ---------- trackers (Owl Trackers) ----------
function trackersHTML() {
  const list = item?.metadata?.[TRACKERS_KEY];
  if (!Array.isArray(list) || list.length === 0) return "";
  if (!isGM) {
    if (item.metadata["com.owl-trackers/hidden"]) return "";
    return `<div class="trackers">${list.map((t) => {
      const v = t.variant === "checkbox" ? (t.checked ? "✓" : "–") : `${esc(t.value)}${t.variant === "value-max" ? ` / ${esc(t.max)}` : ""}`;
      return `<div class="trk"><span class="n">${esc(t.name || "")}</span><b>${v}</b></div>`;
    }).join("")}</div>`;
  }
  return `<div class="trackers">${list.map((t, i) => {
    const name = esc(t.name || "");
    if (t.variant === "checkbox") {
      return `<label class="trk"><span class="n">${name}</span><input type="checkbox" data-trk="${i}" data-f="checked" ${t.checked ? "checked" : ""}/></label>`;
    }
    const max = t.variant === "value-max" ? `<span class="max">/ ${esc(t.max)}</span>` : "";
    return `<div class="trk"><span class="n">${name}</span>
      <button data-step="${i}" data-d="-1">−</button>
      <input type="number" data-trk="${i}" data-f="value" value="${esc(t.value)}"/>${max}
      <button data-step="${i}" data-d="1">+</button></div>`;
  }).join("")}</div>`;
}

async function setTracker(index, field, value) {
  if (!item) return;
  await OBR.scene.items.updateItems([item.id], (items) => {
    const list = items[0].metadata[TRACKERS_KEY];
    if (!Array.isArray(list) || !list[index]) return;
    list[index][field] = value;
  });
}

// ---------- rendering ----------
function statsHTML(cls) {
  if (!cls.tiers) return "";
  const tiers = showTier ? [showTier] : [1, 2, 3];
  const get = (k) => tiers.map((t) => cls.tiers[t - 1]?.[k] ?? "–");
  const val = (k) => {
    const v = get(k);
    return v.length === 1 ? esc(v[0]) : `${esc(v.join("/"))} <small>T1/2/3</small>`;
  };
  const cells = [
    ["HP", "HP"], ["Armor", "Armor"], ["Evasion", "Evasion"], ["E-Def", "E-Defense"],
    ["Heat Cap", "Heat Cap"], ["Speed", "Speed"], ["Sensors", "Sensors"], ["Save", "Save Target"],
    ["Size", "Size"],
  ];
  const hase = ["HULL", "AGILITY", "SYSTEMS", "ENGINEERING"]
    .map((k) => `<span>${k[0]} ${esc(get(k).join("/"))}</span>`).join("");
  return `<div class="hase" title="Hull / Agility / Systems / Engineering">${hase}</div>
    <div class="stats">${cells.map(([label, key]) => `<div class="stat"><div class="k">${label}</div><div class="v">${val(key)}</div></div>`).join("")}</div>`;
}

function pickKey(scope, f) { return `${scope}:${f.name}`; }

// entries: features, or { f, scope } pairs when one list mixes scopes.
// fold: always fold away what isn't taken (templates); otherwise show everything until something is taken.
function featureList(entries, scope, { pickable = false, fold = false } = {}) {
  const list = entries.map((e) => (e.f ? e : { f: e, scope }));
  if (!pickable) return list.map((e) => feat(e.f)).join("");
  const isPicked = (e) => sheet.picks.includes(pickKey(e.scope, e.f));
  const isHidden = (e) => (sheet.hidden ?? []).includes(pickKey(e.scope, e.f));
  const picked = list.filter(isPicked);
  const rest = list.filter((e) => !isPicked(e));
  if (!isGM) {
    // Players: only what's taken and not hidden; nothing about the other options.
    hiddenShown += picked.filter(isHidden).length;
    return picked.filter((e) => !isHidden(e)).map((e) => feat(e.f)).join("");
  }
  const card = (e, on) => feat(e.f, { pickable: true, key: pickKey(e.scope, e.f), picked: on, hidden: on && isHidden(e) });
  if (picked.length === 0 && !fold) return rest.map((e) => card(e, false)).join("");
  const label = picked.length ? `${rest.length} not taken` : `${rest.length} to choose from`;
  return picked.map((e) => card(e, true)).join("") +
    (rest.length ? `<details><summary>${label}</summary><div class="group">${rest.map((e) => card(e, false)).join("")}</div></details>` : "");
}

function groupsHTML(doc, scope, { fold = false, extra = null } = {}) {
  let main = "", notes = "";
  for (const g of doc.groups) {
    const title = (g.title || "").toUpperCase();
    if (doc === data.grunt && g.sub && g.sub !== sheet.gruntType) continue;
    const text = (g.text ?? []).map((p) => renderParagraph(p, showTier)).join("");
    if (title.includes("TACTIC") || title.includes("OPFOR")) {
      if (isGM) notes += `<h3>${esc(g.title)}</h3><div class="prose">${text}</div>`;
      continue;
    }
    const pickable = title.includes("OPTIONAL") || title.includes("GENERAL VETERAN") || title.includes("ULTRA SYSTEMS");
    const heading = g.sub ? `${g.title ? `${g.title} · ` : ""}${g.sub}` : g.title;
    let feats = g.features ?? [];
    let shownHeading = heading;
    // Veteran: the class trait is an alternative to the general traits, so they share one pick list.
    if (extra && title.includes("GENERAL VETERAN")) {
      feats = [...extra.map((f) => ({ f, scope: "Veteran/class" })), ...feats.map((f) => ({ f, scope: `${scope}/${g.title}` }))];
      shownHeading = "Veteran traits (class or general)";
    }
    const listHTML = featureList(feats, `${scope}/${g.title}`, { pickable, fold: fold && pickable });
    if (!isGM && pickable && !listHTML) continue;
    main += `<section class="group">${shownHeading ? `<h2>${esc(shownHeading)}</h2>` : ""}${text && (isGM || !pickable) ? `<div class="prose">${text}</div>` : ""}${listHTML}</section>`;
  }
  return { main, notes };
}

function render() {
  if (!data) return renderNoData();
  const cls = getClass(data, sheet.cls);
  const name = item ? tokenName(item) || "(unnamed token)" : cls?.name ?? "NPC sheet";

  const classOpts = [`<option value="">Pick a class…</option>`, ...allClassNames(data).map((n) =>
    `<option ${cls && n.toLowerCase() === cls.name.toLowerCase() ? "selected" : ""}>${esc(n)}</option>`)].join("");
  const tierSeg = [1, 2, 3, 0].map((t) =>
    `<button data-tier="${t}" class="${showTier === t ? "on" : ""}" title="${t ? `Tier ${t}` : "Show all tiers"}">${t ? `T${t}` : "All"}</button>`).join("");
  const tmpl = cls === data.grunt ? "" : TEMPLATE_NAMES.map((t) =>
    `<label class="chk"><input type="checkbox" data-tmpl="${t}" ${sheet.templates.includes(t) ? "checked" : ""}/> ${t}</label>`).join("");
  const gruntTypes = cls === data.grunt
    ? `<select id="gruntType"><option value="">Grunt type…</option>${data.grunt.groups.filter((g) => g.sub).map((g) =>
      `<option ${g.sub === sheet.gruntType ? "selected" : ""} value="${esc(g.sub)}">${esc(g.sub.replace("-TYPE", "").toLowerCase().replace(/^./, (c) => c.toUpperCase()))}</option>`).join("")}</select>`
    : "";

  let body = "";
  hiddenShown = 0;
  gearOnSheet = [];
  if (!cls && !isGM) {
    body = `<div class="muted">There's no NPC sheet for this token.</div>`;
  } else if (!cls) {
    body = `<div class="muted">${item ? `Couldn't tell the class from the name “${esc(name)}”. Pick one above; it's saved on the token.` : "Pick a class above."}</div>`;
  } else {
    const own = groupsHTML(cls, cls.name);
    let templates = "";
    for (const t of sheet.templates) {
      const tdoc = getTemplate(data, t);
      if (!tdoc) continue;
      const extra = t === "Veteran" ? (cls.veteranTrait ?? []).map((f) => ({ ...f, tags: [`${cls.name} class trait`, ...(f.tags ?? [])] })) : null;
      const g = groupsHTML(tdoc, t, { fold: true, extra });
      templates += `<h1 class="tmpl-title">${esc(t)} template</h1>${g.main}`;
    }
    const rollbar = gearSummaryHTML(gear, gearOnSheet, isGM && !!item, lastRoll);
    const warn = !isGM && hiddenShown > 0 ? `<div class="unknown">⚠ At least one unknown feature</div>` : "";
    body = `
      ${trackersHTML()}
      ${statsHTML(cls)}
      ${warn}
      ${rollbar}
      ${own.main}
      ${templates}
      ${own.notes ? `<details><summary>Tactics and OPFOR notes</summary>${own.notes}</details>` : ""}
      <div class="muted">${esc(cls.source || "")}</div>`;
  }

  document.body.innerHTML = `<div class="sheet">
    <div class="top">
      <div class="title"><h1>${esc(name)}</h1><span class="role">${esc(cls?.role ?? "")}</span>
        ${inOBR ? `<button class="close" id="close" title="Close">✕</button>` : ""}</div>
      ${isGM ? `<div class="row"><select id="cls">${classOpts}</select>${gruntTypes}<span class="seg">${tierSeg}</span></div>
      <div class="row">${tmpl}${sheet.guessed && cls ? `<span class="muted">Guessed from the token name</span>` : ""}</div>`
      : `<div class="muted">${cls ? esc([`Tier ${sheet.tier || 1}`, ...(cls === data.grunt ? [] : sheet.templates)].join(" · ")) : ""}</div>`}
    </div>
    <div class="scroll">${body}</div>
  </div>`;
  wire();
}

function renderNoData() {
  document.body.innerHTML = `<div class="empty">
    <b>No NPC data loaded in this browser.</b>
    <div class="muted">Load <code>rebake-npc-data.json</code> once. It stays in this browser until you clear site data.</div>
    <div class="row"><button class="primary" id="pick">Load NPC data file</button>${inOBR ? `<button id="close">Close</button>` : ""}</div>
    <input type="file" id="file" accept=".json,application/json" hidden />
    <div id="status"></div>
  </div>`;
  $("pick").onclick = () => $("file").click();
  $("file").onchange = async () => {
    try {
      data = saveData(await $("file").files[0].text());
      if (item) sheet = sheetForItem(data, item);
      render();
    } catch (err) {
      $("status").textContent = err.message; $("status").className = "err";
    }
  };
  if ($("close")) $("close").onclick = () => OBR.popover.close(POPOVER_ID);
}

function wire() {
  const scroll = document.querySelector(".scroll");
  const keep = (fn) => async (...a) => { const y = scroll?.scrollTop ?? 0; await fn(...a); render(); const s = document.querySelector(".scroll"); if (s) s.scrollTop = y; };

  if ($("close")) $("close").onclick = () => OBR.popover.close(POPOVER_ID);
  if (!isGM) return;
  $("cls").onchange = keep(async () => {
    sheet.cls = $("cls").value || null; sheet.picks = []; sheet.gruntType = null; await persist();
  });
  if ($("gruntType")) $("gruntType").onchange = keep(async () => { sheet.gruntType = $("gruntType").value || null; await persist(); });
  document.querySelectorAll("[data-tier]").forEach((b) => {
    b.onclick = keep(async () => {
      showTier = Number(b.dataset.tier);
      if (showTier) { sheet.tier = showTier; await persist(); }
    });
  });
  document.querySelectorAll("[data-tmpl]").forEach((c) => {
    c.onchange = keep(async () => {
      const t = c.dataset.tmpl;
      sheet.templates = c.checked ? [...new Set([...sheet.templates, t])] : sheet.templates.filter((x) => x !== t);
      await persist();
    });
  });
  document.querySelectorAll("[data-pick]").forEach((c) => {
    c.onchange = keep(async () => {
      const k = c.dataset.pick;
      sheet.picks = c.checked ? [...new Set([...sheet.picks, k])] : sheet.picks.filter((x) => x !== k);
      if (!c.checked) sheet.hidden = (sheet.hidden ?? []).filter((x) => x !== k);
      await persist();
    });
  });
  wireGear(document, {
    onAction: keep(async (act, key, max) => { lastRoll = ""; await saveGear((g) => applyGearAction(g, act, key, max)); }),
    onAll: keep(async (what) => {
      if (what === "roll") {
        // One d6 per NPC turn, checked against every used Recharge ability.
        let r;
        await saveGear((g) => { r = rollRecharges(g, gearOnSheet); });
        lastRoll = rechargeText(r);
        if (inOBR) OBR.notification.show(`${tokenName(item) || "NPC"} recharge: ${lastRoll}`, "INFO").catch(() => {});
      } else if (what === "repair") {
        lastRoll = "";
        await saveGear(fullRepair);
      }
    }),
  });
  document.querySelectorAll("[data-hide]").forEach((c) => {
    c.onchange = keep(async () => {
      const k = c.dataset.hide;
      const h = sheet.hidden ?? [];
      sheet.hidden = c.checked ? [...new Set([...h, k])] : h.filter((x) => x !== k);
      await persist();
    });
  });
  document.querySelectorAll("[data-step]").forEach((b) => {
    b.onclick = () => {
      const i = Number(b.dataset.step);
      const t = item.metadata[TRACKERS_KEY][i];
      setTracker(i, "value", Number(t.value || 0) + Number(b.dataset.d));
    };
  });
  document.querySelectorAll("input[data-trk]").forEach((inp) => {
    inp.onchange = () => {
      const v = inp.dataset.f === "checked" ? inp.checked : Number(inp.value);
      setTracker(Number(inp.dataset.trk), inp.dataset.f, v);
    };
  });
}

// ---------- start ----------
function startStandalone() {
  // Opened outside Owlbear (for previewing): just browse classes.
  // ?demo=Token%20Name previews a sheet for a pretend token with Owl Trackers values.
  const demo = params.get("demo");
  if (demo && data) {
    item = {
      id: "demo", name: demo, metadata: {
        [TRACKERS_KEY]: [
          { id: "1", name: "HP", variant: "value-max", value: 13, max: 18, color: 6 },
          { id: "2", name: "Heat", variant: "value-max", value: 4, max: 8, color: 2 },
          { id: "3", name: "Structure", variant: "counter", value: 1, color: 6 },
          { id: "4", name: "Stress", variant: "counter", value: 1, color: 2 },
        ],
      },
    };
    sheet = sheetForItem(data, item);
    showTier = sheet.tier;
  }
  if (params.get("player")) isGM = false;
  if (params.get("picks")) sheet.picks = params.get("picks").split("|");
  if (params.get("hidden")) sheet.hidden = params.get("hidden").split("|");
  if (params.get("used")) gear.used = params.get("used").split("|");
  if (params.get("destroyed")) gear.destroyed = params.get("destroyed").split("|");
  if (params.get("spent")) gear.spent = Object.fromEntries(params.get("spent").split("|").map((x) => x.split("=")).map(([k, v]) => [k, Number(v)]));
  if (params.get("tmpl")) sheet.templates = params.get("tmpl").split("|");
  if (params.get("dark")) document.documentElement.dataset.mode = "DARK";
  render();
}

if (window.parent === window) {
  startStandalone();
} else {
  OBR.onReady(async () => {
    inOBR = true;
    await applyTheme(OBR);
    try { isGM = (await OBR.player.getRole()) === "GM"; } catch { isGM = false; }
    if (itemId) {
      const [it] = await OBR.scene.items.getItems([itemId]);
      item = it ?? null;
      gear = readGear(item);
      if (item && data) sheet = sheetForItem(data, item);
      showTier = sheet.tier || 1;
      // GM opening a sheet saves the guess, so players see the same class/tier.
      if (isGM && item && sheet.guessed && sheet.cls) await persist();
      OBR.scene.items.onChange((items) => {
        const next = items.find((i) => i.id === itemId);
        if (!next) { OBR.popover.close(POPOVER_ID); return; }
        const changed = JSON.stringify(next.metadata) !== JSON.stringify(item.metadata) || tokenName(next) !== tokenName(item);
        item = next;
        gear = readGear(item);
        if (changed) {
          const focused = document.activeElement;
          if (focused && focused.matches("input[type=number]")) return; // don't clobber typing
          const y = document.querySelector(".scroll")?.scrollTop ?? 0;
          const saved = item.metadata[SHEET_KEY];
          if (saved && saved.cls) {
            sheet = { ...sheet, ...saved, guessed: false };
            if (!isGM) showTier = sheet.tier || 1;
          }
          render();
          const s = document.querySelector(".scroll"); if (s) s.scrollTop = y;
        }
      });
    }
    render();
  });
}
