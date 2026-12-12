/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import type { Area, LayoutKey } from "../../../stores/AutomationStore";
import type { Parts } from "./derive";
import type { PartKey } from "./estimate";
import type { State } from "./pixels";

export const KEEP_MAXIMIZED = "Keep Roblox maximized and not full screen until the setup ends.";
export const MIN_BUFFS = 8;

export const PART_TEXT: Record<PartKey, { title: string; hint: string; }> = {
    ROLL_BTN: { title: "Box the Roll button", hint: "Edge to edge on its frame, the corner marks included. Not the counter under it." },
    INV_BTN: { title: "Box the inventory button", hint: "The button with the potion icon on the left, edge to edge on its frame." },
    INV_WIN: { title: "Box the inventory window", hint: "On its outer frame, from the top-left corner mark to the bottom-right one. Everything inside comes from this box." },
    BUFF_TILE: { title: "Box the rightmost buff", hint: "Edge to edge on the last buff at the bottom right. Its size sets the spacing of the buffs and where the + sits." },
};

/** Short names of the points in the check steps. */
export const POINT_LABELS: Record<LayoutKey, string> = {
    ROLL_AREA: "Roll text", AUTO_ROLL_AREA: "Auto roll button", INVENTORY_BUTTON: "Inventory click",
    INVENTORY_TITLE: "Title", ITEMS_TAB: "Items tab", SEARCH: "Search", SLOT_CLICK: "First slot", SLOT_NAME: "Slot name",
    SLOT_SECOND: "Second slot", SELECTED_INFO: "Item description, first line", AMOUNT_AREA: "Amount box", AMOUNT_CLICK: "Amount click",
    USE: "Use (never clicked)", BUFF_FIRST: "Rightmost buff", BUFF_PLUS_AREA: "+ button", BUFF_BAR: "Open buff bar",
};

export interface TourScreen {
    state: State;
    name: string;
    title: string;
    how: string;
    warnings: string[];
    /** Shown big and red at the top of the waiting card. */
    alert?: string;
    /** Marked in this order, each with its box already estimated. */
    parts: PartKey[];
    /** Checked together after the parts. */
    checks: LayoutKey[];
    /** Where the screen is read, and the word that proves it is this screen. */
    detect: (parts: Parts, points: Record<LayoutKey, Area | { x: number; y: number; }>) => { area: Area; word: string; };
}

const clip = (a: Area): Area => {
    const x = Math.max(0, a.x), y = Math.max(0, a.y);
    return { x, y, w: Math.min(100 - x, a.w - (x - a.x)), h: Math.min(100 - y, a.h - (y - a.y)) };
};

export const SCREENS: TourScreen[] = [
    {
        state: "menu", name: "Main menu", title: "Wait on the game menu",
        alert: "Do not click Play yet. The setup tells you when.",
        how: "The setup starts on the game menu, with the Play button. Nothing to mark here: the Play colors are found by themselves.",
        warnings: [KEEP_MAXIMIZED, "Past the menu already? Leave the game and join again. The setup waits, even while Roblox is on its home page."],
        parts: [], checks: [],
        // Menu buttons sit at fixed percents of the client. The white Changelogs text reads better than the colored Play.
        detect: () => ({ area: { x: 2.08, y: 81.5, w: 23.44, h: 15.6 }, word: "changelog" }),
    },
    {
        state: "inGame", name: "Game screen", title: "Press Play and close every window",
        how: "Press Play and wait until you are in the game. Close the inventory and any menu, so the Roll button shows.",
        warnings: [],
        parts: ["ROLL_BTN", "INV_BTN"], checks: ["ROLL_AREA", "AUTO_ROLL_AREA", "INVENTORY_BUTTON"],
        detect: parts => ({ area: clip(parts.ROLL_BTN), word: "roll" }),
    },
    {
        state: "inventory", name: "Inventory", title: "Open the Items tab and pick any item",
        how: "Open the inventory. It opens on Gear: click the Items tab, then any item, so the amount box and the Use button show. Nothing is used.",
        warnings: ["Scroll the item list to the top and leave the search box empty."],
        parts: ["INV_WIN"], checks: ["INVENTORY_TITLE", "ITEMS_TAB", "SEARCH", "SLOT_CLICK", "SLOT_NAME", "SLOT_SECOND", "SELECTED_INFO", "AMOUNT_AREA", "AMOUNT_CLICK", "USE"],
        // The Use button shows only on the Items tab with an item picked, so the Gear tab does not count
        detect: (_, points) => {
            const use = points.USE as { x: number; y: number; }, amount = points.AMOUNT_AREA as Area;
            return { area: clip({ x: use.x - amount.w * 0.7, y: amount.y, w: amount.w * 1.4, h: amount.h }), word: "use" };
        },
    },
    {
        state: "buffsClosed", name: "Buff bar, closed", title: "Close the inventory and the buff bar",
        how: "Close the inventory. If the buff bar is open, close it with its −, so the + shows.",
        warnings: [`Have at least ${MIN_BUFFS} buffs on, so the + sits where it does with many buffs.`],
        parts: ["BUFF_TILE"], checks: ["BUFF_FIRST", "BUFF_PLUS_AREA"],
        // The "+ N more" text under the +
        detect: (_, points) => {
            const p = points.BUFF_PLUS_AREA as Area;
            return { area: clip({ x: p.x - p.w * 0.6, y: p.y + p.h * 0.9, w: p.w * 2.2, h: p.h * 0.7 }), word: "more" };
        },
    },
    {
        state: "buffsOpen", name: "Buff bar, open", title: "Open the buff bar",
        how: "Open the buff bar with its +, so every buff shows.",
        warnings: [],
        parts: [], checks: ["BUFF_BAR"],
        // The "Total N buffs" text under the − moves with the number of buffs, so the whole row under the bar is read
        detect: (parts, points) => {
            const t = parts.BUFF_TILE, x = (points.AUTO_ROLL_AREA as Area).x;
            return { area: clip({ x, y: t.y + t.h * 0.78, w: t.x - x, h: t.h * 0.4 }), word: "buffs" };
        },
    },
];

export const BAR_NOTE = "The open bar must reach from here to the right edge. It grows left with more buffs, so keep it much wider than your buffs now.";
