# Preset tools

These tools capture the game at each maximized window size and write `services/automation/presets.ts`.
Python 3 with cv2, numpy and PIL. Shots go to `shots/<state>/<w>x<h>.png` and review images to `review/`. Neither is committed.

## States

Capture each state once with `capture.ps1 -State <name>`:

1. `inventory`: inventory open, Items tab, one item selected, search box visible.
2. `buffsOpen`: game screen with the buff bar open and at least two buffs.
3. `buffsClosed`: game screen with the buff bar closed (the + button visible).
4. `menu`: the Roblox menu with the Play button.
5. `inGame`: in the game, inventory closed, Roll and Auto roll buttons visible.

## Order

1. Maximize Roblox, run `capture.ps1 -Offsets`, and put the number in `reference.json` as `offset`.
2. Capture the 5 states with `capture.ps1 -State <name>`. Each run captures the maximized size and the 7 preset sizes.
3. Fill `enterGame` in `reference.json` (points read from `shots/menu/1920x1009.png` and `shots/inGame/1920x1009.png`).
   Each point names the anchor it is mapped through (`"anchor"`, a key of `ANCHORS` in `common.py`). Put the point on a thick stroke:
   the pixel and its 8 neighbors must keep the color at every size.
4. `python tools/presets/generate.py`. It fails without writing if any shot is missing, or if any anchor:
   - scores below 0.85,
   - is not unique (a second peak within 0.05),
   - is more than 0.5 % of the client from where its group rule puts it (`GROUPS` in `common.py`),
   - has a scale more than 5 % from the scale its group rule expects.

   It also fails if an enterGame pixel, or a pixel next to it, is more than 30 per channel from the 1920 color.
5. Look at `review/sheet.png` (a labeled crop around every point, one row per size) and `review/<w>x<h>.png` (all 5 states with their points). Then run `python tools/presets/verify.py`.

## Anchors

Each point is mapped through an anchor: a steady, unique part of the UI around it, matched on a blurred channel at many scales.
Each anchor belongs to a group with a layout rule, fitted on the shots: the inventory is centered and scales with the width,
the buff bar is fixed to the bottom-right corner and scales with the height, the roll buttons are bottom-centered,
the left buttons are fixed to the left edge, and the menu buttons are placed in percent of the client.
A match that is not where the rule expects it fails the run.

The 1920x1080 preset is the reference and is not measured again: generate.py keeps its spots from `presets.ts`.

## Go-ahead rule

`capture.ps1` resizes the live Roblox window. Run it only after the user says so, each session.
It never clicks, presses keys, moves the mouse or takes focus, and it puts the window back when it ends.
`-Offsets` only reads.
