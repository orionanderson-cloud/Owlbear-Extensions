# Lancer Line of Sight (Owlbear Rodeo extension)

A line of sight checker for hex maps. Drag a line from one hex to another: both ends
snap to the nearest **hex corner**, and the line turns red where something blocks it.
If the line you drew is blocked but some other point of the same two hexes can still see,
that clear line is drawn dashed, so you can settle "any part of my space to any part of
theirs" at a glance.

It reads the grid from the scene (hex orientation, size and offset), so it lines up with
whatever grid you set in Owlbear. It works on hex grids (either orientation) and square grids.

## 1. Host it (same repo as the other two)

1. In your `Owlbear-Extensions` repo, upload the **contents** of this `lancer-los` folder into a
   folder called `lancer-los`, including `vendor/` and `.nojekyll`. Commit.
2. After a minute this should show JSON:
   `https://orionanderson-cloud.github.io/Owlbear-Extensions/lancer-los/manifest.json`
   If the upload nested it (`lancer-los/lancer-los/`), either move the files up one level or
   change the four URLs in `manifest.json` to the nested path.
3. In Owlbear: Profile > Extensions > Add Extension, paste that URL. In your room, open the
   Extensions menu and switch **Lancer Line of Sight** on.

## 2. Check a line (everyone)

- Pick the **Line of Sight** tool in the left toolbar (shortcut **L**).
- Drag from your mech to the target. The ends snap to hex corners.
  Hold **Alt** to snap to hex centres instead, or **Shift** for no snapping.
- The two hexes you're measuring between get a dashed outline, and a label shows the result
  and the range in hexes:
  - **✓ Line of sight**: the whole line is green.
  - **✗ This line is blocked · clear from another point**: red from the blocking point; a
    dashed green line shows a clear line between some other corner, edge midpoint or centre
    of the same two hexes.
  - **✗ No line of sight**: no point of the first hex can see any point of the second.
- The line stays after you let go so you can talk it over. Click anywhere or press **Esc** to clear it.
- Your line is shown to everyone in the room (labelled with your name). Untick
  **Show my lines to everyone** in the top-left popover to keep them to yourself.

## 3. Tell it what blocks

Blockers are saved in the scene, so set them up once per map. Anyone can mark hexes;
the right-click option and the settings are GM only.

- **Hexes:** in the Line of Sight tool, switch to **Mark blocking hexes** (players can too) and click hexes,
  or drag across several. Dragging from an empty hex marks; dragging from a marked hex unmarks.
  Marked hexes show as red tint whenever someone has the tool selected.
- **Drawings and props (GM):** right-click any shape, drawing, line or image > **Blocks line of sight**
  (right-click again to undo). Closed shapes block their whole area, open lines act as walls,
  and images block their bounding box.
- **Maps I paint:** they come with a `.los.json` file next to the PNG listing their blocking hexes
  (walls, bulkheads, pillars and H3+ objects; low cover, soft cover and targets are left unmarked).
  Select the map image, open the top-left popover and click **Import map blockers** (GM), then pick the file.
  It's placed relative to the map image, so it works wherever the map sits. Fix any hex by hand afterwards.
- **Fog walls:** Owlbear's own fog walls block too (you can turn this off in the popover).

Rules it follows:
- Touching the edge or corner of a blocking hex doesn't block. Passing through it does.
- A line squeezing exactly between two blocking hexes that touch is blocked (popover setting,
  on by default).
- The two hexes you're measuring between never block their own line, so you can check sight to
  a piece of terrain you've marked.
- Mechs and other tokens never block (as in Lancer).

## Files

- `manifest.json`: what Owlbear reads to install the extension
- `background.html/js`: the tool, its two modes, the right-click item, drawing and sharing lines
- `geometry.js`: grid maths, corner snapping and the blocking tests
- `action.html/js`, `style.css`: the top-left popover (help and GM settings)
- `shared.js`: keys shared by both
- `vendor/obr-sdk.js`: Owlbear Rodeo SDK 3.1.0 with its item builders, bundled so there's no build step
