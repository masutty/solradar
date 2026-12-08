"""Shared helpers for generate.py and verify.py: shots, reference points, anchors and their layout rules, multi-scale matching."""
import json
import re
from functools import lru_cache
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
    if len(spots) != 17 or set(spots) != set(load_reference()["states"]):
        raise SystemExit(f"presets.ts has {len(spots)} reference spots, expected the 17 keys of reference.json states")
    return spots


def to_px(spot, size):
    """A spot or area in percent as pixel floats of a client of this size."""
    out = {"x": float(spot["x"]) / 100 * size[0], "y": float(spot["y"]) / 100 * size[1]}
    if "w" in spot:
        out["w"] = float(spot["w"]) / 100 * size[0]
        out["h"] = float(spot["h"]) / 100 * size[1]
    return out


STATES = ["inventory", "buffsOpen", "buffsClosed", "menu", "inGame"]
# A second peak this close to the best (after suppressing the best match area) means the anchor is not unique.
PEAK_MARGIN = 0.05
PITCH_TOLERANCE = 0.10
# Matching runs on a blurred channel, so a patch scaled down by cv2 and the same UI drawn smaller by the game look alike.
BLUR = 1.5

# How the game moves and scales each part of the UI with the client size (w, h). Fitted on the shots of the 7 sizes.
# scale(w, h) is the expected UI scale. pin(w, h, s, x, y) is where the 1920x1009 pixel (x, y) of the group lands at matched scale s.
GROUPS = {
    # Centered panel: scale w/1920, the offset from the client center scales with it.
    "inventory": (lambda w, h: w / 1920, lambda w, h, s, x, y: (w / 2 + (x - 960) * w / 1920, h / 2 + (y - 504.5) * w / 1920)),
    # Bottom-right corner: the distances from the right and bottom edges scale with s. s follows the height.
    "buffs": (lambda w, h: (h + 56) / 1065, lambda w, h, s, x, y: (w - (1920 - x) * s, h - (1009 - y) * s)),
    # Bottom-centered row at 95 % of the height: offsets from the center and from that line scale with s.
    "roll": (lambda w, h: 0.52 + 0.48 * w / 1920, lambda w, h, s, x, y: (w / 2 + (x - 960) * s, 0.95 * h - (0.95 * 1009 - y) * s)),
    # Left button column: a fixed distance from the left edge, vertically centered, scale w/1920 but at least 0.72.
    "leftMenu": (lambda w, h: max(0.72, w / 1920), lambda w, h, s, x, y: (x, h / 2 + (y - 504.5) * s)),
    # Menu buttons are placed and stretched in percent of the client. Their corners and text scale with the height.
    "menu": (lambda w, h: (h + 56) / 1065, lambda w, h, s, x, y: (x / 1920 * w, y / 1009 * h)),
}
# Percent of the client (x, y) the matched pin may be from the group's expected pin. Largest seen on the shots is 0.2 %.
PIN_LIMIT = (0.5, 0.5)
# Fraction the matched scale may be from the group's expected scale. Largest seen on the shots is 3 %.
SCALE_LIMIT = 0.05

# Steady, unique parts of the UI that points are mapped through: state, group, box (1920x1009 pixels), pin (fraction of the box
# that the group rule places), channel. "white" is the darkest of B, G, R: it keeps the white strokes of the see-through roll and
# menu buttons and drops the colored, animated background behind them.
ANCHORS = {
    # The inventory title bar with the Gears and Items tabs and the search box. One tab alone looks like the other.
    "header": ("inventory", "inventory", (520, 240, 1440, 345), (0.5, 0.5), "gray"),
    # The item grid corner with the first slots. One slot alone looks like the others.
    "grid": ("inventory", "inventory", (590, 315, 1000, 500), (0.5, 0.5), "gray"),
    # The selected item preview with the amount box and the Use button. The description text changes with the item.
    "details": ("inventory", "inventory", (470, 280, 700, 600), (0.5, 0.5), "gray"),
    # The open buff bar from its "-" button to the right edge.
    "buffBar": ("buffsOpen", "buffs", (1160, 940, 1920, 1009), (1, 1), "gray"),
    # The closed buff bar from its "+" button to the right edge.
    "buffClosed": ("buffsClosed", "buffs", (1490, 955, 1920, 1009), (1, 1), "gray"),
    # The Roll button frame and text, without the roll counter under it.
    "roll": ("inGame", "roll", (852, 893, 1067, 933), (0.5, 1), "white"),
    # The Roll text alone, for the pixel check on its strokes.
    "rollText": ("inGame", "roll", (926, 906, 996, 936), (0.5, 0.5), "white"),
    # The Auto roll button frame and text.
    "autoRoll": ("inGame", "roll", (680, 895, 835, 950), (0.5, 1), "white"),
    # The 6 buttons of the left column.
    "leftMenu": ("inGame", "leftMenu", (4, 340, 64, 640), (0, 0.5), "white"),
    # The Play text, centered in the button.
    "playText": ("menu", "menu", (205, 905, 325, 985), (0.5, 0.5), "gray"),
    # The left corners and edge of the Play button.
    "playLeft": ("menu", "menu", (40, 885, 130, 980), (0, 0), "gray"),
}
KEY_ANCHOR = {
    "INVENTORY_TITLE": "header", "ITEMS_TAB": "header", "SEARCH": "header", "SLOT_CLICK": "grid", "SLOT_NAME": "grid", "SLOT_SECOND": "grid",
    "SELECTED_INFO": "details", "AMOUNT_CLICK": "details", "AMOUNT_AREA": "details", "USE": "details",
    "BUFF_BAR": "buffBar", "BUFF_FIRST": "buffBar", "BUFF_SECOND": "buffBar", "BUFF_PLUS_AREA": "buffClosed",
    "INVENTORY_BUTTON": "leftMenu", "ROLL_AREA": "roll", "AUTO_ROLL_AREA": "autoRoll",
}


