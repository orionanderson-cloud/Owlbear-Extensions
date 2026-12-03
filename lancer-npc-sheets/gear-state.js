// Gear state shared by the Lancer extensions (the same file is in each extension that uses it).
//
// Destroyed weapons and systems, spent Limited charges and used Recharge abilities live on the
// token, so every extension (NPC Sheets, Pilot Import's mech sheet, Lancer Attack, the Structure
// & Stress roller) reads and writes the same thing:
//
//   item.metadata["ringbearer-gear/state"] = {
//     destroyed: ["Assault Rifle", ...],   // gear keys
//     spent:     { "Smoke Charges": 1 },   // Limited charges spent, by gear key
//     used:      ["Barrel Roll", ...],     // Recharge abilities used, by gear key
//   }
//
// Gear keys are names:
//   - NPCs: the feature's name as it appears in the NPC data (f.name).
//   - PC mechs and pilots: the item's name on the sheet (Comp/Con flavour name if set); a second copy
//     of the same name is "Name 2", a third "Name 3" (see pcGearKeys). Weapons, systems and pilot gear
//     are numbered separately.
// Charges are stored as "spent" so a new maximum (a level-up raising ENG) still works.

export const GEAR_KEY = "ringbearer-gear/state";
const LEGACY_NPC_KEY = "ringbearer-npc-sheets/npc"; // NPC Sheets <1.4 kept used Recharge names here

const uniq = (a) => [...new Set(a)];

/** The token's gear state, always with all three fields. */
export function readGear(item) {
  const raw = item?.metadata?.[GEAR_KEY];
  if (raw && typeof raw === "object") {
    return {
      destroyed: Array.isArray(raw.destroyed) ? raw.destroyed.map(String) : [],
      spent: raw.spent && typeof raw.spent === "object" ? { ...raw.spent } : {},
      used: Array.isArray(raw.used) ? raw.used.map(String) : [],
    };
  }
  const legacy = item?.metadata?.[LEGACY_NPC_KEY]?.used;
  return { destroyed: [], spent: {}, used: Array.isArray(legacy) ? legacy.map(String) : [] };
}

/** Clean up and store a gear state on an item (call inside OBR.scene.items.updateItems). */
export function writeGear(item, s) {
  const spent = {};
  for (const [k, v] of Object.entries(s.spent ?? {})) if (Number(v) > 0) spent[k] = Math.floor(Number(v));
  item.metadata[GEAR_KEY] = { destroyed: uniq(s.destroyed ?? []), spent, used: uniq(s.used ?? []) };
}

/** Read, change and write a token's gear state in one go (inside updateItems). */
export function changeGear(item, fn) {
  const s = readGear(item);
  fn(s);
  writeGear(item, s);
  return s;
}

// ---------- tags ----------
const pickTier = (v, tier) => {
  const parts = String(v).split("/");
  return parts.length === 3 && tier ? parts[tier - 1] : parts[0];
};

/** "Limited 3" (or "Limited 1/2/3" for an NPC at a tier) -> 3. null if not Limited or not a plain number. */
export function limitedOf(tags, tier = 1) {
  const m = (Array.isArray(tags) ? tags.join(", ") : String(tags ?? "")).match(/\bLimited\s+(\d+(?:\/\d+\/\d+)?)\b/i);
  if (!m) return null;
  const n = Number(pickTier(m[1], tier));
  return Number.isFinite(n) ? n : null;
}

/** Does it have the Limited tag at all (even "Limited 2d6")? */
export const isLimited = (tags) => /\bLimited\b/i.test(Array.isArray(tags) ? tags.join(", ") : String(tags ?? ""));

/** Gear with the Indestructible tag can't be destroyed. */
export const isIndestructible = (tags) => /\bIndestructible\b/i.test(Array.isArray(tags) ? tags.join(", ") : String(tags ?? ""));

/** "Recharge 5+" -> 5, else null. */
export function rechargeOf(tags) {
  const m = (Array.isArray(tags) ? tags.join(", ") : String(tags ?? "")).match(/\bRecharge\s+(\d)\+?/i);
  return m ? Number(m[1]) : null;
}

/** Names with duplicates numbered: ["Rifle", "Rifle"] -> ["Rifle", "Rifle 2"]. */
export function numberedNames(names) {
  const seen = {};
  return names.map((n) => {
    const k = String(n ?? "");
    seen[k] = (seen[k] ?? 0) + 1;
    return seen[k] > 1 ? `${k} ${seen[k]}` : k;
  });
}

