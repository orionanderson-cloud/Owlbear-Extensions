# Lancer Auras (Owlbear Rodeo extension)

Hex auras pinned to tokens. They move with the token and measure the Lancer way: from the hexes
the token actually occupies, not from its centre.

- **Size ½ and 1:** the hex under the token.
- **Size 2:** the 3 hexes that meet at the hex corner nearest the token's centre. There's no stored
  orientation: drop the token on any 3-hex intersection and that's its space, pointing up or down.
- **Size 3:** its hex plus the 6 around it (7). **Size 4:** the Size 2 triangle plus all its neighbours (12).
- An aura of range N shades every hex within N of any occupied hex. So a Range 2 aura on Size 2 is 6 hexes across.

Size is guessed from how wide the token is on the map (a 2×2 token is Size 2). You can set it per token.
Needs a hex grid (either orientation); it reads the grid from the scene.

## 1. Host it (same repo as the others)

The zip holds the files with no folder around them, so Windows "Extract All" can't double-nest them.

1. In your `Owlbear-Extensions` repo, create a folder called `lancer-auras` and upload everything
   from the zip into it, including `vendor/` and `.nojekyll`. Commit.
2. After a minute this should show JSON:
   `https://orionanderson-cloud.github.io/Owlbear-Extensions/lancer-auras/manifest.json`
3. In Owlbear: Profile > Extensions > Add Extension, paste that URL. In your room, open the
   Extensions menu and switch **Lancer Auras** on.

## 2. Add an aura

- Select a token and open **Lancer Auras** from the top-left, or right-click the token > **Auras**.
- **+ Add aura**, then set its name, range, colour, style and opacity. Styles:
  - **Filled**, **Outline**, **Dashed outline**: plain hex areas.
  - **Bubble (force field)**: a glassy sphere look, with a bright rim glowing inward and a highlight streak.
  - **Smoke / dust cloud**: a haze that thickens toward the middle, soft drifting puffs and dust specks, with
    a faint dashed line on the true edge (the puffs spill a little past it). Grey and tan swatches suit smoke and dust.
  Opacity sets how strong the body of the effect is.
- GM: tick **GM only** to hide an aura from players (you still see it faded).
- **Size:** leave on Auto or pick ½, 1, 2, 3, 4. For Size 2+ a faint dashed outline shows which hexes
  the token occupies (untick **Outline occupied hexes** to hide it).
- Select several tokens to copy the first one's auras to the rest (handy for a squad of the same NPC).

Players can add auras to their own tokens. The auras are drawn by whoever created the token if
they're in the room, otherwise by the GM, so each one is only drawn once.

## Files

- `manifest.json`: what Owlbear reads to install it
- `background.html/js`: works out footprints and keeps the aura shapes attached to tokens
- `styles.js`: how each aura style is drawn (bubble and smoke are built from several layered shapes)
- `hexmath.js`: grid maths, Lancer footprints by Size, aura areas and outlines
- `action.html/js`, `style.css`: the popover for editing a token's auras
- `shared.js`: keys and defaults
- `vendor/obr-sdk.js`: Owlbear Rodeo SDK 3.1.0, bundled so there's no build step