@lru_cache(maxsize=None)
def feature(state, size, channel):
    """The blurred gray or white channel of a shot, or None without a shot."""
    img = read_shot(state, size)
    if img is None:
        return None
    one = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY) if channel == "gray" else img.min(axis=2)
    return cv2.GaussianBlur(one, (0, 0), BLUR)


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


def second_peak(img, patch, hit):
    """The best score left after the area of the best match is cleared."""
    _, s, x, y = hit
    t = cv2.resize(patch, (max(4, int(round(patch.shape[1] * s))), max(4, int(round(patch.shape[0] * s)))), interpolation=cv2.INTER_AREA)
    r = cv2.matchTemplate(img, t, cv2.TM_CCOEFF_NORMED)
    th, tw = t.shape[:2]
    r[max(0, y - th // 2):y + th // 2 + 1, max(0, x - tw // 2):x + tw // 2 + 1] = -1
    return float(r.max())


@lru_cache(maxsize=None)
def locate_anchor(name, size):
    """Match an anchor on the shot of its state at this size and check it against its group rule.
    Returns (hit, problems, pin offset) with hit = (score, scale, x, y) and the pin offset from the rule in percent (x, y),
    or an error string."""
    state, group, box, (fx, fy), channel = ANCHORS[name]
    ref, img = feature(state, REF_SIZE, channel), feature(state, size, channel)
    if ref is None:
        return f"no reference shot ({shot_path(state, REF_SIZE)})"
    if img is None:
        return "no shot"
    patch = ref[box[1]:box[3], box[0]:box[2]]
    hit = match(img, patch)
    if hit is None:
        return "anchor does not fit in the shot"
    score, s, mx, my = hit
    problems = []
    if not score >= THRESHOLD:
        problems.append(f"score {score:.3f} is below {THRESHOLD}")
    second = second_peak(img, patch, hit)
    if not score - second >= PEAK_MARGIN:
        problems.append(f"not unique: best {score:.2f}, second peak {second:.2f}")
    scale_of, pin_of = GROUPS[group]
    want_s = scale_of(*size)
    if not abs(s / want_s - 1) <= SCALE_LIMIT:
        problems.append(f"scale {s:.3f}, the {group} rule expects {want_s:.3f}")
    px, py = box[0] + fx * (box[2] - box[0]), box[1] + fy * (box[3] - box[1])
    ex, ey = pin_of(*size, s, px, py)
    gx, gy = mx + fx * patch.shape[1] * s, my + fy * patch.shape[0] * s
    dx, dy = (gx - ex) / size[0] * 100, (gy - ey) / size[1] * 100
    if not (abs(dx) <= PIN_LIMIT[0] and abs(dy) <= PIN_LIMIT[1]):
        problems.append(f"{dx:+.2f}% x {dy:+.2f}% y from where the {group} rule puts it (limit {PIN_LIMIT[0]}% x {PIN_LIMIT[1]}%), the match is probably wrong")
    return hit, problems, (dx, dy)


def map_spot(px, box, hit):
    """Map a reference pixel spot or area through a match: the box is the anchor box, hit is match()'s result. Returns pixels."""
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


def locate(anchor, size, px_ref):
    """Map a reference point through its anchor on the shot of this size. Returns (mapped pixels, score, scale) or an error string."""
    res = locate_anchor(anchor, size)
    if isinstance(res, str):
        return res
    hit, problems, _ = res
    if problems:
        return f"anchor {anchor}: " + "; ".join(problems)
    return map_spot(px_ref, ANCHORS[anchor][2], hit), hit[0], hit[1]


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
