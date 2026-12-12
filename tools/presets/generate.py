"""Writes services/automation/presets.ts from the shots in tools/presets/shots/<state>/<w>x<h>.png.

The 1920x1080 entry is the reference: its spots are read from the existing presets.ts and kept as they are.
Every other size: each point is mapped through its anchor (common.py ANCHORS), a steady part of the UI matched on the shot
of its state. The anchor must score at least 0.85, be unique, and sit where its group's layout rule (common.py GROUPS) expects
it at the matched scale. enterGame colors must match the 1920 colors within the plugin's pixel tolerance,
and neither full set may match a shot of a state it must not see (play on an in-game shot, inGame on the menu).
Any failure fails the run and nothing is written. Review images and review/sheet.png are written either way.

  python tools/presets/generate.py
  python tools/presets/generate.py --states inventory --sizes 1280x720,1600x900 --offset 0 --out scratch.ts   (dry run)
"""
import argparse
import datetime
import sys

import cv2
from common import *


def fmt(v):
    return f"{v:.2f}".rstrip("0").rstrip(".")


def spot_ts(s):
    parts = [f"x: {s['x']}", f"y: {s['y']}"] + ([f"w: {s['w']}", f"h: {s['h']}"] if "w" in s else [])
    return "{ " + ", ".join(parts) + " }"


# services/automation/match.ts PIXEL_TOLERANCE: a read color matches a check when every channel is within this.
PIXEL_TOLERANCE = 30


def rgb_at(img, x, y):
    x, y = min(max(int(round(x)), 0), img.shape[1] - 1), min(max(int(round(y)), 0), img.shape[0] - 1)
    b, g, r = (int(v) for v in img[y, x])
    return r, g, b


def read_px(at, size):
    """The pixel the plugin reads for a check at this percent: native.ts Px, Math.Round (half to even, like Python round)."""
    return {"x": round(at["x"] * size[0] / 100), "y": round(at["y"] * size[1] / 100)}


def hexcolor(rgb):
    return "#{:02x}{:02x}{:02x}".format(*rgb)


def color_gap(img, px, want, reach=0):
    """The largest channel difference to want over the pixels up to reach away from a point."""
    near = range(-reach, reach + 1)
    return max(max(abs(a - b) for a, b in zip(rgb_at(img, px["x"] + dx, px["y"] + dy), want)) for dx in near for dy in near)


# A set must not match the shots of these states, or the plugin would think Roblox is where it is not.
NOT_ON = {"play": ["inventory", "buffsOpen", "buffsClosed", "inGame"], "inGame": ["menu"]}


def false_matches(name, size, checks, eg_groups, eg):
    """Problems for each full enterGame set that matches a shot of a state it must not see, by match.ts pixelsMatch."""
    problems = []
    for group in eg_groups:
        if not checks[group] or len(checks[group]) != len(eg[group]):
            continue
        for state in NOT_ON[group]:
            img = read_shot(state, size)
            if img is None:
                problems.append(f"{name} enterGame.{group}: no {state} shot to prove it does not match there")
                continue
            reads = [rgb_at(img, *read_px({k: float(v) for k, v in c["at"].items()}, size).values()) for c in checks[group]]
            wants = [tuple(int(c["rgb"][i:i + 2], 16) for i in (1, 3, 5)) for c in checks[group]]
            if all(max(abs(a - b) for a, b in zip(r, w)) <= PIXEL_TOLERANCE for r, w in zip(reads, wants)):
                problems.append(f"{name} enterGame.{group}: every point also matches the {state} shot, so it cannot tell the states apart")
    return problems


def mark(img, label, px, scale=1.0):
    x, y = int(round(px["x"] * scale)), int(round(px["y"] * scale))
    if "w" in px:
        cv2.rectangle(img, (x, y), (x + int(round(px["w"] * scale)), y + int(round(px["h"] * scale))), (0, 255, 0), 1)
    else:
        cv2.drawMarker(img, (x, y), (0, 0, 0), cv2.MARKER_CROSS, 16, 3)
        cv2.drawMarker(img, (x, y), (0, 0, 255), cv2.MARKER_CROSS, 14, 1)
    if label:
        cv2.putText(img, label, (x + 4, max(10, y - 4)), cv2.FONT_HERSHEY_SIMPLEX, 0.4, (0, 255, 255), 1, cv2.LINE_AA)


def draw_review(size, marks, review_dir):
    """Every point drawn and labeled on the shot of its own state, the 5 states in a 3x2 grid."""
    tiles = []
    for state in STATES:
        img = read_shot(state, size)
        img = np.zeros((size[1], size[0], 3), np.uint8) if img is None else img.copy()
        for label, st, px in marks:
            if st == state and px:
                mark(img, label, px)
        cv2.putText(img, state, (8, 24), cv2.FONT_HERSHEY_SIMPLEX, 0.7, (255, 0, 255), 2, cv2.LINE_AA)
        tiles.append(img)
    tiles.append(np.zeros_like(tiles[0]))
    grid = cv2.vconcat([cv2.hconcat(tiles[i:i + 3]) for i in (0, 3)])
    review_dir.mkdir(parents=True, exist_ok=True)
    cv2.imwrite(str(review_dir / f"{size[0]}x{size[1]}.png"), grid)


