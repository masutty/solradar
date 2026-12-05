/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import type { Area, GameLayout, LayoutKey, Spot } from "../../stores/AutomationStore";
import { sizeMismatch } from "./match";

export const DEFAULT_SIZE = { w: 1920, h: 1009 };

export const LAYOUT_POINTS: Record<LayoutKey, { label: string; kind: "spot" | "area"; }> = {
    INVENTORY_BUTTON: { label: "Inventory button", kind: "spot" },
    INVENTORY_TITLE: { label: "Inventory title", kind: "area" },
    ITEMS_TAB: { label: "Items tab", kind: "spot" },
    SEARCH: { label: "Search box", kind: "spot" },
    SLOT_CLICK: { label: "First slot", kind: "spot" },
    SLOT_NAME: { label: "First slot name", kind: "area" },
    SLOT_SECOND: { label: "Second slot", kind: "spot" },
    SELECTED_INFO: { label: "Selected item text", kind: "area" },
    AMOUNT_CLICK: { label: "Amount box", kind: "spot" },
    AMOUNT_AREA: { label: "Amount text", kind: "area" },
    USE: { label: "Use button", kind: "spot" },
    ROLL_AREA: { label: "Roll button text", kind: "area" },
    AUTO_ROLL_AREA: { label: "Auto roll button", kind: "area" },
    BUFF_BAR: { label: "Buff bar", kind: "area" },
    BUFF_FIRST: { label: "Rightmost buff", kind: "area" },
    BUFF_SECOND: { label: "Next buff to the left", kind: "spot" },
    BUFF_PLUS_AREA: { label: "Buff bar +", kind: "area" },
};

export const LAYOUT_KEYS = Object.keys(LAYOUT_POINTS) as LayoutKey[];

// Measured on a 1920x1009 maximized window, in percent of the client area
const DEFAULT_SPOTS: Record<LayoutKey, Spot | Area> = {
    INVENTORY_BUTTON: { x: 1.72, y: 47.37 },
    INVENTORY_TITLE: { x: 45.31, y: 24.28, w: 9.38, h: 3.96 },
    ITEMS_TAB: { x: 66.25, y: 29.83 },
    SEARCH: { x: 50.42, y: 32.9 },
    SLOT_CLICK: { x: 44.22, y: 46.58 },
    SLOT_NAME: { x: 41.82, y: 41.82, w: 4.79, h: 3.96 },
    SLOT_SECOND: { x: 49.53, y: 46.58 },
    // Only the white count text of the slot is compared, not the see-through tile
    SELECTED_INFO: { x: 25.5, y: 57.4, w: 14.1, h: 1.9 },
    AMOUNT_CLICK: { x: 29.48, y: 53.72 },
    AMOUNT_AREA: { x: 27.08, y: 51.93, w: 4.95, h: 3.77 },
    USE: { x: 35.52, y: 53.81 },
    ROLL_AREA: { x: 47.66, y: 89.49, w: 4.69, h: 3.77 },
    AUTO_ROLL_AREA: { x: 35.83, y: 89.69, w: 7.19, h: 3.57 },
    BUFF_BAR: { x: 60.4, y: 93.6, w: 39.6, h: 6.4 },
    // The whole rightmost tile, and the center of the next tile to its left
    BUFF_FIRST: { x: 97.07, y: 94.3, w: 2.79, h: 5.3 },
    BUFF_SECOND: { x: 95.675, y: 96.95 },
    // Only where the collapsed bar shows its +, because across the whole bar the + scores 0.86 on the - of the open bar
    BUFF_PLUS_AREA: { x: 78.02, y: 95.34, w: 1.77, h: 2.97 },
};

const BUFF_CELLS = 20;
// Where the buff grid starts, the stored icon strip (a clean part of the tile, away from the countdown and the count) and the tile itself,
// as fractions of the built-in 1920x1009 tile box (2.79 by 5.3). They apply to the picked tile's own box, never to window percents.
const TILE = { w: 2.79, h: 5.3 };
const FRACTION = {
    gridX: 0.2 / TILE.w, gridY: (95.94 - 94.3) / TILE.h,
    stripDx: 0.16 / TILE.w, stripY: (96.33 - 94.3) / TILE.h, stripW: 1.77 / TILE.w, stripH: 1.09 / TILE.h,
};

const round2 = (n: number) => Math.round(n * 100) / 100;
const isPercent = (n: unknown): n is number => typeof n === "number" && n >= 0 && n <= 100;
const isSize = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n > 0;

