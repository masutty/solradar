/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import type { WinInputCommand } from "../../native";
import { Native } from "../../utils";
import { PURCHASE_OPEN, USER_BACK, USER_MOVED } from "./disengage";
import { overlayNote } from "./overlay";

export type { Area, Grid, Spot, WinInputCommand } from "../../native";

/** Thrown to stop an automation run. `stop` is the reason. */
export interface Stop { stop: string; }

export function isStop(err: unknown): err is Stop {
    return typeof err === "object" && err !== null && typeof (err as Stop).stop === "string";
}

/** Sends one command to the input helper. Throws a `Stop` when the user is back, the run was replaced, or the helper says it failed. */
export async function call<T>(cmd: WinInputCommand): Promise<T> {
    const res = await Native.winInput(cmd);
    if (res.purchase) throw { stop: PURCHASE_OPEN } satisfies Stop;
    if (res.userBack) throw { stop: USER_BACK } satisfies Stop;
    if (res.userMoved) throw { stop: USER_MOVED } satisfies Stop;
    if (res.stale) throw { stop: "superseded" } satisfies Stop;
    if (!res.ok) throw { stop: res.error ?? "The input helper failed." } satisfies Stop;
    overlayNote(cmd, res);
    return res as T;
}
