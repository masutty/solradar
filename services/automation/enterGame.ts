/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { settings } from "../../settings";
import { AutomationStore, EnterGame, PixelCheck } from "../../stores/AutomationStore";
import type { WinInputCommand } from "./helper";
import { PIXEL_TOLERANCE, pixelsMatch } from "./match";

type Send = (cmd: WinInputCommand) => Promise<any>;

/** The color read at every point of both sets, in order. */
export type EnterReads = { play: string[]; inGame: string[]; };

/** Reads the color of every point on the last snapshot of the window. */
export async function readEnterGame(send: Send, enter: EnterGame): Promise<EnterReads> {
    const read = async (checks: PixelCheck[]) => {
        const reads: string[] = [];
        for (const { at } of checks) reads.push((await send({ op: "pixel", at })).rgb);
        return reads;
    };
    return { play: await read(enter.play), inGame: await read(enter.inGame) };
}

export const seesPixels = (reads: string[], checks: PixelCheck[]) => pixelsMatch(reads, checks, PIXEL_TOLERANCE);

/** Saves the pixels and moves the Play click spot to the first Play point. */
export function saveEnterGame(enter: EnterGame): void {
    AutomationStore.saveEnterGame(enter);
    const first = enter.play[0];
    if (first) {
        settings.store.winPlayX = first.at.x;
        settings.store.winPlayY = first.at.y;
    }
}
