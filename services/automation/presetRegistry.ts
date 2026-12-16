/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { sizeMismatch } from "./match";
import { type Preset, PRESETS } from "./presets";

type Size = { w: number; h: number; };

let custom: Preset[] = [];

/** The custom presets in use, one per size. They win over the shipped presets. */
export function setCustomPresets(list: Preset[]) {
    custom = list;
}

/** Every preset a lookup may use: custom first, then the shipped ones. */
export function allPresets(): Preset[] {
    return custom.length ? [...custom, ...PRESETS] : PRESETS;
}

// How much the taskbar may change the maximized window, as a part of its size
const MAX_DRIFT = 0.1;

/** True when `size` is a maximized window on `p`'s monitor, maybe a little off the window it was set up on because the taskbar changed. */
export function fitsWindow(p: Preset, size: Size): boolean {
    if (!sizeMismatch(size, p.client)) return true;
    const m = p.monitor;
    if (!m || size.w > m.w + 2 || size.h > m.h + 2) return false;
    // Maximized fills the monitor on one side, the taskbar takes the other
    if (Math.abs(size.w - m.w) > 2 && Math.abs(size.h - m.h) > 2) return false;
    return Math.abs(size.w - p.client.w) <= p.client.w * MAX_DRIFT && Math.abs(size.h - p.client.h) <= p.client.h * MAX_DRIFT;
}

const drift = (p: Preset, size: Size) => Math.abs(size.w - p.client.w) + Math.abs(size.h - p.client.h);

/** The preset for this maximized window: an own one first, then the one set up nearest to this size. The points are in percent, so they still fit. */
export function presetForWindow<T extends Preset>(list: T[], size: Size): T | null {
    const fits = list.filter(p => fitsWindow(p, size));
    const own = fits.filter(p => !PRESETS.includes(p));
    const pool = own.length ? own : fits;
    return pool.reduce<T | null>((best, p) => !best || drift(p, size) < drift(best, size) ? p : best, null);
}

/**
 * True when Roblox shows its own app pages and not a game. There its window has no title bar, so the client starts at the top of the
 * monitor and is taller than in any game. Its size tells nothing about a preset.
 */
export const isRobloxApp = (clientTop: number, monitorTop: number) => clientTop - monitorTop < 8;

/** Says which own preset fits this window but is not selected, or null. `list` holds the ones not in use. */
export function notSelectedNote(list: Preset[], size: Size): string | null {
    const p = presetForWindow(list, size);
    return p && `${p.name} fits this window, but it is not selected. Select it on the Game page.`;
}

// A smaller change moves every point by a few pixels at most, less than any button forgives
const NOTICE_DRIFT = 0.015;

/** The window size `p` was set up on when the maximized window now differs from it enough to matter, else null. Clicks still work; setting it up again makes them exact. */
export function windowDrift(p: Preset, size: Size): Size | null {
    if (!fitsWindow(p, size)) return null;
    return Math.abs(size.w / p.client.w - 1) > NOTICE_DRIFT || Math.abs(size.h / p.client.h - 1) > NOTICE_DRIFT ? { w: p.client.w, h: p.client.h } : null;
}

/** A warning when the window changed since `p` was set up. It never blocks. */
export function driftNote(p: Preset, size: Size): string | null {
    return windowDrift(p, size) ? `The Roblox window changed size since ${p.name} was set up, maybe because the taskbar changed. It still works. If a click misses, run the guided setup again.` : null;
}
