/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import type { Area, GameLayout, LayoutKey, Spot } from "../../stores/AutomationStore";
import { sizeMismatch } from "./match";
import { allPresets } from "./presetRegistry";
import { type Preset, PRESETS } from "./presets";

type Size = { w: number; h: number; };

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
    BUFF_PLUS_AREA: { label: "Buff bar +", kind: "area" },
};

export const LAYOUT_KEYS = Object.keys(LAYOUT_POINTS) as LayoutKey[];

/** The group each point shows under, and what the routine does with it, for the one-point editor. */
export const POINT_INFO: Record<LayoutKey, { group: string; use: string; }> = {
    INVENTORY_BUTTON: { group: "Inventory", use: "Clicked to open the inventory" },
    INVENTORY_TITLE: { group: "Inventory", use: "Read to know the inventory is open" },
    ITEMS_TAB: { group: "Inventory", use: "Clicked to show your items" },
    SEARCH: { group: "Inventory", use: "Clicked to type the item name" },
    SLOT_CLICK: { group: "Item slots", use: "Clicked to select the item found" },
    SLOT_NAME: { group: "Item slots", use: "Read to check the item name" },
    SLOT_SECOND: { group: "Item slots", use: "Sets the space between two slots" },
    SELECTED_INFO: { group: "Item slots", use: "Read to confirm the item picked" },
    AMOUNT_CLICK: { group: "Using", use: "Clicked before the amount is typed" },
    AMOUNT_AREA: { group: "Using", use: "Read to check the amount typed" },
    USE: { group: "Using", use: "Clicked to use the item" },
    ROLL_AREA: { group: "Bottom bar", use: "Read to know you are in the game" },
    AUTO_ROLL_AREA: { group: "Bottom bar", use: "Read to know if auto roll is on" },
    BUFF_BAR: { group: "Buffs", use: "Read to see which buffs run" },
    BUFF_FIRST: { group: "Buffs", use: "Sets the size of one buff tile" },
    BUFF_PLUS_AREA: { group: "Buffs", use: "Clicked to show the hidden buffs" },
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

/** The size when both sides are positive finite numbers, else null. A minimized window reports no real size. */
export function cleanSize(raw: any): Size | null {
    const { w, h } = raw ?? {};
    return isSize(w) && isSize(h) ? { w, h } : null;
}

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

export const NO_PRESET = "No preset for this window size. Maximize Roblox, or make one on the Game page.";


export interface ResolvedLayout {
    pickedAt: Size;
    spots: Record<LayoutKey, Spot | Area>;
    /** Points with no value at this size. A preset point stands in, but the routine is blocked. */
    missing: LayoutKey[];
    source: "user" | "preset" | "none";
    preset: string | null;
}

const FALLBACK_SPOTS = PRESETS.find(p => p.name === "1920x1080")!.spots;

/** The preset measured for this window size, or null. */
export function presetFor(size: Size): Preset | null {
    return allPresets().find(p => !sizeMismatch(size, p.client)) ?? null;
}

/** The user's points when they were picked at this size, else the preset for this size, else nothing. */
export function resolveLayout(layout: GameLayout | null, size: Size = layout?.pickedAt ?? DEFAULT_SIZE): ResolvedLayout {
    const preset = presetFor(size);
    if (layout && !sizeMismatch(layout.pickedAt, size)) {
        return {
            pickedAt: size,
            spots: { ...(preset?.spots ?? FALLBACK_SPOTS), ...layout.spots },
            missing: LAYOUT_KEYS.filter(k => !layout.spots[k] && !preset),
            source: "user",
            preset: preset?.name ?? null,
        };
    }
    if (preset) return { pickedAt: size, spots: preset.spots, missing: [], source: "preset", preset: preset.name };
    return { pickedAt: size, spots: FALLBACK_SPOTS, missing: [...LAYOUT_KEYS], source: "none", preset: null };
}

/** Why the layout blocks routines, or null. */
export function layoutProblem(layout: GameLayout | null, size?: Size): string | null {
    const { pickedAt, spots, missing, source } = resolveLayout(layout, size);
    if (source === "none") return NO_PRESET;
    if (missing.length) return `Preset is missing ${LAYOUT_POINTS[missing[0]].label} for ${pickedAt.w}x${pickedAt.h}`;
    if (spots.SLOT_SECOND.x <= spots.SLOT_CLICK.x) return "Preset: the second slot must be right of the first slot";
    return null;
}

/** Height in pixels of one buff tile at this window size. */
export function buffTilePx(layout: GameLayout | null, size?: Size): number {
    const { pickedAt, spots } = resolveLayout(layout, size);
    return (spots.BUFF_FIRST as Area).h * pickedAt.h / 100;
}

/** The tile height a picture is resized to at this size. Built-in pictures follow the preset when one matches, so a hand-picked tile does not resize them. */
export function pictureTilePx(layout: GameLayout | null, size: Size | undefined, builtin: boolean): number {
    const at = size ?? layout?.pickedAt ?? DEFAULT_SIZE;
    return buffTilePx(builtin && presetFor(at) ? null : layout, at);
}

/** What every part of the plugin reads: spots by name, plus the values derived from two points. */
export function effectiveLayout(layout: GameLayout | null, size?: Size) {
    const { pickedAt, spots, missing } = resolveLayout(layout, size);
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
        // Buff tiles touch each other, so the next one to the left starts one tile width away
        buffGrid: { first, pitchX: -round2(tile.w), cells: BUFF_CELLS },
        buffStrip: { dx: round2(tile.w * FRACTION.stripDx), w: round2(tile.w * FRACTION.stripW), y: round2(tile.y + tile.h * FRACTION.stripY), h: round2(tile.h * FRACTION.stripH) },
        buffCellView: { dx: round2(first.x - tile.x) * -1, y: tile.y, h: tile.h },
    };
}

/** Sets one point. At another window size than the layout, every other point is dropped and the layout starts again at the new size. `cleared` is true only when picked points were dropped. */
export function applyPick(layout: GameLayout | null, key: LayoutKey, value: Spot | Area, size: { w: number; h: number; }): { layout: GameLayout; cleared: boolean; } {
    const point = "w" in value ? { x: value.x, y: value.y, w: value.w, h: value.h } : { x: value.x, y: value.y };
    const sameSize = !sizeMismatch(size, layout?.pickedAt ?? DEFAULT_SIZE);
    if (sameSize) return { layout: { pickedAt: layout?.pickedAt ?? size, spots: { ...layout?.spots, [key]: point } }, cleared: false };
    return { layout: { pickedAt: size, spots: { [key]: point } }, cleared: !!layout && Object.keys(layout.spots).length > 0 };
}
