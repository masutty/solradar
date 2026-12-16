/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import type { Area, LayoutKey, Spot } from "../../../stores/AutomationStore";
import { type Box, estimatePart, type PartKey, pointsOf, REF_PARTS, REF_SIZE, type Size } from "./estimate";

export type Parts = Record<PartKey, Area>;

/** The layout points each part gives. AMOUNT_CLICK and BUFF_BAR come from other points. */
export const PART_POINTS: Record<PartKey, LayoutKey[]> = {
    ROLL_BTN: ["ROLL_AREA", "AUTO_ROLL_AREA"],
    INV_BTN: ["INVENTORY_BUTTON"],
    INV_WIN: ["INVENTORY_TITLE", "ITEMS_TAB", "SEARCH", "SLOT_CLICK", "SLOT_NAME", "SLOT_SECOND", "SELECTED_INFO", "AMOUNT_AREA", "USE"],
    BUFF_TILE: ["BUFF_FIRST", "BUFF_PLUS_AREA"],
};

const round2 = (n: number) => Math.round(n * 100) / 100;
// The points measured on the 1920x1009 reference screenshot. Every estimate starts here, so it stays apart from the built-in preset, which can be tuned.
const REF_SPOTS: Record<LayoutKey, Spot | Area> = {
    INVENTORY_BUTTON: { x: 1.72, y: 47.37 },
    INVENTORY_TITLE: { x: 45.31, y: 24.28, w: 9.38, h: 3.96 },
    ITEMS_TAB: { x: 66.25, y: 29.83 },
    SEARCH: { x: 50.42, y: 32.9 },
    SLOT_CLICK: { x: 44.22, y: 46.58 },
    SLOT_NAME: { x: 41.82, y: 41.82, w: 4.79, h: 3.96 },
    SLOT_SECOND: { x: 49.53, y: 46.58 },
    SELECTED_INFO: { x: 25.5, y: 57.4, w: 14.1, h: 1.9 },
    AMOUNT_CLICK: { x: 29.48, y: 53.72 },
    AMOUNT_AREA: { x: 27.08, y: 51.93, w: 4.95, h: 3.77 },
    USE: { x: 35.52, y: 53.81 },
    ROLL_AREA: { x: 47.66, y: 89.49, w: 4.69, h: 3.77 },
    AUTO_ROLL_AREA: { x: 35.83, y: 89.69, w: 7.19, h: 3.57 },
    BUFF_BAR: { x: 60.4, y: 93.6, w: 39.6, h: 6.4 },
    BUFF_FIRST: { x: 97.07, y: 94.3, w: 2.79, h: 5.3 },
    BUFF_PLUS_AREA: { x: 78.02, y: 95.34, w: 1.77, h: 2.97 },
};
const pct = (box: Box): Area => ({ x: box.x / REF_SIZE.w * 100, y: box.y / REF_SIZE.h * 100, w: box.w / REF_SIZE.w * 100, h: box.h / REF_SIZE.h * 100 });

type Fraction = { fx: number; fy: number; fw?: number; fh?: number; };

// A point as a fraction of its part's box. Percent is linear in pixels on each axis, so the fraction holds at every size.
function fractionOf(p: Spot | Area, part: Area): Fraction {
    const f: Fraction = { fx: (p.x - part.x) / part.w, fy: (p.y - part.y) / part.h };
    if ("w" in p) { f.fw = p.w / part.w; f.fh = p.h / part.h; }
    return f;
}

function fromFraction(f: Fraction, part: Area): Spot | Area {
    const x = round2(part.x + f.fx * part.w), y = round2(part.y + f.fy * part.h);
    return f.fw === undefined ? { x, y } : { x, y, w: round2(f.fw * part.w), h: round2(f.fh! * part.h) };
}

let fractions: Record<string, Fraction> | null = null;
function allFractions(): Record<string, Fraction> {
    if (fractions) return fractions;
    fractions = {};
    for (const part of Object.keys(PART_POINTS) as PartKey[]) {
        const box = pct(REF_PARTS[part].box);
        for (const key of PART_POINTS[part]) fractions[key] = fractionOf(REF_SPOTS[key], box);
    }
    return fractions;
}

/** The points of a part as fractions of its box, so the page moves them with the box while it is dragged. */
export function partPreview(part: PartKey): { label: string; fx: number; fy: number; fw?: number; fh?: number; }[] {
    const f = allFractions();
    // Auto roll does not follow the box edges, so a mark for it would mislead
    return PART_POINTS[part].filter(key => key !== "AUTO_ROLL_AREA").map(key => ({ label: key, ...f[key] }));
}

/** The window, and where the parts were estimated in it before the player boxed them. */
export interface Estimate { size: Size; parts: Parts; }

// A box this much bigger or smaller than its estimate means the estimate is wrong, so the box is followed instead
const TRUST = 0.25;

