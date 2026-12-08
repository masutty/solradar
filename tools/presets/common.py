"""Shared helpers for generate.py and verify.py: shots, reference points, multi-scale matching."""
import json
import re
from pathlib import Path

import cv2
import numpy as np

HERE = Path(__file__).resolve().parent
PRESETS_TS = HERE.parent.parent / "services" / "automation" / "presets.ts"
SHOTS = HERE / "shots"
REF_SIZE = (1920, 1009)
REF_NAME = "1920x1080"
MONITORS = ["1280x720", "1280x800", "1366x768", "1440x900", "1600x900", "1680x1050", "1920x1080"]
THRESHOLD = 0.85

SPOT_RE = re.compile(r"(\w+): \{ x: ([\d.]+), y: ([\d.]+)(?:, w: ([\d.]+), h: ([\d.]+))? \}")


def load_reference():
    return json.loads((HERE / "reference.json").read_text(encoding="utf-8"))


def shot_path(state, size):
    return SHOTS / state / f"{size[0]}x{size[1]}.png"


def read_shot(state, size, gray=False):
    path = shot_path(state, size)
    if not path.exists():
        return None
    return cv2.imread(str(path), cv2.IMREAD_GRAYSCALE if gray else cv2.IMREAD_COLOR)


def parse_reference_spots(text=None):
    """The spots of the 1920x1080 entry in presets.ts, as ordered {key: {x, y[, w, h]}} of raw strings."""
    text = text if text is not None else PRESETS_TS.read_text(encoding="utf-8")
    start = text.index(f'name: "{REF_NAME}"')
    end = min(i for i in (text.find("enterGame:", start), text.index("measured:", start)) if i >= 0)
    block = text[start:end]
    spots = {}
    for key, x, y, w, h in SPOT_RE.findall(block):
        spots[key] = {"x": x, "y": y, **({"w": w, "h": h} if w else {})}
    return spots


def to_px(spot, size):
    """A spot or area in percent as pixel floats of a client of this size."""
    out = {"x": float(spot["x"]) / 100 * size[0], "y": float(spot["y"]) / 100 * size[1]}
    if "w" in spot:
        out["w"] = float(spot["w"]) / 100 * size[0]
        out["h"] = float(spot["h"]) / 100 * size[1]
    return out


# Text that changes with the item or reflows at other sizes, and empty boxes or repeated slots that match anywhere, are found through
# a steady part of the UI next to them (1920x1009 pixels): the description frame line, the first slot with the panel edge,
# the search icon and frame corner, the "Items" label.
ANCHORS = {
    "SELECTED_INFO": (480, 560, 700, 577), "SLOT_NAME": (770, 385, 900, 425), "SLOT_CLICK": (770, 385, 900, 425),
    "SLOT_SECOND": (770, 385, 900, 425), "ITEMS_TAB": (1232, 290, 1312, 312), "SEARCH": (770, 314, 812, 350),
}
MAX_SHIFT = 10  # percent of the client a point may move from its 1920x1009 percent before the match is called wrong


def patch_box(key, px, size):
    """The reference pixels cut out around a point or area: a 50x30 box on a spot, the area plus 4 px on an area."""
    if key in ANCHORS:
        return ANCHORS[key]
    if "w" in px:
        x0, y0, x1, y1 = px["x"] - 4, px["y"] - 4, px["x"] + px["w"] + 4, px["y"] + px["h"] + 4
    else:
        x0, y0, x1, y1 = px["x"] - 25, px["y"] - 15, px["x"] + 25, px["y"] + 15
    return (max(0, int(round(x0))), max(0, int(round(y0))), min(size[0], int(round(x1))), min(size[1], int(round(y1))))


def _at(img, patch, s):
    tw, th = max(4, int(round(patch.shape[1] * s))), max(4, int(round(patch.shape[0] * s)))
    if tw >= img.shape[1] or th >= img.shape[0]:
        return None
    t = cv2.resize(patch, (tw, th), interpolation=cv2.INTER_AREA)
    _, score, _, loc = cv2.minMaxLoc(cv2.matchTemplate(img, t, cv2.TM_CCOEFF_NORMED))
    return (score, s, loc[0], loc[1])


def match(img, patch, scales=None):
    """Best (score, scale, x, y) of the patch in img. Coarse 0.40 to 1.10 by 0.025, then refine by 0.004. x, y is the top left."""
    coarse = [r for r in (_at(img, patch, s) for s in (scales if scales is not None else np.arange(0.40, 1.1001, 0.025))) if r]
    if not coarse:
        return None
    best = max(coarse)
    if scales is not None:
        return best
    fine = [r for r in (_at(img, patch, s) for s in np.arange(best[1] - 0.024, best[1] + 0.0241, 0.004)) if r]
    return max([best] + fine)


def map_spot(px, box, hit):
    """Map a reference pixel spot or area through a match: the box is the patch box, hit is match()'s result. Returns pixels."""
    _, s, mx, my = hit
    out = {"x": mx + (px["x"] - box[0]) * s, "y": my + (px["y"] - box[1]) * s}
    if "w" in px:
        out["w"], out["h"] = px["w"] * s, px["h"] * s
    return out


def pct(px, size):
    out = {"x": px["x"] / size[0] * 100, "y": px["y"] / size[1] * 100}
    if "w" in px:
        out["w"], out["h"] = px["w"] / size[0] * 100, px["h"] / size[1] * 100
    return {k: round(min(max(v, 0), 100), 2) for k, v in out.items()}


def locate(key, state, size, px_ref):
    """Find a reference point on the shot of this state and size. Returns (mapped pixels, score, color image) or an error string."""
    ref = read_shot(state, REF_SIZE, gray=True)
    img = read_shot(state, size)
    if ref is None:
        return f"no reference shot ({shot_path(state, REF_SIZE)})"
    if img is None:
        return "no shot"
    box = patch_box(key, px_ref, REF_SIZE)
    hit = match(cv2.cvtColor(img, cv2.COLOR_BGR2GRAY), ref[box[1]:box[3], box[0]:box[2]])
    if hit is None:
        return "patch does not fit in the shot"
    return map_spot(px_ref, box, hit), hit[0], img


def parse_presets(text=None):
    """Every preset in presets.ts as {name, client, spots} with float values."""
    text = text if text is not None else PRESETS_TS.read_text(encoding="utf-8")
    out = []
    for block in text.split('name: "')[1:]:
        end = min(i for i in (block.find("enterGame:"), block.find("measured:")) if i >= 0)
        w, h = re.search(r"client: \{ w: (\d+), h: (\d+)", block).groups()
        spots = {}
        for key, *vals in SPOT_RE.findall(block[:end]):
            spots[key] = {n: float(v) for n, v in zip("xywh", vals) if v}
        out.append({"name": block[:block.index('"')], "client": (int(w), int(h)), "spots": spots})
    return out
