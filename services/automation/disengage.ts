/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Logger } from "../../logger";
import { Native } from "../../utils";

const logger = new Logger("SolRadar.Disengage");

export const USER_BACK = "you used the mouse or keyboard, so you are at the PC";
export const USER_MOVED = "you moved the mouse, so you are at the PC";

let warned = false;

/** Starts watching for real mouse and keyboard input. Anything real after this makes input automation stop. */
export async function armDisengage(): Promise<void> {
    const res = await Native.winInput({ op: "arm" });
    if (!res.ok) logger.warn(`Could not arm: ${res.error}`);
}

/** True when real input was seen since the last arm. */
export async function isUserBack(): Promise<boolean> {
    const res = await Native.winInput({ op: "idleInfo" });
    if (res.ok) return !!res.userBack;
    if (!warned) {
        warned = true;
        logger.warn(`Cannot tell if the user is back: ${res.error}`);
    }
    return false;
}
