# Owl Trackers Auto-hide (Owlbear Rodeo extension)

Lets chosen **Owl Trackers** show on a token only while they matter. A tracker on the watch list
is drawn on the map while it's above 0 (or ticked, for checkboxes) and disappears again at 0.
It's still in the token's Owl Trackers menu the whole time, so you can type a number into it.

Default watch list: **Overshield, Burn, Overwatch, Activation**. (Lock On is tracked with Marked!, not Owl Trackers.) Owl Trackers must be installed and on in the room.

## 1. Host it on GitHub Pages

Upload this folder to your `Owlbear-Extensions` repo as `owl-trackers-autohide/`,
**including the `vendor` folder** and `.nojekyll`. Check that this opens and shows JSON:

    https://orionanderson-cloud.github.io/Owlbear-Extensions/owl-trackers-autohide/manifest.json

If it ends up nested (`owl-trackers-autohide/owl-trackers-autohide/`), either move the files up
or change the four URLs in `manifest.json` to match.

## 2. Install it

Owlbear **Profile > Extensions > Add Extension**, paste the manifest URL, then switch
**Owl Trackers Auto-hide** on in the room's Extensions menu.

## 3. Use it

1. Click the eye icon in the top-left toolbar (GM).
2. Edit the list, one tracker name per line, and click **Save**. Or click names under
   "Tracker names on tokens in this scene" to add or remove them, then **Save**.
   Upper/lower case, spaces and dashes are ignored ("Lock-On" = "lock on").
3. Give a token a tracker with that name (Owl Trackers' menu, CSV Stat Import, or a pilot importer).
   It hides while 0 and appears as soon as it's not.

Notes:
- The list is saved in the room, so every map in the room uses it. Players can see it but not change it.
- "On in this room" off stops the automatic changes; trackers stay however they were last left.
- For watched trackers this overrides Owl Trackers' own "show on map" switch. Take a name off
  the list if you want to control that tracker by hand again.
- The GM's browser updates every token. If the GM isn't connected, a player's browser still
  updates tokens that player added.
- Tokens can also carry their own watch list in `item.metadata["ringbearer-autohide/names"]`
  (an array of tracker names). CSV Stat Import, Lancer NPC Sheets and the pilot importer use this
  for trackers whose names vary, like NPC reaction checkboxes. Those names are watched on that token only.
- Works with bubbles, counters, bars (hidden when the current value is 0) and checkboxes.

## Files

- `manifest.json`: what Owlbear reads to install the extension
- `action.html` / `action.js`: the settings popover
- `background.html` / `background.js`: watches tokens and flips `showOnMap`
- `rules.js`: the show/hide rule (Owl Trackers data: `item.metadata["com.owl-trackers/trackers"]`)
- `vendor/obr-sdk.js`: the Owlbear Rodeo SDK 3.1.0, bundled so there's no build step
