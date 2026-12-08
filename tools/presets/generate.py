"""Writes services/automation/presets.ts from the shots in tools/presets/shots/<state>/<w>x<h>.png.

The 1920x1080 entry is the reference: its spots are read from the existing presets.ts and kept as they are.
Every other size: each point is matched on the 1920x1009 shot of its state and mapped through the match.
Any key with no shot, or a score below 0.85, fails the run and nothing is written.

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


def hexcolor(img, px):
    x, y = min(max(int(round(px["x"])), 0), img.shape[1] - 1), min(max(int(round(px["y"])), 0), img.shape[0] - 1)
    b, g, r = (int(v) for v in img[y, x])
    return f"#{r:02x}{g:02x}{b:02x}"


def draw_review(size, marks, review_dir):
    """Every mapped point drawn and labeled on the first available shot of this size."""
    base = next((i for i in (read_shot(s, size) for s in ("inventory", "inGame", "buffsOpen", "menu", "buffsClosed")) if i is not None), None)
    if base is None:
        return
    for label, px in marks:
        x, y = int(round(px["x"])), int(round(px["y"]))
        if "w" in px:
            cv2.rectangle(base, (x, y), (x + int(round(px["w"])), y + int(round(px["h"]))), (0, 255, 0), 1)
        else:
            cv2.drawMarker(base, (x, y), (0, 0, 255), cv2.MARKER_CROSS, 14, 2)
        cv2.putText(base, label, (x + 4, max(10, y - 4)), cv2.FONT_HERSHEY_SIMPLEX, 0.4, (0, 255, 255), 1, cv2.LINE_AA)
    review_dir.mkdir(parents=True, exist_ok=True)
    cv2.imwrite(str(review_dir / f"{size[0]}x{size[1]}.png"), base)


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
    eg = ref["enterGame"]
    eg_groups = [(g, "menu" if g == "play" else "inGame") for g in ("play", "inGame") if eg[g] and (states is None or ("menu" if g == "play" else "inGame") in states)]
    if not all(eg[g] for g in ("play", "inGame")):
        print("note: enterGame points are empty in reference.json, enterGame is left out")
        eg_groups = []

    entries, problems = [], []
    for name in sizes:
        mw, mh = (int(v) for v in name.split("x"))
        is_ref = name == REF_NAME
        size = REF_SIZE if is_ref else (mw, mh - offset)
        spots, marks, scores, shifts, found = {}, [], [], [], {}
        for key in keys:
            px_ref = to_px(spots_ref[key], REF_SIZE)
            if is_ref:
                spots[key] = spots_ref[key]
                continue
            res = locate(key, ref["states"][key], size, px_ref)
            if isinstance(res, str):
                problems.append(f"{name} {key} ({ref['states'][key]}): {res}")
                continue
            px, score, _, scale = res
            found[key] = (px, scale)
            spots[key] = {k: fmt(v) for k, v in pct(px, size).items()}
            marks.append((key, px))
            scores.append((key, score))
            if not score >= THRESHOLD:
                problems.append(f"{name} {key}: score {score:.3f} is below {THRESHOLD}")
            got = pct(px, size)
            dx, dy = (abs(got[k] - float(spots_ref[key][k])) for k in "xy")
            shifts.append(max(dx, dy))
            lx, ly = SHIFT.get(key, DEFAULT_SHIFT)
            if not (dx <= lx and dy <= ly):
                problems.append(f"{name} {key}: moved {dx:.1f}% x {dy:.1f}% y from the reference (limit {lx}% x {ly}%), the match is probably wrong")
        if "SLOT_CLICK" in found and "SLOT_SECOND" in found:
            want = (float(spots_ref["SLOT_SECOND"]["x"]) - float(spots_ref["SLOT_CLICK"]["x"])) / 100 * REF_SIZE[0] * found["SLOT_CLICK"][1]
            got = found["SLOT_SECOND"][0]["x"] - found["SLOT_CLICK"][0]["x"]
            if not abs(got - want) <= PITCH_TOLERANCE * want:
                problems.append(f"{name} slot pitch is {got:.1f} px, expected {want:.1f} px from the matched scale")
        checks = {}
        for group, state in eg_groups:
            checks[group] = []
            for pt in eg[group]:
                px_ref = to_px(pt, REF_SIZE)
                res = locate(f"enterGame.{group}", state, size, px_ref)
                if isinstance(res, str):
                    problems.append(f"{name} enterGame.{group} ({state}): {res}")
                    continue
                px, score, img, _ = res
                if not score >= THRESHOLD:
                    problems.append(f"{name} enterGame.{group}: score {score:.3f} is below {THRESHOLD}")
                checks[group].append({"at": {k: fmt(v) for k, v in pct(px, size).items()}, "rgb": hexcolor(img, px)})
                marks.append((f"{group}", px))
        summary = "reference, kept as is" if is_ref else ", ".join(f"{k} {s:.2f}" for k, s in scores) or "no points matched"
        print(f"{name} (client {size[0]}x{size[1]}): {summary}" + (f" | max shift {max(shifts):.2f}%" if shifts else ""))
        if not is_ref:
            draw_review(size, marks, args.review)
        entries.append((name, size, spots, checks))

    if problems:
        print(f"\nFAILED, {len(problems)} problem(s), nothing written:")
        for p in problems:
            print("  " + p)
        sys.exit(1)

    today = datetime.date.today().isoformat()
    lines = []
    for name, size, spots, checks in entries:
        lines += ["    {", f'        name: "{name}",', f"        client: {{ w: {size[0]}, h: {size[1]} }},", "        spots: {"]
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
