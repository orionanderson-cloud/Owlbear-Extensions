# Lancer Pilot Import (Owlbear Rodeo extension)

Imports pilots and mechs from **Comp/Con** and puts them on tokens:

- **Owl Trackers** values. Always on the map: HP (green bar), Heat (red bar), Structure (green counter), Stress (red counter).
  Shown only when positive/ticked (needs the Owl Trackers Auto-hide extension): Overshield (blue), Burn (purple),
  Overwatch (yellow checkbox), Can Act (cyan checkbox, ticked by Lancer Activations while the mech has activations left). Never on the map: Overcharge (pink counter of times overcharged, 0 to 3; the Mech sheet shows the next cost:
  1 heat, 1d3, 1d6, 1d6+4; set it back to 0 after a rest) and a checkbox per Loading weapon (orange).
  A pilot on foot gets HP, Overshield, Burn, Overwatch and Can Act.
- A **Mech sheet** (right-click the token): stats, frame traits, core system, weapons with damage/range/tags,
  systems, talents, core bonuses, skill triggers and pilot gear, with the rules text. Trackers can be changed from the sheet.

- **Destroyed gear, Limited charges and Recharge** on the Mech sheet: every weapon and system has a **Destroy** /
  **Repair** button (not Indestructible ones), **Limited** gear shows its charges as dots with **Use charge** and **+**
  (mech gear gets the +1 per 2 ENG bonus; pilot gear doesn't), and **Recharge N+** gear has a Ready/Used button.
  The strip at the top of the sheet has **Roll recharge** (one d6 against every used ability) and **Full repair**
  (tap twice: repairs everything, restores charges, readies Recharge). Anyone in the room can use these, like the trackers.
  Saved on the token at `ringbearer-gear/state`, shared with Lancer NPC Sheets, Lancer Attack and the Structure & Stress roller.
  Limited gear whose count is a roll (Prototype Weapon's "Limited 2d6") shows no charges unless Comp/Con's export gives a count.

Owl Trackers must be installed and on in the room.

## 1. Host it (same repo as the other extensions)

1. In your `Owlbear-Extensions` repo, upload this whole `lancer-pilot-import` folder, including
   `vendor/`, `data/` and `.nojekyll`. Commit.
2. After a minute this should show JSON:
   `https://orionanderson-cloud.github.io/Owlbear-Extensions/lancer-pilot-import/manifest.json`
   If GitHub nested the folder (`lancer-pilot-import/lancer-pilot-import/`), change the four URLs in
   `manifest.json` to match, like you did for NPC Sheets.
3. In Owlbear: Profile > Extensions > Add Extension, paste that URL. In your room, open the
   Extensions menu and switch **Lancer Pilot Import** on.

## 2. Load pilots

Open **Lancer Pilot Import** (top-left) and either:

- **Load Comp/Con files**: in Comp/Con, open the pilot, choose *Export* > *Save as JSON*. You can pick several files at once.
- **Share code**: paste the pilot's Comp/Con share code (dashes and spaces are fine) and click Fetch.
  If Comp/Con can't be reached from Owlbear, use the JSON file instead.

Pilots are kept in that browser, so you load them again only when the build changes.

## 3. Put them on tokens

- Select tokens and click **Apply to selected tokens by name**, or right-click them and choose **Apply Comp/Con build**.
  - A token named after a **mech** (`Peer Review`) gets that mech.
  - A token named after a **callsign** or pilot name (`Reviewer 2`) gets the pilot's active (starred) mech in Comp/Con.
  - Add `pilot` or `on foot` to the name (`Reviewer 2 pilot`) for the pilot on foot.
  - Trailing numbers and anything in brackets are ignored. The token's label counts too.
- Or pick a mech in a pilot's dropdown and **Apply to selected** to give it to any selected token.

**Starting values**: *Full* (default) sets HP and Repairs full, Heat 0, Structure and Stress full, Core Power ready,
and repairs all gear, restores Limited charges and readies Recharge.
*Keep the token's current values* keeps damage already marked. *Comp/Con's current values* uses what Comp/Con saved (including which weapons and systems are destroyed).

**After a level-up or a new loadout**: load the new export, then **Update every token from these pilots**.
Every token in the scene with that pilot gets the new build; its current HP, Heat and so on are kept.

**Loading weapons** each get a checkbox tracker named after the weapon, ticked (loaded), never shown on the map.
Two of the same weapon become `Cyclone Pulse Rifle` and `Cyclone Pulse Rifle 2`. Switching the token to another mech removes the old ones.

Trackers with other names (anything you added yourself) are left alone. Re-importing removes trackers older versions
of this extension made (Repairs, Core Power, Armor, Evasion, E-Def, Speed). Armor, Evasion, E-Def, Speed,
Repairs and the rest are on the Mech sheet. Owl Trackers allows 12 per token; the importer says if any didn't fit.

## Players

Anyone in the room can open a token's Mech sheet and change its trackers. Players can load their own
exports and apply them too. "Players see stats" works like CSV Stat Import (shown by default).

## How the numbers are worked out

Comp/Con v3 exports carry every item's data (including LCP content) but usually not finished stats, so the
importer calculates them: frame stats + Grit + HULL/AGI/SYS/ENG + bonuses from talents, core bonuses, frame
traits, systems and mods (e.g. Personalizations +2 HP). If an export does have Comp/Con's own stats, those win.

Comp/Con v2 exports only carry item ids. Core book items are looked up in `data/lancer-core.json`; LCP items
in a v2 export get a name but no rules text or bonuses, and an LCP frame there has no stats. Re-export from Comp/Con v3 to fix.

## Files

- `manifest.json`: what Owlbear reads to install the extension
- `action.html/js`: the top-left popover (load pilots, apply)
- `background.html/js`: right-click menu items
- `sheet.html/js`: the mech sheet
- `pilot.js`: reads Comp/Con exports, works out stats, fetches share codes
- `common.js`, `style.css`: shared code (token matching, Owl Trackers) and styles
- `gear-state.js`: destroyed / Limited / Recharge state on the token, shared with the other Lancer extensions (same file in each)
- `data/lancer-core.json`: core book data from massif-press/lancer-data (GPL-3.0), stats and rules text only
- `tools/build_core_data.py`: rebuilds that file from lancer-data
- `vendor/obr-sdk.js`: Owlbear Rodeo SDK 3.1.0, bundled so there's no build step
