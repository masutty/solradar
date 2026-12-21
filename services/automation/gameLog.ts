/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/**
 * Where the player is, from the lines Roblox logs for the game. The idea to tell the menu from the game this way comes from
 * ManasAarohi1/MMacro (GPL-3.0). `unsure` is a game with no aura equipped, which the menu can log too.
 */
export type GameState = "loading" | "menu" | "game" | "unsure" | "left";

/** Reads the state the last line leaves. Lines before the last join are from another server, so they do not count. Null when no line says anything. */
export function gameStateOf(lines: readonly string[]): GameState | null {
    let state: GameState | null = null;
    for (const line of lines) {
        if (line.includes("! Joining game")) state = "loading";
        else if (line.includes("Client:Disconnect")) state = "left";
        else {
            const shows = presenceOf(line);
            if (shows === "In Main Menu") state = "menu";
            else if (shows === "Equipped _None_") state = state === "game" ? "game" : "unsure";
            else if (shows?.startsWith('Equipped "')) state = "game";
        }
    }
    return state;
}

function presenceOf(line: string): string | null {
    const at = line.indexOf("[BloxstrapRPC]");
    if (at < 0) return null;
    try {
        const state = JSON.parse(line.slice(at + "[BloxstrapRPC]".length))?.data?.state;
        return typeof state === "string" ? state.trim() : null;
    } catch {
        return null;
    }
}

// After a click, the menu needs this long to go away
const AFTER_CLICK_MS = 2_000;
// The menu slides in, so its Play spot is clicked only after this. Then the same spot again every so often.
const MENU_FIRST_MS = 3_000;
const MENU_GAP_MS = 8_000;
const MENU_CLICKS = 5;
// With nothing to go by, Play may stay unseen this long before blind clicks start
const BLIND_AFTER_MS = 25_000;
const BLIND_AFTER_LOADING_MS = 90_000;
const BLIND_GAP_MS = 3_000;
export const BLIND_CLICKS = 3;
const TOTAL_MS = 60_000;
const LOADING_TOTAL_MS = 180_000;
// A change of server logs a disconnect right before the join
const LEFT_MS = 5_000;
// The log knows first, and a picture taken then would show the menu fading out
const SHOWN_MS = 4_000;

export interface PlayLook {
    log: GameState | null;
    /** How long the log has said this. */
    logForMs: number;
    waitedMs: number;
    sinceClickMs: number;
    /** Roblox is in plain sight. */
    visible: boolean;
    seesGame: boolean;
    seesPlay: boolean;
    /** Play was recognized on this or an earlier look. */
    playSeen: boolean;
    menuClicks: number;
    blindClicks: number;
}

export type PlayMove = "inGame" | "left" | "click" | "menuClick" | "blindClick" | "giveUp" | "wait";

/** What to do next to get from the Play menu into the game. */
export function playMove(l: PlayLook): PlayMove {
    if (l.visible && l.seesGame) return "inGame";
    if (l.log === "game") return l.visible && l.logForMs < SHOWN_MS ? "wait" : "inGame";
    if (l.log === "left" && l.logForMs >= LEFT_MS) return "left";

    const loading = l.log === "loading";
    if (loading ? l.waitedMs >= LOADING_TOTAL_MS : (l.log === null ? l.waitedMs : l.logForMs) >= TOTAL_MS) return "giveUp";

    if (!l.visible || l.sinceClickMs < AFTER_CLICK_MS) return "wait";
    if (l.seesPlay) return "click";
    if (l.log === "menu") return l.logForMs >= MENU_FIRST_MS && l.sinceClickMs >= MENU_GAP_MS && l.menuClicks < MENU_CLICKS ? "menuClick" : "wait";

    const blindAfter = loading ? BLIND_AFTER_LOADING_MS : BLIND_AFTER_MS;
    if ((l.log === null || loading) && !l.playSeen && l.waitedMs >= blindAfter && l.sinceClickMs >= BLIND_GAP_MS && l.blindClicks < BLIND_CLICKS) return "blindClick";
    return "wait";
}
