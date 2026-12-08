"""Checks presets.ts against the shots in tools/presets/shots. Exits non-zero on any failure.

For each preset and each existing shot of its client size:
  - every patch is found within 1 % of the client of the preset point
  - the 1920 buff tile, rescaled by the preset tile height, scores at least 0.85 in buffsOpen
"""
import argparse
import sys

import cv2
from common import *


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--presets", type=Path, default=PRESETS_TS, help="file to check, default presets.ts")
    args = ap.parse_args()
    ref = load_reference()
    ref_spots = parse_reference_spots()
    failures, checked = [], 0
    for preset in parse_presets(args.presets.read_text(encoding="utf-8")):
        size, name = preset["client"], preset["name"]
        if name == REF_NAME:
            continue
        for key, spot in preset["spots"].items():
            state = ref["states"][key]
            res = locate(key, state, size, to_px(ref_spots[key], REF_SIZE))
            if res == "no shot":
                continue
            if isinstance(res, str):
                failures.append(f"{name} {key}: {res}")
                continue
            checked += 1
            got = pct(res[0], size)
            dx, dy = abs(got["x"] - spot["x"]), abs(got["y"] - spot["y"])
            if not (res[1] >= THRESHOLD and dx <= 1 and dy <= 1):
                failures.append(f"{name} {key}: score {res[1]:.2f}, off by {dx:.2f}% x {dy:.2f}% y")
        ref_tile, shot = read_shot("buffsOpen", REF_SIZE, gray=True), read_shot("buffsOpen", size, gray=True)
        if ref_tile is not None and shot is not None and "BUFF_FIRST" in preset["spots"]:
            tile = to_px(ref_spots["BUFF_FIRST"], REF_SIZE)
            scale = preset["spots"]["BUFF_FIRST"]["h"] / 100 * size[1] / tile["h"]
            x, y, w, h = (int(round(tile[k])) for k in "xywh")
            hit = match(shot, ref_tile[y:y + h, x:x + w], scales=[scale])
            checked += 1
            if hit is None or not hit[0] >= THRESHOLD:
                failures.append(f"{name} buff tile at scale {scale:.3f}: score {hit[0] if hit else 0:.2f}")
    print(f"checked {checked}, failed {len(failures)}")
    for f in failures:
        print("  " + f)
    sys.exit(1 if failures else 0)


if __name__ == "__main__":
    main()