// Auto roll sits a whole Roll button away, so a box a little too wide throws it off. Its estimate is exact, so it only moves along with the center of the box.
function autoRollOf(box: Area, at: Area, f: Fraction): Area | null {
    if (Math.abs(box.w / at.w - 1) > TRUST || Math.abs(box.h / at.h - 1) > TRUST) return null;
    const a = fromFraction(f, at) as Area;
    return { ...a, x: round2(a.x + box.x + box.w / 2 - at.x - at.w / 2), y: round2(a.y + box.y + box.h / 2 - at.y - at.h / 2) };
}

// Above 1920 wide the description keeps its text size while its panel grows, so a box that grew too would reach the second line. Only the Windows scale makes the text bigger.
const FIRST_LINE_PX = 17;
const PANEL_TOP: Spot = { x: 485 / 19.2, y: 574 / 10.09 };
function firstLineOf(win: Area, info: Area, size: Size): Area {
    if (size.w <= REF_SIZE.w && pointsOf(size) === 1) return info;
    const ref = REF_SPOTS.SELECTED_INFO as Area, px = REF_SIZE.h / size.h;
    const { y } = fromFraction(fractionOf(PANEL_TOP, pct(REF_PARTS.INV_WIN.box)), win);
    return { ...info, y: round2(y + (ref.y - PANEL_TOP.y) * px), h: round2(FIRST_LINE_PX * pointsOf(size) / size.h * 100) };
}

/** Every layout point from the 4 parts, in percent of the client. */
export function derivePoints(parts: Parts, estimate?: Estimate): Record<LayoutKey, Spot | Area> {
    const f = allFractions();
    const out = {} as Record<LayoutKey, Spot | Area>;
    for (const part of Object.keys(PART_POINTS) as PartKey[]) {
        for (const key of PART_POINTS[part]) out[key] = fromFraction(f[key], parts[part]);
    }
    if (estimate) {
        out.AUTO_ROLL_AREA = autoRollOf(parts.ROLL_BTN, estimate.parts.ROLL_BTN, f.AUTO_ROLL_AREA) ?? out.AUTO_ROLL_AREA;
        out.SELECTED_INFO = firstLineOf(parts.INV_WIN, out.SELECTED_INFO as Area, estimate.size);
    }
    out.BUFF_FIRST = { x: round2(parts.BUFF_TILE.x), y: round2(parts.BUFF_TILE.y), w: round2(parts.BUFF_TILE.w), h: round2(parts.BUFF_TILE.h) };
    const amount = out.AMOUNT_AREA as Area;
    out.AMOUNT_CLICK = { x: round2(amount.x + amount.w / 2), y: round2(amount.y + amount.h / 2) };
    // The open bar grows left with more buffs, so it starts at the left edge of Auto roll and runs to the screen edge
    const tile = parts.BUFF_TILE, bar = REF_SPOTS.BUFF_BAR as Area, refTile = REF_SPOTS.BUFF_FIRST as Area;
    const { x } = out.AUTO_ROLL_AREA as Area;
    const y = round2(tile.y + (bar.y - refTile.y) / refTile.h * tile.h);
    out.BUFF_BAR = { x, y, w: round2(100 - x), h: round2(Math.min(100 - y, bar.h / refTile.h * tile.h)) };
    return out;
}

const REF_SEEDS = {
    // The potion of the inventory button and the l of Roll
    inGame: [{ x: 2.24, y: 47.87, part: "INV_BTN" as const }, { x: 50.83, y: 91.28, part: "ROLL_BTN" as const }],
    // The P and the l of Play. Menu buttons sit at fixed percents of the client.
    play: [{ x: 11.72, y: 92.67 }, { x: 13.12, y: 92.47 }],
};

/** Where the color search starts for the enter game pixels. */
export function colorSeeds(parts: Parts): { inGame: Spot[]; play: Spot[]; } {
    const inGame = REF_SEEDS.inGame.map(s => {
        const f = fractionOf(s, pct(REF_PARTS[s.part].box));
        return fromFraction(f, parts[s.part]) as Spot;
    });
    return { inGame, play: REF_SEEDS.play.map(s => ({ ...s })) };
}

/** The final points: derived from the parts, then the ones the player moved. Points that follow others follow the final ones. */
export function finalPoints(parts: Parts, moved: Partial<Record<LayoutKey, Spot | Area>>, estimate?: Estimate): Record<LayoutKey, Spot | Area> {
    const out = { ...derivePoints(parts, estimate), ...moved };
    if (!moved.AMOUNT_CLICK) {
        const a = out.AMOUNT_AREA as Area;
        out.AMOUNT_CLICK = { x: round2(a.x + a.w / 2), y: round2(a.y + a.h / 2) };
    }
    if (!moved.BUFF_BAR) {
        const bar = out.BUFF_BAR as Area, { x } = out.AUTO_ROLL_AREA as Area;
        out.BUFF_BAR = { x, y: bar.y, w: round2(100 - x), h: bar.h };
    }
    return out;
}

/** Every point estimated for a window size, before anyone boxed the parts. */
export function estimatedPoints(size: Size): Record<LayoutKey, Spot | Area> {
    const parts = Object.fromEntries((Object.keys(REF_PARTS) as PartKey[]).map(k => [k, estimatePart(k, size)])) as Parts;
    return derivePoints(parts, { size, parts });
}
