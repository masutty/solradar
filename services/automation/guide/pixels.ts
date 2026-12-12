/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import type { Area, PixelCheck, Spot } from "../../../stores/AutomationStore";
import { PIXEL_TOLERANCE, pixelsMatch } from "../match";

export type Frame = { w: number; h: number; rgba: Uint8ClampedArray; };
export type State = "inventory" | "buffsOpen" | "buffsClosed" | "menu" | "inGame";
type Want = (r: number, g: number, b: number) => boolean;

export const WHITE: Want = (r, g, b) => Math.min(r, g, b) >= 230;
// The Play text was green and is blue since a game update, so any bright strong color counts
export const PLAY_TEXT: Want = (r, g, b) => Math.max(r, g, b) >= 200 && Math.max(r, g, b) - Math.min(r, g, b) >= 90;
export const BLACK: Want = (r, g, b) => Math.max(r, g, b) <= 25;

const STATE_NAMES: Record<State, string> = { inventory: "the inventory", buffsOpen: "the open buff bar", buffsClosed: "the closed buff bar", menu: "the main menu", inGame: "the game screen" };
const hex2 = (n: number) => n.toString(16).padStart(2, "0");
// Percent to pixel the way native.ts reads a point
const px = (p: number, size: number) => Math.round(p * size / 100);

function rgbAt(f: Frame, x: number, y: number): [number, number, number] {
    const i = (y * f.w + x) * 4;
    return [f.rgba[i], f.rgba[i + 1], f.rgba[i + 2]];
}

export function hexAt(f: Frame, at: Spot): string {
    const [r, g, b] = rgbAt(f, Math.min(f.w - 1, px(at.x, f.w)), Math.min(f.h - 1, px(at.y, f.h)));
    return `#${hex2(r)}${hex2(g)}${hex2(b)}`;
}

function steady(f: Frame, x: number, y: number, want: Want): boolean {
    if (x < 1 || y < 1 || x >= f.w - 1 || y >= f.h - 1) return false;
    const [r, g, b] = rgbAt(f, x, y);
    if (!want(r, g, b)) return false;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const [r2, g2, b2] = rgbAt(f, x + dx, y + dy);
        if (Math.abs(r2 - r) > PIXEL_TOLERANCE || Math.abs(g2 - g) > PIXEL_TOLERANCE || Math.abs(b2 - b) > PIXEL_TOLERANCE) return false;
    }
    return true;
}

/** The pixel nearest the seed, inside `within`, of the wanted color and with 8 neighbors of the same color. Null when there is none. */
export function findSteadyPixel(f: Frame, seed: Spot, within: Area, want: Want): PixelCheck | null {
    const x0 = Math.max(0, px(within.x, f.w)), x1 = Math.min(f.w - 1, px(within.x + within.w, f.w));
    const y0 = Math.max(0, px(within.y, f.h)), y1 = Math.min(f.h - 1, px(within.y + within.h, f.h));
    const sx = Math.min(x1, Math.max(x0, px(seed.x, f.w))), sy = Math.min(y1, Math.max(y0, px(seed.y, f.h)));
    const maxR = Math.max(sx - x0, x1 - sx, sy - y0, y1 - sy);
    for (let r = 0; r <= maxR; r++) {
        for (let dy = -r; dy <= r; dy++) {
            const edge = Math.abs(dy) === r;
            for (let dx = -r; dx <= r; dx += edge ? 1 : 2 * r || 1) {
                const x = sx + dx, y = sy + dy;
                if (x < x0 || x > x1 || y < y0 || y > y1 || !steady(f, x, y, want)) continue;
                // Back to percent so that px() gives this pixel again
                const at = { x: Math.round(x / f.w * 10000) / 100, y: Math.round(y / f.h * 10000) / 100 };
                if (px(at.x, f.w) !== x || px(at.y, f.h) !== y) continue;
                return { at, rgb: hexAt(f, at) };
            }
        }
    }
    return null;
}

/** Problems when a pixel set also matches a screen it must not: Play on a game screen, or the game on the main menu. */
export function falseMatches(sets: { play: PixelCheck[]; inGame: PixelCheck[]; }, frames: Partial<Record<State, Frame>>): string[] {
    const problems: string[] = [];
    const check = (name: string, set: PixelCheck[], states: State[]) => {
        for (const s of states) {
            const f = frames[s];
            if (f && pixelsMatch(set.map(c => hexAt(f, c.at)), set, PIXEL_TOLERANCE)) problems.push(`The ${name} pixels also match ${STATE_NAMES[s]}.`);
        }
    };
    check("Play", sets.play, ["inventory", "buffsOpen", "buffsClosed", "inGame"]);
    check("in-game", sets.inGame, ["menu"]);
    return problems;
}
