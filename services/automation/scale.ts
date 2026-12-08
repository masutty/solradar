/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import type { Item } from "../../stores/AutomationStore";

/** How much to resize a picture cut where a buff tile was `capturedTilePx` tall, so it fits a tile `nowTilePx` tall. 1 when the capture tile is unknown or the ratio is within 0.02 of 1. */
export function pictureScale(capturedTilePx: number | undefined, nowTilePx: number): number {
    if (!capturedTilePx) return 1;
    const scale = nowTilePx / capturedTilePx;
    return Math.abs(scale - 1) <= 0.02 ? 1 : scale;
}

/** Gives the buff tile height `tilePx` to every item with an icon and no tile. Other items are returned as they are. */
export function withIconTiles(items: Item[], tilePx: number): Item[] {
    return items.map(i => i.icon && i.iconTilePx === undefined ? { ...i, iconTilePx: tilePx } : i);
}