def sheet_cell(size, label, state, px, cw=150, ch=110):
    """A crop around one point of the shot of its state, 2x zoom for spots, the area with a margin for areas."""
    img = read_shot(state, size)
    cell = np.zeros((ch + 16, cw, 3), np.uint8)
    cv2.putText(cell, label, (2, 12), cv2.FONT_HERSHEY_SIMPLEX, 0.36, (255, 255, 255), 1, cv2.LINE_AA)
    if img is None or px is None:
        return cell
    if "w" in px:
        x0, y0, x1, y1 = px["x"] - 12, px["y"] - 12, px["x"] + px["w"] + 12, px["y"] + px["h"] + 12
    else:
        x0, y0, x1, y1 = px["x"] - cw / 4, px["y"] - ch / 4, px["x"] + cw / 4, px["y"] + ch / 4
    x0, y0 = max(0, int(x0)), max(0, int(y0))
    x1, y1 = min(img.shape[1], int(x1)), min(img.shape[0], int(y1))
    z = min(cw / (x1 - x0), ch / (y1 - y0), 4)
    crop = cv2.resize(img[y0:y1, x0:x1], None, fx=z, fy=z, interpolation=cv2.INTER_NEAREST)
    mark(crop, None, {**px, "x": px["x"] - x0, "y": px["y"] - y0}, z)
    cell[16:16 + crop.shape[0], :crop.shape[1]] = crop[:ch, :cw]
    return cell


