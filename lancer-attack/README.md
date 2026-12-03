# Lancer Attack (Owlbear Rodeo extension)

A toolbar tool for Lancer attacks that works the same with a mouse or a finger:
**tap your mech, tap the target**, pick a weapon (or Invade, or a tech system), roll, and the
hit goes onto the target's Owl Trackers.

It reads the stats the other Lancer extensions already put on tokens:

- **PCs**: the Comp/Con build from **Lancer Pilot Import** (weapons with every profile, Grit, Tech Attack,
  Evasion, E-Defense, Armor, Size). Pilots on foot get their pilot weapons.
- **NPCs**: **NPCs Rebaked** stats for the token's class, tier, templates and taken optional systems, from
  the **Lancer NPC Sheets** data file and the choices saved on the token by the NPC sheet (or guessed from
  the name, like `Assault T2`). Core-book NPC numbers are never used.

Owl Trackers must be on in the room. Lancer Line of Sight and Lancer Auras are optional; see below.

## 1. Host it (same repo as the others)

1. The `lancer-attack` folder sits at the top of the `Owlbear-Extensions` repo, with `vendor/` and `.nojekyll`.
2. After GitHub Pages updates, this should show JSON:
   `https://orionanderson-cloud.github.io/Owlbear-Extensions/lancer-attack/manifest.json`
3. In Owlbear: Profile > Extensions > Add Extension, paste that URL. In your room, open the
   Extensions menu and switch **Lancer Attack** on.

## 2. Attack

1. Pick the **Lancer Attack** tool in the left toolbar (crosshair icon, shortcut **K**).
2. Tap your mech, then the target. If your mech is already selected when you pick the tool, the first tap is the target.
   Tap the attacker again to start over; **Esc** clears it.
3. The map shows both tokens' spaces (Size 2 is the 3-hex triangle, Size 3 the 7-hex flower, as in Lancer Auras),
   the line between them, the **range** (hexes between the nearest spaces) and **line of sight**
   (clear if any point of one space can see any point of the other, using the blockers marked with Lancer Line of Sight).
4. The dialog opens at the bottom of the screen on a phone, top right on a computer. It lists:
   - every weapon (each profile separately), with range, damage and warnings: out of range, no line of sight
     (not shown for Arcing or Seeking), not loaded, recharging, destroyed;
   - **Invade** (PC mechs: tech attack vs E-Defense, 2 heat on a hit) and NPC tech systems with an attack bonus;
   - **Improvised attack** and a **Custom attack** for anything else (any bonus, damage and defence).
5. Tap an option, set **Accuracy / Difficulty** with − and +, add **bonus damage** if you have any, and tap **Roll**.
   Accurate / Inaccurate and the NPC weapon's own accuracy are already counted; the target's **Soft cover** (+1 Difficulty)
   and **Hard cover** (+2) chips apply to ranged weapon attacks that aren't Seeking.
6. **Several targets** (Blast, Burst, Line, Cone and Custom attacks): pick the weapon, then tap more tokens on the map to add
   them; tap one again to remove it. Each target gets its own line, range and line of sight on the map, its own card with
   cover and status (tap ⚙ to open it), and its **own attack roll**. Damage is **rolled once** and dealt to every target hit;
   a crit target gets the higher of two damage rolls. Bonus damage is halved when there's more than one target.
7. The result shows the d20, accuracy dice, total vs Evasion (E-Defense for tech and Smart weapons), and the damage.
   Tap **Apply**. **Undo** puts every tracker back.

### What a hit does

- **Damage** (kinetic, explosive, energy): doubled if the target is **Exposed**, then reduced by **Armor** (not for AP
  weapons or **Shredded** targets), then halved (rounded up) for **Resistance**. What's left comes off **Overshield** first, then **HP**.
- **HP to 0**: damage wraps around. The target loses 1 **Structure** and the leftover damage comes off a fresh, full HP bar,
  so a big hit can take several Structure at once. At 0 Structure it's destroyed. The result and notification say how many
  Structure were lost (roll structure damage for each), and the room-wide `log` message carries `losses: [{ itemId, structureLost, stressLost }]`.
- **Heat**: added to the **Heat** bar. Heat past the cap wraps around the same way: each time it goes over, the target loses
  1 **Stress** and the excess carries into an empty bar, so a big spike can cost several Stress. Roll overheating for each.
  A 1-Stress NPC that overheats goes to 0 Stress and becomes **Exposed** instead (no overheating roll; the log's
  `losses` entry has `npcExposed: true`).
- **Burn**: added to the **Burn** counter.
- **Crits** (20+): PC weapons roll their damage dice twice and keep the higher. NPC damage is fixed, so an NPC crit
  only matters for the weapon's On Critical Hit text, which is shown.
- **Misses**: **Reliable** weapons still deal their Reliable damage.
- **The attacker**: self-heat (`Heat 2 (Self)`) and **Overkill** heat go on its Heat bar; a **Loading** weapon's orange checkbox
  is unticked (tick it again when you reload). **Limited** gear spends a charge and **Recharge** abilities are marked used,
  in the shared gear state (`ringbearer-gear/state`) that NPC Sheets and the mech sheet show too.
- Options that are **destroyed**, out of **charges** or waiting to **recharge** are greyed out with the reason, and Limited
  options show their charges left.

Everyone in the room sees a notification with the roll and the result. The top-left **Lancer Attack** popover keeps the
recent ones.

## Players

Players use the same tool on their own tablets and phones.

- **Who changes the tokens:** when a GM is in the room, a player's Apply is done by the GM's browser (players may not be
  allowed to change enemy tokens). With no GM there, the player's own browser does it.
- **Enemy defences:** a player's browser uses the NPC data file if they loaded it; if not, it asks the GM's browser.
  If the GM has hidden a token's stats from players (Owl Trackers' hide option), the player sees `?` instead of the
  numbers, but hit or miss is still worked out.
- If nobody can tell the defences (no data anywhere, or a token with no Lancer stats), the dialog asks you to call
  **Hit / Crit / Miss** yourself and lets you type the target's Armor.

## Limits

- Status effects other than Exposed, Shredded and Resistance (Lock On, Prone, Invisible…) aren't automatic: use the
  accuracy buttons.
- Weapon mods and talents that change damage aren't read; add them as bonus damage.
- NPC templates' stat changes (Ultra HP and so on) come from the token's trackers; Evasion, E-Defense and Armor come
  from the class's tier.

## Files

- `manifest.json`: what Owlbear reads to install the extension
- `background.html/js`: the tool, drawing the spaces and line, and applying players' hits on the GM's side
- `attack.html/js`: the attack dialog
- `action.html/js`: the top-left popover (help and recent attacks)
- `stats.js`: reading builds and NPC data, attack options, dice, damage through Armor/Overshield into Owl Trackers
- `space.js`: grid detection, Lancer Size footprints, range and line of sight between two spaces
- `geometry.js`: copy of Lancer Line of Sight's geometry; `hexmath.js`: copy of Lancer Auras' hex maths
- `apply.js`: writing results to tokens and the messages between players
- `gear-state.js`: the shared destroyed / Limited / Recharge state (same file as in the other Lancer extensions)
- `style.css`, `icon.svg`
- `vendor/obr-sdk.js`: Owlbear Rodeo SDK 3.1.0, bundled so there's no build step
