/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// The Daily Rewards window, which the game opens by itself over the inventory
import type { Area, Spot } from "../../stores/AutomationStore";
import { mapBox, type Size } from "./guide/estimate";
import { looksLike } from "./match";

/** Where its title and its X are at this window size. It is centered and scales like the inventory. Measured on a 2560x1369 window. */
export function dailyWindow(size: Size): { title: Area; close: Spot; } {
    const x = mapBox({ x: 1411, y: 353, w: 14, h: 14 }, "inventory", size);
    return {
        title: mapBox({ x: 840, y: 345, w: 240, h: 36 }, "inventory", size),
        close: { x: x.x + x.w / 2, y: x.y + x.h / 2 },
    };
}

export const isDailyTitle = (reads: string[]) => reads.some(read => looksLike(read, "Daily Rewards"));
