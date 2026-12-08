/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { AutomationStore } from "../../stores/AutomationStore";
import { findRobloxWindow } from "../WindowsAutoPlay";
import { call, isStop } from "./helper";
import { NAME_VARIANTS } from "./match";
import { routineRun } from "./RoutineRunState";
import { effectiveLayout as resolveEffective, layoutProblem } from "./layout";
import { TEMPLATE_ROUTINE_ID } from "./template";

/** The positions in use at the Roblox window size last read. */
export const effectiveLayout = () => resolveEffective(AutomationStore.layout(), AutomationStore.currentSize());

/** The buff grid the runner searches, from the stored template. */
export function buffGrid() {
    const wait = AutomationStore.routine(TEMPLATE_ROUTINE_ID)?.loop?.perItem.find(s => s.kind === "waitImage");
    return (wait?.kind === "waitImage" && wait.grid) || effectiveLayout().buffGrid;
}

export const COVERED = "Roblox is covered by another window. Bring it into view and try again.";

const quiet = { logInfo() { }, logWarn() { } };

/** Reads the first line of the details panel once, for the item editor. Never clicks, focuses or arms. Returns the text, or an error message. */
export async function readSelectedInfo(): Promise<{ text: string; } | { error: string; }> {
    try {
        if (routineRun.get().status === "running") return { error: "A routine is running, stop it first." };
        const pid = await findRobloxWindow("", quiet);
        if (pid === null) return { error: "Roblox is not running." };

        const size = await call<{ w: number; h: number; minimized?: boolean; }>({ op: "info", pid });
        if (size.minimized) return { error: "Roblox is minimized. Restore it first." };
        AutomationStore.noteSize(size);
        const blocked = layoutProblem(AutomationStore.layout(), size);
        if (blocked) return { error: blocked };
        // What the runner uses, from the stored template
        const selectedInfo = AutomationStore.routine(TEMPLATE_ROUTINE_ID)?.selectedInfo ?? effectiveLayout().area("SELECTED_INFO");

        const shot = await call<{ visible?: boolean; }>({ op: "snapshot", pid, look: true });
        if (!shot.visible) return { error: COVERED };
        const { texts } = await call<{ texts: string[][]; }>({ op: "readText", areas: [selectedInfo], variants: NAME_VARIANTS });
        const text = texts[0]?.map(t => t.trim()).find(Boolean);
        return text ? { text } : { error: "Nothing was read. Open the inventory with the item selected." };
    } catch (err) {
        return { error: isStop(err) ? err.stop : String(err) };
    }
}