/** Gear keys for a Lancer Pilot Import build: { weapons: [...], systems: [...], gear: [...] } by index. */
export function pcGearKeys(build) {
  return {
    weapons: numberedNames((build?.mech?.weapons ?? []).map((w) => w.name)),
    systems: numberedNames((build?.mech?.systems ?? []).map((s) => s.name)),
    gear: numberedNames((build?.pilot?.gear ?? []).map((g) => g.name)),
  };
}

// ---------- questions other extensions ask ----------
export const isDestroyed = (s, key) => s.destroyed.includes(key);
export const isUsed = (s, key) => s.used.includes(key);
/** Charges left, or null when the gear isn't Limited (max null). */
export const chargesLeft = (s, key, max) => (max == null ? null : Math.max(0, max - (Number(s.spent[key]) || 0)));

/**
 * Can this gear be used right now? Returns null if yes, else the reason.
 * info: { key, max (Limited max or null), recharge (N or null) }
 */
export function cantUse(s, info) {
  if (isDestroyed(s, info.key)) return "Destroyed";
  if (info.max != null && chargesLeft(s, info.key, info.max) <= 0) return "No charges left";
  if (info.recharge && isUsed(s, info.key)) return `Used (recharges on ${info.recharge}+)`;
  return null;
}

/** What using it costs: spend one charge if Limited, mark it used if Recharge. Returns the log text. */
export function useGear(s, info) {
  const out = [];
  if (info.max != null) {
    s.spent[info.key] = Math.min(info.max, (Number(s.spent[info.key]) || 0) + 1);
    out.push(`${chargesLeft(s, info.key, info.max)}/${info.max} charges left`);
  }
  if (info.recharge) {
    if (!s.used.includes(info.key)) s.used.push(info.key);
    out.push(`used, recharges on ${info.recharge}+`);
  }
  return out.join(", ");
}

// ---------- changes ----------
/** One button press. act: destroy | repair | spend | restore | use | ready. */
export function applyGearAction(s, act, key, max) {
  switch (act) {
    case "destroy": if (!s.destroyed.includes(key)) s.destroyed.push(key); break;
    case "repair": s.destroyed = s.destroyed.filter((k) => k !== key); break;
    case "spend": s.spent[key] = Math.min(max ?? Infinity, (Number(s.spent[key]) || 0) + 1); break;
    case "restore": s.spent[key] = Math.max(0, (Number(s.spent[key]) || 0) - 1); break;
    case "use": if (!s.used.includes(key)) s.used.push(key); break;
    case "ready": s.used = s.used.filter((k) => k !== key); break;
  }
  return s;
}

/**
 * Start-of-turn recharge: one d6 for the whole unit against every used Recharge ability.
 * entries: [{ key, recharge }] for the abilities the unit has. Returns { roll, back, still } and updates s.
 */
export function rollRecharges(s, entries, roll = 1 + Math.floor(Math.random() * 6)) {
  const back = [], still = [];
  for (const e of entries) {
    if (!e.recharge || !s.used.includes(e.key)) continue;
    if (roll >= e.recharge) { s.used = s.used.filter((k) => k !== e.key); back.push(e.key); }
    else still.push(`${e.key} (${e.recharge}+)`);
  }
  return { roll, back, still };
}

export function rechargeText(r) {
  return `Rolled ${r.roll}. ${r.back.length ? `Recharged: ${r.back.join(", ")}.` : "Nothing recharged."}${r.still.length ? ` Still used: ${r.still.join(", ")}.` : ""}`;
}

/** Full repair: repair everything, restore every charge, ready every Recharge ability. */
export function fullRepair(s) {
  s.destroyed = []; s.spent = {}; s.used = [];
  return s;
}

