/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Logger } from "../../logger";
import { Native } from "../../utils";
import { PURCHASE_OPEN } from "./history";

const logger = new Logger("SolRadar.Disengage");

export { PURCHASE_OPEN };
export const USER_BACK = "you used the mouse or keyboard, so you are at the PC";
export const USER_MOVED = "you moved the mouse, so you are at the PC";
export const CANT_WATCH = "the input helper cannot watch for your mouse and keyboard";

let purchaseReported = false;

/** True the first time after an arm. The routine and the Play click can both hit the same purchase window, and it is reported once. */
export function claimPurchaseReport(): boolean {
    if (purchaseReported) return false;
    purchaseReported = true;
    return true;
}

let graceUntil = 0;

/** How long real input still does not count. Nothing may be clicked before it is 0, or the click could meet a moving mouse. */
export const graceLeft = () => Math.max(0, graceUntil - Date.now());

/** Starts watching for real mouse and keyboard input. Anything real after this, and after `graceMs`, makes input automation stop. */
export async function armDisengage(graceMs = 0): Promise<void> {
    purchaseReported = false;
    graceUntil = Date.now() + graceMs;
    const res = await Native.winInput({ op: "arm", graceMs });
    if (!res.ok) logger.warn(`Could not arm: ${res.error}`);
}

/** Stops watching and removes the hooks. A later arm starts them again. */
export async function disarmDisengage(): Promise<void> {
    const res = await Native.winInput({ op: "disarm" });
    if (!res.ok) logger.warn(`Could not disarm: ${res.error}`);
}

/**
 * Why input automation must stop right now, or null when it may go on. Fails closed: a helper that errors counts as a reason.
 * `strict` also demands an armed helper with a working hook, which a helper that was restarted mid-run is not.
 */
export async function stopReason(strict: boolean): Promise<string | null> {
    const res = await Native.winInput({ op: "idleInfo" });
    if (!res.ok) return `${CANT_WATCH}: ${res.error}`;
    if (res.userBack) return USER_BACK;
    if (res.purchaseSeen) return PURCHASE_OPEN;
    if (strict && !(res.armed && res.hookAlive)) return CANT_WATCH;
    return null;
}
