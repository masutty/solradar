/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import type { EnterGame } from "../../stores/AutomationStore";
import { DEFAULT_SIZE, NO_PRESET } from "./layout";
import { sizeMismatch } from "./match";
import { allPresets } from "./presetRegistry";

type Size = { w: number; h: number; };

export const NEEDS_ENTER_GAME = "Pick the Play button and something in the game first (Windows, Enter the game)";

/** True when both sets have at least one point, which Click Play and every routine need. */
export function hasEnterGame(e: EnterGame | undefined): e is EnterGame {
    return !!e && e.play.length > 0 && e.inGame.length > 0;
}

/** The size the pixels were picked at. An old save with no size counts as 1920x1009. */
export function pickedSize(e: EnterGame): Size {
    return e.pickedAt.w && e.pickedAt.h ? e.pickedAt : DEFAULT_SIZE;
}

/** The pixels for this window size: the user's when picked at it (an old save with no size counts as 1920x1009), else the preset's, else null. */
export function resolveEnterGame(user: EnterGame | undefined, size: Size, presets = allPresets()): (EnterGame & { source: "user" | "preset"; }) | null {
    if (hasEnterGame(user) && !sizeMismatch(pickedSize(user), size)) return { ...user, source: "user" };
    const preset = presets.find(p => p.enterGame && !sizeMismatch(size, p.client));
    return preset?.enterGame ? { ...preset.enterGame, pickedAt: preset.client, source: "preset" } : null;
}

/** Why a routine cannot enter the game at this window size, or null. */
export function enterGameBlock(user: EnterGame | undefined, size: Size, presets = allPresets()): string | null {
    if (resolveEnterGame(user, size, presets)) return null;
    return enterGameAnywhere(user, presets) ? NO_PRESET : NEEDS_ENTER_GAME;
}

/** True when pixels exist at some size, so a run may start and check the live size itself. */
export function enterGameAnywhere(user: EnterGame | undefined, presets = allPresets()): boolean {
    return hasEnterGame(user) || presets.some(p => p.enterGame);
}

/** How Click Play gets into the game at this size: with a pixel set, blocked, or by blind clicks when no pixels apply. Points picked at another size always block. */
export function enterDecision(saved: EnterGame | undefined, size: Size, presets = allPresets()): { set: NonNullable<ReturnType<typeof resolveEnterGame>>; } | { block: string; } | "blind" {
    const set = resolveEnterGame(saved, size, presets);
    if (set) return { set };
    if (saved && (saved.play.length || saved.inGame.length) && sizeMismatch(pickedSize(saved), size)) return { block: NO_PRESET };
    return "blind";
}
