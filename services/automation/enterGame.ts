/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { settings } from "../../settings";
import { Area, AutomationStore, EnterGame, PixelCheck } from "../../stores/AutomationStore";
import type { WinInputCommand } from "./helper";
import { NAME_VARIANTS, PIXEL_TOLERANCE, pixelsMatch, readsRoll, standsOut } from "./match";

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

// Far enough to leave the letter or icon the point is on, in percent of the window
const AROUND = [[-1.2, 0], [1.2, 0], [0, -2], [0, 2]];

/**
 * Whether the last snapshot shows the game. The white points alone are not enough: the game can flash the whole screen white,
 * also over the Play menu, so each point must also stand out from what is around it.
 */
export async function seesGame(send: Send, reads: EnterReads, enter: EnterGame): Promise<boolean> {
    if (!seesPixels(reads.inGame, enter.inGame)) return false;
    for (const { at, rgb } of enter.inGame) {
        const around: string[] = [];
        for (const [dx, dy] of AROUND) around.push((await send({ op: "pixel", at: { x: clamp(at.x + dx), y: clamp(at.y + dy) } })).rgb);
        if (!standsOut(around, rgb)) return false;
    }
    return true;
}

const clamp = (percent: number) => Math.min(100, Math.max(0, percent));

export const seesPixels = (reads: string[], checks: PixelCheck[]) => pixelsMatch(reads, checks, PIXEL_TOLERANCE);

// Wide enough for the Roll, Auto roll and Quick roll buttons at any window size, so it needs no preset
const ROLL_STRIP: Area = { x: 28, y: 84, w: 44, h: 12 };

/** Reads the last snapshot for the Roll button. For a window no preset fits. */
export async function seesRoll(send: Send): Promise<boolean> {
    const { texts } = await send({ op: "readText", areas: [ROLL_STRIP], variants: NAME_VARIANTS });
    return readsRoll(texts[0]);
}

/** Saves the pixels and moves the Play click spot to the first Play point. */
export function saveEnterGame(enter: EnterGame): void {
    AutomationStore.saveEnterGame(enter);
    const first = enter.play[0];
    if (first) {
        settings.store.winPlayX = first.at.x;
        settings.store.winPlayY = first.at.y;
    }
}