// ---------- sheet controls ----------
const esc = (x) => String(x ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

/**
 * The control strip under a weapon / system card.
 * info: { key, destroyable, max, recharge }; editable: show buttons (else read-only badges).
 * Returns "" when there's nothing to show.
 */
export function gearBarHTML(s, info, editable) {
  const k = esc(info.key);
  const parts = [];
  const dead = isDestroyed(s, info.key);
  if (info.max != null) {
    const left = chargesLeft(s, info.key, info.max);
    const pips = Array.from({ length: Math.min(info.max, 12) }, (_, i) => `<i class="${i < left ? "on" : ""}"></i>`).join("");
    parts.push(`<span class="g-charges" title="Limited ${info.max}: ${left} left">
      ${editable ? `<button class="g-btn" data-gear="restore" data-key="${k}" data-max="${info.max}" ${left >= info.max ? "disabled" : ""} aria-label="Restore a charge">+</button>` : ""}
      <span class="pips">${pips}</span><b>${left}/${info.max}</b>
      ${editable ? `<button class="g-btn g-main" data-gear="spend" data-key="${k}" data-max="${info.max}" ${left <= 0 ? "disabled" : ""}>Use charge</button>` : ""}
    </span>`);
  }
  if (info.recharge) {
    const used = isUsed(s, info.key);
    parts.push(editable
      ? `<button class="g-btn g-rc${used ? " used" : ""}" data-gear="${used ? "ready" : "use"}" data-key="${k}" title="${used ? "Tap to mark ready" : "Tap when used"}">${used ? `Used · ${info.recharge}+` : `Ready · ${info.recharge}+`}</button>`
      : `<span class="g-rc${used ? " used" : ""}">${used ? `Used · ${info.recharge}+` : `Ready · ${info.recharge}+`}</span>`);
  }
  if (info.destroyable) {
    if (editable) parts.push(`<button class="g-btn g-dest${dead ? " on" : ""}" data-gear="${dead ? "repair" : "destroy"}" data-key="${k}">${dead ? "Repair" : "Destroy"}</button>`);
  }
  if (!parts.length && !dead) return "";
  return `<div class="gearbar">${dead ? `<span class="g-dead">DESTROYED</span>` : ""}${parts.join("")}</div>`;
}

/** Card classes for the gear's state. */
export function gearCardClass(s, info) {
  return [
    isDestroyed(s, info.key) ? "destroyed" : "",
    (info.recharge && isUsed(s, info.key)) || (info.max != null && chargesLeft(s, info.key, info.max) <= 0) ? "spent" : "",
  ].filter(Boolean).join(" ");
}

/**
 * The sheet-wide strip: counts, Roll recharge, Full repair.
 * entries: every gear info on the sheet. lastRoll: text of the last roll.
 */
export function gearSummaryHTML(s, entries, editable, lastRoll = "") {
  const dead = entries.filter((e) => isDestroyed(s, e.key)).length;
  const usedRc = entries.filter((e) => e.recharge && isUsed(s, e.key)).length;
  const spent = entries.filter((e) => e.max != null && (Number(s.spent[e.key]) || 0) > 0).length;
  if (!dead && !usedRc && !spent && !lastRoll) return "";
  const bits = [dead ? `${dead} destroyed` : "", usedRc ? `${usedRc} recharging` : "", spent ? `${spent} with charges spent` : ""].filter(Boolean);
  return `<div class="gearsum">
    ${bits.length ? `<span class="gs-txt">${esc(bits.join(" · "))}</span>` : ""}
    ${editable && usedRc ? `<button class="g-btn g-main" data-gearall="roll" title="One d6 against every used Recharge ability">Roll recharge</button>` : ""}
    ${editable && (dead || usedRc || spent) ? `<button class="g-btn" data-gearall="repair" title="Repair destroyed gear, restore all charges, ready all Recharge abilities">Full repair</button>` : ""}
    ${lastRoll ? `<div class="gs-res">${esc(lastRoll)}</div>` : ""}
  </div>`;
}

/**
 * Wire the buttons made above. onAction(act, key, max) for one card; onAll("roll" | "repair") for the strip.
 * Full repair needs a second tap within 4 seconds (no pop-up dialogs in Owlbear).
 */
export function wireGear(root, { onAction, onAll }) {
  root.querySelectorAll("[data-gear]").forEach((b) => {
    b.onclick = () => onAction(b.dataset.gear, b.dataset.key, b.dataset.max ? Number(b.dataset.max) : null);
  });
  root.querySelectorAll("[data-gearall]").forEach((b) => {
    b.onclick = () => {
      if (b.dataset.gearall === "repair" && !b.dataset.armed) {
        b.dataset.armed = "1";
        const was = b.textContent;
        b.textContent = "Tap again to repair all";
        b.classList.add("armed");
        setTimeout(() => { delete b.dataset.armed; b.textContent = was; b.classList.remove("armed"); }, 4000);
        return;
      }
      onAll(b.dataset.gearall);
    };
  });
}
