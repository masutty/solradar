/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import type { Area } from "../../../stores/AutomationStore";

/** A client size in pixels, with the Windows display scale in percent when known. */
export type Size = { w: number; h: number; scale?: number; };
export type Box = { x: number; y: number; w: number; h: number; };
export type PartKey = "ROLL_BTN" | "INV_BTN" | "INV_WIN" | "BUFF_TILE";
export type Group = "inventory" | "buffs" | "roll" | "leftMenu" | "menu";

export const REF_SIZE: Size = { w: 1920, h: 1009 };

// The game sizes some of its UI in points, which grow with the Windows scale. Measured on 1440p screenshots at 100% and 125%.
export const pointsOf = ({ scale = 100 }: Size) => scale / 100;

// The left menu keeps this many points to the edge at every size, and grows to the right
const LEFT_MARGIN = 9;

// How the game moves and scales each part of its UI with the client size. Ported from tools/presets/common.py GROUPS.
// pin maps a 1920x1009 pixel (x, y) of the group to the client of size (w, h) at scale s.
export const GROUPS: Record<Group, { scale: (w: number, h: number, pt: number) => number; pin: (w: number, h: number, s: number, x: number, y: number, pt: number) => [number, number]; }> = {
    inventory: { scale: w => w / 1920, pin: (w, h, _s, x, y) => [w / 2 + (x - 960) * w / 1920, h / 2 + (y - 504.5) * w / 1920] },
    buffs: { scale: (_w, h) => (h + 56) / 1065, pin: (w, h, s, x, y) => [w - (1920 - x) * s, h - (1009 - y) * s] },
    roll: { scale: (w, _h, pt) => 0.52 * pt + 0.48 * w / 1920, pin: (w, h, s, x, y) => [w / 2 + (x - 960) * s, 0.95 * h - (0.95 * 1009 - y) * s] },
    leftMenu: { scale: w => Math.max(0.72, w / 1920), pin: (_w, h, s, x, y, pt) => [LEFT_MARGIN * pt + (x - LEFT_MARGIN) * s, h / 2 + (y - 504.5) * s] },
    menu: { scale: (_w, h) => (h + 56) / 1065, pin: (w, h, _s, x, y) => [x / 1920 * w, y / 1009 * h] },
};

// The 4 parts the player marks, in 1920x1009 pixels. BUFF_TILE is the shipped 1920 BUFF_FIRST.
export const REF_PARTS: Record<PartKey, { box: Box; group: Group; }> = {
    ROLL_BTN: { box: { x: 858, y: 899, w: 204, h: 44 }, group: "roll" },
    INV_BTN: { box: { x: 9, y: 453, w: 50, h: 50 }, group: "leftMenu" },
    INV_WIN: { box: { x: 480, y: 282, w: 960, h: 486 }, group: "inventory" },
    BUFF_TILE: { box: { x: 97.07 * 19.2, y: 94.3 * 10.09, w: 2.79 * 19.2, h: 5.3 * 10.09 }, group: "buffs" },
};

/** A 1920x1009 pixel box of a group, moved and scaled to this size, in percent of the client. */
export function mapBox(box: Box, group: Group, size: Size): Area {
    const { w, h } = size, pt = pointsOf(size);
    const { scale, pin } = GROUPS[group];
    const s = scale(w, h, pt);
    const [cx, cy] = pin(w, h, s, box.x + box.w / 2, box.y + box.h / 2, pt);
    const bw = box.w * s, bh = box.h * s;
    return { x: (cx - bw / 2) / w * 100, y: (cy - bh / 2) / h * 100, w: bw / w * 100, h: bh / h * 100 };
}

/** Where a part should be at this size, in percent of the client. */
export function estimatePart(key: PartKey, size: Size): Area {
    return mapBox(REF_PARTS[key].box, REF_PARTS[key].group, size);
}
