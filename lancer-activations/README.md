# Lancer Activations (Owlbear Rodeo extension)

A Lancer-style activation tracker. There's no initiative roll: PCs and enemies take turns
one at a time, alternating sides, until everyone has used their activations, then the round ends.

- **Two lists, PCs and Enemies.** Each character shows its activations as dots: filled = still to
  use this round, hollow = used. Spent characters are greyed out.
- **Start** begins a character's turn and uses one activation. **End turn** finishes it.
  Starting someone else while a turn is running ends that turn first.
- **↶ (undo)** gives one activation back, for a turn started by mistake. On the character whose turn
  is running it also cancels the turn.
- **Next: PCs / Next: Enemies** shows which side is up. Sides alternate; if one side has nobody left,
  the other side keeps going. PCs go first each round. The GM can click the badge to let enemies go
  first, until the first turn of the round ends.
- **Next round** (or the "Start round N" button when everyone has acted) gives everyone their
  activations back. The extension's icon shows the round number (R2, R3...).

## Activations per round

New entries get 1 activation, except:

- NPCs with the **Ultra** template (from NPC Sheets, or "Ultra" in the token name): 2, or 3 if there
  are 5 or more PCs in the list when it's added.
- **Contract Killer** and **Train** (Enhanced Combat): 2.

Click the pencil to change any of it: **− / +** turns per round, **Spend** (use an activation
without a turn, e.g. Stunned), **⇄** move between PCs and Enemies, **✕** remove.

## How sides are guessed

- Tokens set up by **Lancer Pilot Import** go to PCs.
- Tokens set up by **NPC Sheets** go to Enemies.
- Otherwise, tokens a player placed go to PCs and tokens the GM placed go to Enemies. Use ⇄ to fix any.

## Owl Trackers

The GM's browser keeps each token's **Can Act** checkbox (cyan) in step with the tracker: ticked while
it has activations left this round, unticked when it starts its last turn, and ticked again when it
gets an activation back (undo, +1, next round). With Owl Trackers Auto-hide the cyan check shows on the
map only on tokens that can still act. Taking a token off the list unticks it. A checkbox still called
"Activation" (the old name) is renamed "Can Act" automatically. You can switch this off in the pencil settings.

When a turn starts, the token's **Overwatch** and pink **reaction** checkboxes can be unticked (given back):

- In round 1, nothing comes back.
- From round 2, Overwatch and reactions come back on a character's first activation of the round only.
- NPCs with the **Ultra** template get Overwatch back on every activation, even in round 1. Their other
  reactions follow the two rules above.

Switch this off in the pencil settings if you'd rather do it by hand.

## Conditions at the end of a turn

Conditions are marked with the **Marked!** extension. When a turn ends (End turn, or starting someone
else's turn while one is running), whoever ended it gets a small dialog listing the Marked! labels on
that token, with a checkbox each:

- Every label starts ticked, including custom ones you make in Marked!. **Done** takes the ticked
  labels off. Unticked labels stay on, and you won't be asked about them on that token again until the
  label is taken off and put back. **Not now** (or Esc) changes nothing and asks again next turn.
- **Lock On, Hidden, Invisible, Grappled, Exposed** and **Prone** are never offered, since they very
  rarely end with the turn. Edit that list in the pencil settings.
- No labels to offer on the token, no dialog. Undo, Next round and taking a token off the list don't
  count as a turn ending.
- Switch it off in the pencil settings. Owl Trackers counters (Burn, Overshield...) aren't touched.

The fight is saved in the scene, so every map keeps its own list and round. Deleted tokens drop off
the list by themselves.

## Who can do what

- **GM:** everything, including adding, editing and the next round.
- **Players:** see the list (hidden tokens aren't shown) and can Start, End and undo PC turns.

## Adding characters

GM only: select tokens and click **Add selected tokens**, click **Add all characters** (every token on
the Character layer), or right-click tokens > **Add to Activations**.

## Install

1. The `lancer-activations` folder sits in the `Owlbear-Extensions` repo next to the other extensions,
   with `vendor/` and `.nojekyll`.
2. After GitHub Pages updates, this shows JSON:
   `https://orionanderson-cloud.github.io/Owlbear-Extensions/lancer-activations/manifest.json`
3. In Owlbear: Profile > Extensions > Add Extension, paste that URL, then switch **Lancer Activations**
   on in your room.
