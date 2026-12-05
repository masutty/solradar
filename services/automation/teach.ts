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
import { NAME_VARIANTS, nameMatches, sizeMismatch } from "./match";
import { AMOUNT_AREA, AMOUNT_CLICK, SLOT_NAME, solsRngPopTemplate, TEMPLATE_ROUTINE_ID } from "./template";

const DIGITS: Digit[] = ["1", "2", "3", "4", "5", "6", "7", "8", "9"];
const SETTLE_MS = 300;

// The area the runner compares, from the stored template, so an edited template teaches the same box
function amountArea() {
    const check = AutomationStore.routine(TEMPLATE_ROUTINE_ID)?.loop?.perItem.find(s => s.kind === "checkText" && "item" in s.text && s.text.item === "amount");
    return check?.kind === "checkText" ? check.area : AMOUNT_AREA;
}

const quiet = { logInfo() { }, logWarn() { } };

/**
 * Types 1 to 9 into the amount box and stores each crop of the whole amount area, the same area the runner compares.
 * Refuses, typing nothing, unless slot 1 shows `item`. Never presses Enter and never clicks Use. Returns an error message, or null when done.
 */
export async function teachDigits(item: Item, onProgress: (done: number) => void): Promise<string | null> {
    try {
        // The click on the Teach button must not count as the user coming back
        await armDisengage();

        const pid = await findRobloxWindow("", quiet);
        if (pid === null) return "Roblox is not running.";

        const size = await call<{ w: number; h: number; }>({ op: "info", pid });
        const { pickedAt } = solsRngPopTemplate();
        if (sizeMismatch(size, pickedAt)) return `Roblox is ${size.w}x${size.h}, but the spots were set up for ${pickedAt.w}x${pickedAt.h}. Maximize the window.`;

        await call({ op: "snapshot", pid });
        const { texts } = await call<{ texts: string[][]; }>({ op: "readText", areas: [SLOT_NAME], variants: NAME_VARIANTS });
        if (!nameMatches(texts[0], item.readName)) return `Slot 1 does not show ${item.readName}. Open the inventory with it selected in the first slot.`;

        const area = amountArea();
        for (const [i, digit] of DIGITS.entries()) {
            onProgress(i);
            const click = await call<{ clicked?: boolean; }>({ op: "click", pid, fx: AMOUNT_CLICK.x, fy: AMOUNT_CLICK.y });
            if (!click.clicked) return "Roblox did not come to the front, so nothing was typed.";
            await call({ op: "type", pid, text: digit, clear: true, enter: false });
            await new Promise(r => setTimeout(r, SETTLE_MS));
            const frame = await call<{ w: number; h: number; png: string; }>({ op: "snapshot", pid, save: true });
            AutomationStore.setDigit(digit, await cropPng(frame, area));
        }

        await call({ op: "type", pid, text: "1", clear: true, enter: false });
        onProgress(DIGITS.length);
        return null;
    } catch (err) {
        return isStop(err) ? err.stop : String(err);
    }
}
