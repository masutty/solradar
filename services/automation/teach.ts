/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { AutomationStore } from "../../stores/AutomationStore";
import { findRobloxWindow } from "../WindowsAutoPlay";
import { call, isStop } from "./helper";
import { NAME_VARIANTS, sizeMismatch } from "./match";
import { routineRun } from "./RoutineRunState";
import { effectiveLayout as resolveEffective } from "./layout";
import { TEMPLATE_ROUTINE_ID } from "./template";

/** The positions in use: the user's game layout over the built-in ones. */
export const effectiveLayout = () => resolveEffective(AutomationStore.layout());

// What the runner uses, from the stored template
function templateParts() {
    const stored = AutomationStore.routine(TEMPLATE_ROUTINE_ID);
    const layout = effectiveLayout();
    return {
        selectedInfo: stored?.selectedInfo ?? layout.area("SELECTED_INFO"),
        pickedAt: stored?.pickedAt ?? layout.pickedAt,
    };
}

/** The buff grid the runner searches, from the stored template. */
export function buffGrid() {
    const wait = AutomationStore.routine(TEMPLATE_ROUTINE_ID)?.loop?.perItem.find(s => s.kind === "waitImage");
    return (wait?.kind === "waitImage" && wait.grid) || effectiveLayout().buffGrid;
}

export function pickedAtSize() {
    return templateParts().pickedAt;
}

export const COVERED = "Roblox is covered by another window. Bring it into view and try again.";

const quiet = { logInfo() { }, logWarn() { } };

/** Reads the first line of the details panel once, for the item editor. Never clicks, focuses or arms. Returns the text, or an error message. */
export async function readSelectedInfo(): Promise<{ text: string; } | { error: string; }> {
    try {
        if (routineRun.get().status === "running") return { error: "A routine is running, stop it first." };
        const { selectedInfo, pickedAt } = templateParts();
        const pid = await findRobloxWindow("", quiet);
        if (pid === null) return { error: "Roblox is not running." };

        const size = await call<{ w: number; h: number; }>({ op: "info", pid });
        if (sizeMismatch(size, pickedAt)) return { error: `Roblox is ${size.w}x${size.h}, but the spots were set up for ${pickedAt.w}x${pickedAt.h}. Maximize the window.` };

        const shot = await call<{ visible?: boolean; }>({ op: "snapshot", pid, look: true });
        if (!shot.visible) return { error: COVERED };
        const { texts } = await call<{ texts: string[][]; }>({ op: "readText", areas: [selectedInfo], variants: NAME_VARIANTS });
        const text = texts[0]?.map(t => t.trim()).find(Boolean);
        return text ? { text } : { error: "Nothing was read. Open the inventory with the item selected." };
    } catch (err) {
        return { error: isStop(err) ? err.stop : String(err) };
    }
}
