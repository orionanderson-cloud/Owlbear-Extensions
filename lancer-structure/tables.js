// Structure damage and overheating tables. Pure data + logic, no Owlbear calls.
//
// Each table has a `structure` and a `stress` resolver. A resolver gets
//   { dice: [1..6], remaining, max, rng }
// where `remaining` is the Structure/Stress left after this point was marked,
// and returns { roll, title, text, sub? } (sub = extra roll the result asked for).
//
// To add a table (for example Maria's PC table): add an entry to TABLES with the same
// shape, then pick it for PCs in the panel's settings.

export const d6 = (rng = Math.random) => 1 + Math.floor(rng() * 6);

const lowest = (dice) => Math.min(...dice);
const ones = (dice) => dice.filter((d) => d === 1).length;

// ---------- Lancer core rules (p. 80-81): PCs and Ultras ----------
function coreStructure({ dice, remaining, rng }) {
  const low = lowest(dice);
  if (ones(dice) >= 2) {
    return { roll: low, title: "Crushing Hit", text: "Your mech is damaged beyond repair and is destroyed. You may still exit it as normal.", severity: 4 };
  }
  if (low === 1) {
    if (remaining >= 3) return { roll: 1, title: "Direct Hit", text: "Stunned until the end of your next turn.", severity: 3 };
    if (remaining === 2) return { roll: 1, title: "Direct Hit", text: "Must pass a Hull check or be destroyed. Even on a success, Stunned until the end of your next turn.", severity: 3 };
    return { roll: 1, title: "Direct Hit", text: "With 1 Structure left, your mech is destroyed.", severity: 4 };
  }
  if (low <= 4) {
    const s = d6(rng);
    const what = s <= 3
      ? "all weapons on one mount of your choice are destroyed (NPCs: one weapon)"
      : "a system of your choice is destroyed";
    return {
      roll: low, title: "System Trauma", severity: 2,
      text: `Parts of your mech are torn off. ${what[0].toUpperCase()}${what.slice(1)}. Limited items with no charges left aren't valid choices; with no valid choice it becomes the other result, and with no weapons or systems left it becomes a Direct Hit.`,
      sub: { label: "Trauma d6", value: s, note: s <= 3 ? "1–3: weapons" : "4–6: system" },
    };
  }
  return { roll: low, title: "Glancing Blow", text: "Emergency systems stabilize your mech, but it is Impaired until the end of your next turn.", severity: 1 };
}

function coreStress({ dice, remaining, rng }) {
  const low = lowest(dice);
  if (ones(dice) >= 2) {
    return { roll: low, title: "Irreversible Meltdown", text: "Your reactor goes critical. Your mech suffers a reactor meltdown at the end of your next turn.", severity: 4 };
  }
  if (low === 1) {
    if (remaining >= 3) return { roll: 1, title: "Meltdown", text: "Your mech becomes Exposed.", severity: 2 };
    if (remaining === 2) {
      const t = d6(rng);
      return {
        roll: 1, title: "Meltdown", severity: 3,
        text: `Pass an Engineering check or suffer a reactor meltdown at the end of ${t} of your turns (GM's 1d6). Retrying the check as a full action can prevent it. Exposed even on a success.`,
        sub: { label: "Turns d6", value: t, note: "if the check fails" },
      };
    }
    return { roll: 1, title: "Meltdown", text: "With 1 Stress left, your mech suffers a reactor meltdown at the end of your next turn.", severity: 4 };
  }
  if (low <= 4) return { roll: low, title: "Destabilized Power Plant", text: "Your mech becomes Exposed (double kinetic, explosive and energy damage) until the status is cleared.", severity: 2 };
  return { roll: low, title: "Emergency Shunt", text: "Cooling systems recover, but your mech is Impaired until the end of your next turn.", severity: 1 };
}

// ---------- NPCs Rebaked 1.2 (p. 8): NPCs with extra Structure/Stress that aren't Ultras ----------
function rebakeStructure({ dice }) {
  const low = lowest(dice);
  if (ones(dice) >= 2) return { roll: low, title: "Target Destroyed", text: "The NPC is destroyed.", severity: 4 };
  if (low === 1) {
    return { roll: 1, title: "Staggering Hit", severity: 3, text: "The NPC chooses: Stunned until the end of their next turn, or Impaired and Slowed for the rest of the scene. The second option can't be chosen again this scene." };
  }
  if (low <= 4) {
    return { roll: low, title: "System Failure", severity: 2, text: "Pass a Hull check or become Jammed until the end of their next turn; on a success, Impaired instead. An NPC that is already Impaired fails automatically." };
  }
  return { roll: low, title: "Glancing Blow", text: "Impaired until the end of their next turn.", severity: 1 };
}

function rebakeStress({ dice }) {
  const low = lowest(dice);
  if (ones(dice) >= 2) return { roll: low, title: "Meltdown", text: "The NPC suffers a reactor meltdown at the end of their next turn.", severity: 4 };
  if (low <= 4) return { roll: low, title: "Instability", text: "The NPC becomes Exposed as their reactor becomes unstable.", severity: 2 };
  return { roll: low, title: "Emergency Shunt", text: "Emergency safeties kick in: Impaired until the end of their next turn.", severity: 1 };
}

export const TABLES = {
  core: {
    id: "core", name: "Lancer core rules",
    structure: coreStructure, stress: coreStress,
  },
  rebake: {
    id: "rebake", name: "NPCs Rebaked",
    structure: rebakeStructure, stress: rebakeStress,
  },
  // Placeholder until Maria's homebrew PC table arrives: rolls on the core table and says so.
  maria: {
    id: "maria", name: "Maria's PC table (placeholder: core rules)", placeholder: true,
    structure: coreStructure, stress: coreStress,
  },
};

export const UNIT_LABEL = { pc: "PC", npc: "NPC", ultra: "Ultra" };
export const DEFAULT_TABLE_FOR = { pc: "maria", npc: "rebake", ultra: "core" };

export function tableFor(unit, settings) {
  const id = settings?.tables?.[unit] ?? DEFAULT_TABLE_FOR[unit] ?? "core";
  return TABLES[id] ?? TABLES.core;
}

/** What happens when Structure/Stress reaches 0 (no roll). */
export function finalOutcome(kind, unit, max) {
  if (kind === "structure") return { title: "Destroyed", text: "Structure 0: the mech is destroyed.", severity: 4 };
  // NPCs Rebaked: NPCs with 1 Stress don't overheat, they become Exposed instead.
  if (unit === "npc" && max <= 1) return { title: "Exposed", text: "1-Stress NPC: exceeding the Heat Cap makes it Exposed instead of an overheating check (NPCs Rebaked). It keeps its Stress.", severity: 2 };
  return { title: "Reactor Meltdown", text: "Stress 0: the reactor melts down and the mech is destroyed.", severity: 4 };
}

/**
 * Roll one check. dice = number of d6 (Structure/Stress damage marked, this one included).
 * twice = roll two sets (Ultra Legendary, Train); the GM then picks one.
 */
export function rollCheck({ kind, unit, remaining, max, dice, twice }, settings, rng = Math.random) {
  const table = tableFor(unit, settings);
  const n = Math.max(1, Math.min(10, Math.round(dice) || 1));
  const one = () => {
    const ds = Array.from({ length: n }, () => d6(rng));
    return { dice: ds, ...table[kind]({ dice: ds, remaining, max, rng }) };
  };
  const sets = twice ? [one(), one()] : [one()];
  return { table: table.id, tableName: table.name, placeholder: !!table.placeholder, sets };
}
