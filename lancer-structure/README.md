# Lancer Structure & Stress (Owlbear Rodeo extension)

Rolls Lancer **Structure damage** and **Overheating** checks. It watches every token's Owl Trackers
**Structure** and **Stress** counters, and each point lost queues one check in the panel. So it works with
Lancer Attack, with hand edits, and with anything else that lowers them.

- **One check per point.** Damage past 0 HP and heat past the cap wrap around at this table, so one hit can
  cost several Structure or Stress. Each point gets its own check, rolled with the Structure/Stress left after
  that point. Dice = Structure (or Stress) damage marked so far, this one included; the lowest die counts.
- **Undo-safe.** If Structure/Stress goes back up (Lancer Attack's Undo, a repair, a fix by hand), that many
  unrolled checks for the token are taken off the list, newest first.
- **At 0** there's nothing to roll: the result is posted straight away (Structure 0: destroyed; Stress 0:
  reactor meltdown; a 1-Stress NPC goes to 0 Stress and becomes Exposed, with no overheating check).
- **Lancer Attack** labels its checks with the hit that caused them. It never adds checks by itself, so
  nothing is queued twice.

## Tables by unit type

| Unit | Default table |
| --- | --- |
| NPCs (not Ultra) | **NPCs Rebaked** tables (Lancer NPCs Rebaked 1.2, p. 8) |
| Ultras | **Lancer core rules** (p. 80-81). Legendary: rolls twice and the GM picks a result. |
| PCs | **Maria's PC table** for Structure (homebrew: softer Direct Hits, a Hull check on Crushing Hit); core rules for Overheating |

The GM can change which table each unit type uses in the panel's ⚙ settings. The Train (Enhanced Combat)
also rolls twice.

To add another table, add an entry to `TABLES` in `tables.js`. Each table has a `structure` and a
`stress` function that gets the dice and the Structure/Stress left and returns a title and text.

## How it tells PCs, NPCs and Ultras apart

1. If the token is on **Lancer Activations**' list, its side there (PCs / Enemies) wins.
2. Otherwise tokens set up by **Lancer Pilot Import** are PCs and tokens set up by **NPC Sheets** are NPCs.
3. Otherwise tokens a player placed are PCs, and the GM's are NPCs.
4. NPCs with the **Ultra** template (NPC Sheets), or "Ultra" in the token name, are Ultras.

The GM can tap the PC / NPC / Ultra chip on a check to change it before rolling, change the number of dice
with − / +, and switch Roll twice on or off.

## The panel

- **To roll:** each check, with a big **Roll** button. Ultras show both rolls and the GM taps
  **Use this one**. **Skip** drops a check without rolling.
- **Results:** the latest results, newest first, with the dice (lowest highlighted, double 1s in red) and the
  sub-rolls the result asks for (System Trauma's d6, Meltdown's turn count).
- **System Trauma** (and Maria's Direct Hits that include it) shows the token's weapons or systems that can still be lost: tap the
  weapons on one mount (grouped by mount for PCs) or the system, and they're marked destroyed on the token,
  so NPC Sheets and the mech sheet show them as destroyed (`gear-state.js`, shared with those extensions).
  Destroyed gear and Limited gear with no charges left aren't offered; if nothing of that kind is left it
  offers the other kind, and with nothing at all it says the result becomes a Direct Hit. NPC loadouts come
  from NPC Sheets (its data has to be loaded in that browser); PC loadouts from Lancer Pilot Import.
- The icon's badge counts checks waiting to be rolled. Everyone gets a notification when a check comes in and
  when it's rolled. Players don't see checks or notifications for hidden tokens.

## Who can do what

- **GM:** roll anything, pick Ultra results, skip, change tables and settings.
- **Players:** roll checks for PCs, and watch the rest.

## Settings (GM, ⚙)

- Table for PCs, NPCs and Ultras.
- **Roll by itself:** never (default), NPCs and Ultras, or everyone. Ultras still wait for the GM's pick.
- **Open this panel for the GM** when a check comes in (on by default).

## How it works

One browser watches the tokens: the first GM in the room (or the first player if there's no GM). It keeps the
last Structure/Stress it saw per token in the scene, so a GM who reloads picks up where it left off. Checks and
results are saved in the scene, so every map keeps its own list.

## Install

1. The `lancer-structure` folder sits in the `Owlbear-Extensions` repo next to the other extensions, with
   `vendor/` and `.nojekyll`.
2. After GitHub Pages updates, this shows JSON:
   `https://orionanderson-cloud.github.io/Owlbear-Extensions/lancer-structure/manifest.json`
3. In Owlbear: Profile > Extensions > Add Extension, paste that URL, then switch **Lancer Structure & Stress**
   on in your room.