/** Drops anything that is not a valid layout, so a damaged save never reaches the routine. */
export function cleanLayout(raw: any): GameLayout | null {
    if (!raw || typeof raw !== "object") return null;
    const { w, h } = raw.pickedAt ?? {};
    if (!isSize(w) || !isSize(h)) return null;
    const spots: GameLayout["spots"] = {};
    for (const key of LAYOUT_KEYS) {
        const v = raw.spots?.[key];
        if (!v || !isPercent(v.x) || !isPercent(v.y)) continue;
        if (LAYOUT_POINTS[key].kind === "spot") spots[key] = { x: v.x, y: v.y };
        else if (isPercent(v.w) && isPercent(v.h) && v.w > 0 && v.h > 0 && v.x + v.w <= 100.01 && v.y + v.h <= 100.01) spots[key] = { x: v.x, y: v.y, w: v.w, h: v.h };
    }
    return { pickedAt: { w, h }, spots };
}

export interface ResolvedLayout {
    pickedAt: { w: number; h: number; };
    spots: Record<LayoutKey, Spot | Area>;
    /** Points with no value at this size. The built-in value stands in, but the routine is blocked. */
    missing: LayoutKey[];
}

/** The built-in points, overridden by the user's. At another window size the built-in points do not count. */
export function resolveLayout(layout: GameLayout | null): ResolvedLayout {
    const builtIn = !layout || !sizeMismatch(layout.pickedAt, DEFAULT_SIZE);
    return {
        pickedAt: layout?.pickedAt ?? DEFAULT_SIZE,
        spots: { ...DEFAULT_SPOTS, ...layout?.spots },
        missing: builtIn ? [] : LAYOUT_KEYS.filter(k => !layout.spots[k]),
    };
}

/** Why the layout blocks routines, or null. */
export function layoutProblem(layout: GameLayout | null): string | null {
    const { pickedAt, spots, missing } = resolveLayout(layout);
    if (missing.length) return `Game layout: pick ${LAYOUT_POINTS[missing[0]].label} for ${pickedAt.w}x${pickedAt.h}`;
    if (spots.SLOT_SECOND.x <= spots.SLOT_CLICK.x) return "Game layout: the second slot must be right of the first slot";
    const tile = spots.BUFF_FIRST as Area;
    if (spots.BUFF_SECOND.x >= tile.x + tile.w / 2) return "Game layout: the next buff must be left of the rightmost buff";
    return null;
}

/** What every part of the plugin reads: spots by name, plus the values derived from two points. */
export function effectiveLayout(layout: GameLayout | null) {
    const { pickedAt, spots, missing } = resolveLayout(layout);
    const spot = (k: LayoutKey) => spots[k] as Spot;
    const area = (k: LayoutKey) => spots[k] as Area;
    const tile = area("BUFF_FIRST");
    const first = { x: round2(tile.x + tile.w * FRACTION.gridX), y: round2(tile.y + tile.h * FRACTION.gridY) };
    return {
        pickedAt,
        missing,
        spot,
        area,
        slotPitch: round2(spot("SLOT_SECOND").x - spot("SLOT_CLICK").x),
        buffGrid: { first, pitchX: round2(spot("BUFF_SECOND").x - (tile.x + tile.w / 2)), cells: BUFF_CELLS },
        buffStrip: { dx: round2(tile.w * FRACTION.stripDx), w: round2(tile.w * FRACTION.stripW), y: round2(tile.y + tile.h * FRACTION.stripY), h: round2(tile.h * FRACTION.stripH) },
        buffCellView: { dx: round2(first.x - tile.x) * -1, y: tile.y, h: tile.h },
    };
}

/** Sets one point. At another window size than the layout, every other point is dropped and the layout starts again at the new size. */
export function applyPick(layout: GameLayout | null, key: LayoutKey, value: Spot | Area, size: { w: number; h: number; }): { layout: GameLayout; cleared: boolean; } {
    const point = "w" in value ? { x: value.x, y: value.y, w: value.w, h: value.h } : { x: value.x, y: value.y };
    const sameSize = !sizeMismatch(size, layout?.pickedAt ?? DEFAULT_SIZE);
    if (sameSize) return { layout: { pickedAt: layout?.pickedAt ?? size, spots: { ...layout?.spots, [key]: point } }, cleared: false };
    return { layout: { pickedAt: size, spots: { [key]: point } }, cleared: true };
}
