/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { AutomationStore, Digit, Item } from "../../stores/AutomationStore";
import { findRobloxWindow } from "../WindowsAutoPlay";
import { cropPng } from "./crop";
import { armDisengage } from "./disengage";
import { call, isStop } from "./helper";
import { describeMatches, isTestItemName, NAME_VARIANTS, sizeMismatch, TEST_ITEMS_NOTE } from "./match";
import { routineRun } from "./RoutineRunState";
import { AMOUNT_AREA, BUFF_GRID, AMOUNT_CLICK, SELECTED_INFO, SLOT_NAME, solsRngPopTemplate, TEMPLATE_ROUTINE_ID } from "./template";

const DIGITS: Digit[] = ["1", "2", "3", "4", "5", "6", "7", "8", "9"];
const SETTLE_MS = 300;

// What the runner uses, from the stored template, so an edited template teaches the same boxes
function templateParts() {
    const stored = AutomationStore.routine(TEMPLATE_ROUTINE_ID);
    const steps = stored?.loop?.perItem ?? [];
    const check = steps.find(s => s.kind === "checkText" && "item" in s.text && s.text.item === "amount");
    const typed = steps.findIndex(s => s.kind === "type" && "item" in s.text && s.text.item === "amount");
    const before = typed > 0 ? steps[typed - 1] : undefined;
    const find = steps.find(s => s.kind === "findSlot");
    return {
        amountArea: check?.kind === "checkText" ? check.area : AMOUNT_AREA,
        amountClick: before?.kind === "click" ? before.spot : AMOUNT_CLICK,
        selectedInfo: stored?.selectedInfo ?? SELECTED_INFO,
        slotName: find?.kind === "findSlot" ? find.nameArea : SLOT_NAME,
        pickedAt: stored?.pickedAt ?? solsRngPopTemplate().pickedAt,
    };
}

/** The buff grid the runner searches, from the stored template. */
export function buffGrid() {
    const wait = AutomationStore.routine(TEMPLATE_ROUTINE_ID)?.loop?.perItem.find(s => s.kind === "waitImage");
    return (wait?.kind === "waitImage" && wait.grid) || BUFF_GRID;
}

export function pickedAtSize() {
    return templateParts().pickedAt;
}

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

        await call({ op: "snapshot", pid, look: true });
        const { texts } = await call<{ texts: string[][]; }>({ op: "readText", areas: [selectedInfo], variants: NAME_VARIANTS });
        const text = texts[0]?.map(t => t.trim()).find(Boolean);
        return text ? { text } : { error: "Nothing was read. Open the inventory with the item selected." };
    } catch (err) {
        return { error: isStop(err) ? err.stop : String(err) };
    }
}

/**
 * Types 1 to 9 into the amount box and stores each crop of the whole amount area, the same area the runner compares.
 * Refuses, typing nothing, unless the details panel shows the description of `item`. Never presses Enter and never clicks Use. Returns an error message, or null when done.
 */
export async function teachDigits(item: Item, onProgress: (done: number) => void): Promise<string | null> {
    try {
        // Arming and clicking would hit a run that is going
        if (routineRun.get().status === "running") return "A routine is running, stop it first.";
        if (!isTestItemName(item.readName)) return `${TEST_ITEMS_NOTE}.`;
        if (!item.describe) return `Set the description of ${item.name} first.`;
        const { amountArea, amountClick, selectedInfo, pickedAt } = templateParts();

        // The click on the Teach button must not count as the user coming back
        await armDisengage();

        const pid = await findRobloxWindow("", quiet);
        if (pid === null) return "Roblox is not running.";

        const size = await call<{ w: number; h: number; }>({ op: "info", pid });
        if (sizeMismatch(size, pickedAt)) return `Roblox is ${size.w}x${size.h}, but the spots were set up for ${pickedAt.w}x${pickedAt.h}. Maximize the window.`;

        await call({ op: "snapshot", pid });
        const { texts } = await call<{ texts: string[][]; }>({ op: "readText", areas: [selectedInfo], variants: NAME_VARIANTS });
        // The amount box belongs to the selected item, and only its description tells Lucky Potion from Lucky Potion L
        if (!describeMatches(texts[0], item.describe)) return `The selected item is not ${item.name}. Open the inventory and select it first.`;

        for (const [i, digit] of DIGITS.entries()) {
            onProgress(i);
            const click = await call<{ clicked?: boolean; }>({ op: "click", pid, fx: amountClick.x, fy: amountClick.y });
            if (!click.clicked) return "Roblox did not come to the front, so nothing was typed.";
            await call({ op: "type", pid, text: digit, clear: true, enter: false });
            await new Promise(r => setTimeout(r, SETTLE_MS));
            const frame = await call<{ w: number; h: number; png: string; }>({ op: "snapshot", pid, save: true });
            AutomationStore.setDigit(digit, await cropPng(frame, amountArea));
        }

        await call({ op: "type", pid, text: "1", clear: true, enter: false });
        onProgress(DIGITS.length);
        return null;
    } catch (err) {
        return isStop(err) ? err.stop : String(err);
    }
}
