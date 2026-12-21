/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Native } from "../../utils";
import { GameState, gameStateOf } from "./gameLog";

export interface GameWatch {
    /** Where the player is now, or null when the log cannot tell. Never throws. */
    read(): Promise<GameState | null>;
    /** When the state last changed, epoch ms. */
    since(): number;
}

// The log is named once the game has fully started, so a fresh Roblox may need a second look
const FIND_AGAIN_MS = 5_000;
const FIND_TRIES = 4;

/** Follows the log of one Roblox window. */
export async function watchGame(pid: number): Promise<GameWatch> {
    const find = () => Native.findRobloxLog(pid).catch(() => null);
    let name = await find();
    let tries = 1;
    let triedAt = Date.now();
    let state: GameState | null = null;
    let since = Date.now();
    return {
        async read() {
            if (!name && tries < FIND_TRIES && Date.now() - triedAt >= FIND_AGAIN_MS) {
                tries++;
                name = await find();
                triedAt = Date.now();
            }
            const lines = name ? await Native.readRobloxGameLines(name).catch(() => null) : null;
            const now = lines && gameStateOf(lines);
            if (now !== state) {
                state = now;
                since = Date.now();
            }
            return state;
        },
        since: () => since,
    };
}