def draw_sheet(rows, path):
    """One row per size, one labeled crop per point."""
    lines = []
    for name, size, marks in rows:
        head = np.zeros((126, 90, 3), np.uint8)
        cv2.putText(head, name, (2, 60), cv2.FONT_HERSHEY_SIMPLEX, 0.45, (255, 0, 255), 1, cv2.LINE_AA)
        lines.append(cv2.hconcat([head] + [sheet_cell(size, label, st, px) for label, st, px in marks]))
    width = max(l.shape[1] for l in lines)
    lines = [cv2.copyMakeBorder(l, 0, 4, 0, width - l.shape[1], cv2.BORDER_CONSTANT) for l in lines]
    path.parent.mkdir(parents=True, exist_ok=True)
    cv2.imwrite(str(path), cv2.vconcat(lines))


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--out", type=Path, help="output file. Needed with --states or --sizes, which write a partial file.")
    ap.add_argument("--review", type=Path, default=HERE / "review")
    ap.add_argument("--offset", type=int, help="maximized offset, default from reference.json")
    ap.add_argument("--states", help="only these states, comma separated")
    ap.add_argument("--sizes", help="only these monitor sizes, comma separated")
    args = ap.parse_args()

    ref = load_reference()
    offset = ref["offset"] if args.offset is None else args.offset
    states = args.states.split(",") if args.states else None
    sizes = args.sizes.split(",") if args.sizes else MONITORS
    for s in states or []:
        if s not in STATES:
            sys.exit(f"unknown state {s}, expected one of {', '.join(STATES)}")
    for s in sizes:
        if s not in MONITORS:
            sys.exit(f"unknown size {s}, expected one of {', '.join(MONITORS)}")
    if (states or args.sizes) and not args.out:
        sys.exit("--states and --sizes write a partial file: give --out")
    out_path = args.out or PRESETS_TS
    if (states or args.sizes) and out_path.resolve() == PRESETS_TS.resolve():
        sys.exit("--states and --sizes write a partial file: --out must not be presets.ts")

    spots_ref = parse_reference_spots()
    keys = [k for k in spots_ref if states is None or ref["states"][k] in states]
    for k in keys:
        if ANCHORS[KEY_ANCHOR[k]][0] != ref["states"][k]:
            sys.exit(f"{k}: anchor {KEY_ANCHOR[k]} is on {ANCHORS[KEY_ANCHOR[k]][0]}, reference.json says {ref['states'][k]}")
    eg = ref["enterGame"]
    eg_state = {"play": "menu", "inGame": "inGame"}
    eg_groups = [g for g in eg_state if eg[g] and (states is None or eg_state[g] in states)]
    if not all(eg[g] for g in eg_state):
        print("note: enterGame points are empty in reference.json, enterGame is left out")
        eg_groups = []
    for g in eg_groups:
        for pt in eg[g]:
            if ANCHORS[pt["anchor"]][0] != eg_state[g]:
                sys.exit(f"enterGame.{g}: anchor {pt['anchor']} is not on {eg_state[g]}")

    entries, problems, sheet_rows = [], [], []
    for name in sizes:
        mw, mh = (int(v) for v in name.split("x"))
        is_ref = name == REF_NAME
        size = REF_SIZE if is_ref else (mw, mh - offset)
        spots, marks, found, used = {}, [], {}, []
        for key in keys:
            px_ref = to_px(spots_ref[key], REF_SIZE)
            state = ref["states"][key]
            if is_ref:
                spots[key] = spots_ref[key]
                marks.append((key, state, px_ref))
                continue
            anchor = KEY_ANCHOR[key]
            used += [] if anchor in used else [anchor]
            res = locate(anchor, size, px_ref)
            if isinstance(res, str):
                problems.append(f"{name} {key} ({state}): {res}")
                marks.append((f"{key} FAILED", state, None))
                continue
            px, _, scale = res
            found[key] = (px, scale)
            spots[key] = {k: fmt(v) for k, v in pct(px, size).items()}
            marks.append((key, state, px))
        if "SLOT_CLICK" in found and "SLOT_SECOND" in found:
            want = (float(spots_ref["SLOT_SECOND"]["x"]) - float(spots_ref["SLOT_CLICK"]["x"])) / 100 * REF_SIZE[0] * found["SLOT_CLICK"][1]
            got = found["SLOT_SECOND"][0]["x"] - found["SLOT_CLICK"][0]["x"]
            if not abs(got - want) <= PITCH_TOLERANCE * want:
                problems.append(f"{name} slot pitch is {got:.1f} px, expected {want:.1f} px from the matched scale")
        checks = {}
        for group in eg_groups:
            state, checks[group] = eg_state[group], []
            for i, pt in enumerate(eg[group]):
                px_ref = to_px(pt, REF_SIZE)
                ref_px = read_px(pt, REF_SIZE)
                want = rgb_at(read_shot(state, REF_SIZE), ref_px["x"], ref_px["y"])
                if is_ref:
                    px = px_ref
                else:
                    used += [] if pt["anchor"] in used else [pt["anchor"]]
                    res = locate(pt["anchor"], size, px_ref)
                    if isinstance(res, str):
                        problems.append(f"{name} enterGame.{group}[{i}] ({state}): {res}")
                        marks.append((f"{group}[{i}] FAILED", state, None))
                        continue
                    px = res[0]
                img = read_shot(state, size)
                at = {k: float(fmt(v)) for k, v in pct(px, size).items()}
                read = read_px(at, size)
                gap, edge = color_gap(img, read, want), color_gap(img, read, want, 1)
                if not gap <= PIXEL_TOLERANCE:
                    problems.append(f"{name} enterGame.{group}[{i}]: the read pixel is {gap} from the 1920 color {hexcolor(want)} (limit {PIXEL_TOLERANCE})")
                elif not edge <= PIXEL_TOLERANCE:
                    problems.append(f"{name} enterGame.{group}[{i}]: a pixel next to the read pixel is {edge} from the 1920 color {hexcolor(want)}, "
                                    f"the point sits on the edge of its stroke and a 1 px shift would break it")
                rgb = rgb_at(img, read["x"], read["y"])
                checks[group].append({"at": {k: fmt(v) for k, v in at.items()}, "rgb": hexcolor(rgb)})
                marks.append((f"{group}[{i}] d{gap} edge d{edge}", state, read))
        problems += false_matches(name, size, checks, eg_groups, eg)
        if is_ref:
            print(f"{name} (client {size[0]}x{size[1]}): reference, spots kept as is")
        else:
            print(f"{name} (client {size[0]}x{size[1]}):")
            for anchor in used:
                res = locate_anchor(anchor, size)
                if not isinstance(res, str):
                    (score, s, _, _), _, (dx, dy) = res
                    print(f"  {anchor:<10} score {score:.3f} scale {s:.3f} (rule {GROUPS[ANCHORS[anchor][1]][0](*size):.3f}) pin {dx:+.2f}% x {dy:+.2f}% y")
            draw_review(size, marks, args.review)
        sheet_rows.append((name, size, marks))
        entries.append((name, size, spots, checks))
    draw_sheet(sheet_rows, args.review / "sheet.png")

    if problems:
        print(f"\nFAILED, {len(problems)} problem(s), nothing written:")
        for p in problems:
            print("  " + p)
        sys.exit(1)

    today = datetime.date.today().isoformat()
    lines = []
    for name, size, spots, checks in entries:
        # The preset is named after its monitor. The shots were taken at 100% Windows scale.
        mw, mh = name.split("x")
        lines += ["    {", f'        name: "{name}",', f"        monitor: {{ w: {mw}, h: {mh} }},", "        scale: 100,", f"        client: {{ w: {size[0]}, h: {size[1]} }},", "        spots: {"]
        lines += [f"            {k}: {spot_ts(v)}," for k, v in spots.items()]
        lines.append("        },")
        if checks:
            lines.append("        enterGame: {")
            for g in ("play", "inGame"):
                items = ", ".join(f'{{ at: {spot_ts(c["at"])}, rgb: "{c["rgb"]}" }}' for c in checks[g])
                lines.append(f"            {g}: [{items}],")
            lines.append("        },")
        lines += [f'        measured: "{today}",', "    },"]
    text = PRESETS_TS.read_text(encoding="utf-8")
    head = text[:text.index("export const PRESETS")]
    out_path.write_text(head + "export const PRESETS: Preset[] = [\n" + "\n".join(lines) + "\n];\n", encoding="utf-8")
    print(f"\nwrote {out_path} ({len(entries)} presets)")


if __name__ == "__main__":
    main()
