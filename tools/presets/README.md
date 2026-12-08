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
4. `python tools/presets/generate.py`. It fails without writing if any shot is missing or any score is below 0.85.
5. Look at `review/<w>x<h>.png`, then run `python tools/presets/verify.py`.

The 1920x1080 preset is the reference and is not measured again: generate.py keeps its spots from `presets.ts`.

## Go-ahead rule

`capture.ps1` resizes the live Roblox window. Run it only after the user says so, each session.
It never clicks, presses keys, moves the mouse or takes focus, and it puts the window back when it ends.
`-Offsets` only reads.
