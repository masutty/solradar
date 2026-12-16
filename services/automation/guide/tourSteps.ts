/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import type { Area, LayoutKey } from "../../../stores/AutomationStore";
import { NAME_VARIANTS, type OcrVariant } from "../match";
import type { Parts } from "./derive";
import type { PartKey } from "./estimate";
import type { State } from "./pixels";

export const KEEP_MAXIMIZED = "Keep Roblox maximized and not full screen until the setup ends.";
export const MIN_BUFFS = 8;

export const PART_TEXT: Record<PartKey, { title: string; hint: string; }> = {
    ROLL_BTN: { title: "Box the Roll button", hint: "Edge to edge on its frame, the corner marks included. Not the counter under it." },
    INV_BTN: { title: "Box the inventory button", hint: "The button with the potion icon on the left, edge to edge on its frame." },
    INV_WIN: { title: "Box the inventory window", hint: "From the line under the Inventory title to the bottom-right corner. Leave the title bar out. Everything inside comes from this box." },
    BUFF_TILE: { title: "Box the rightmost buff", hint: "Edge to edge on the last buff at the bottom right. Its size sets the spacing of the buffs and where the + sits." },
};

/** Short names of the points in the check steps. */
export const POINT_LABELS: Record<LayoutKey, string> = {
    ROLL_AREA: "Roll text", AUTO_ROLL_AREA: "Auto roll button", INVENTORY_BUTTON: "Inventory click",
    INVENTORY_TITLE: "Title", ITEMS_TAB: "Items tab", SEARCH: "Search", SLOT_CLICK: "First slot", SLOT_NAME: "Slot name",
    SLOT_SECOND: "Second slot", SELECTED_INFO: "Item description, first line", AMOUNT_AREA: "Amount box", AMOUNT_CLICK: "Amount click",
    USE: "Use button", BUFF_FIRST: "Rightmost buff", BUFF_PLUS_AREA: "+ button", BUFF_BAR: "Open buff bar",
};

export interface TourScreen {
    state: State;
    name: string;
    /** The player's turn to get to this screen: the action as the title. None on the screen the setup starts on. */
    turn?: { title: string; body: string; wait: string; forMe?: { label: string; clicks: ("PLAY" | LayoutKey)[]; }; };
    /** The card while the setup works on this screen: a fixed title and its jobs, each running then done. */
    progress: { title: string; waiting: string; seen: string; reading: string; read: string; };
    warnings: string[];
    /** Plain text under the title of the first card, when the game was not opened again for the setup. */
    note?: string;
    /** Shown big and red at the top of the waiting card. */
    alert?: string;
    /** Marked in this order, each with its box already estimated. */
    parts: PartKey[];
    /** Checked together after the parts. */
    checks: LayoutKey[];
    /** Where the screen is read, and the word that proves it is this screen. */
    detect: (parts: Parts, points: Record<LayoutKey, Area | { x: number; y: number; }>) => Detect;
}

export interface Detect {
    area: Area;
    word: string;
    /** Finds the word in a read, when its usual misreads count too. */
    match?: RegExp;
    /** How the area is prepared for the OCR, when the usual ways are not enough. */
    variants?: OcrVariant[];
}

// A lone short word is hard for the OCR: no single scale reads it at every window size. Measured on the shots in tools/presets.
const USE_VARIANTS: OcrVariant[] = [...NAME_VARIANTS, { prep: "invert", scale: 2 }, { prep: "stretch", scale: 2 }, { prep: "invert", scale: 3 }];
const USE_WORD = /\b(use|u5e|[l1i|]?j[s5]e|lise)\b/i;

const clip = (a: Area): Area => {
    const x = Math.max(0, a.x), y = Math.max(0, a.y);
    return { x, y, w: Math.min(100 - x, a.w - (x - a.x)), h: Math.min(100 - y, a.h - (y - a.y)) };
};

export const SCREENS: TourScreen[] = [
    {
        state: "menu", name: "Main menu",
        progress: { title: "Getting Roblox ready", waiting: "Waiting for the game menu", seen: "On the game menu", reading: "Reading the Play colors", read: "Play colors saved" },
        alert: "Do not click Play yet. The setup tells you when.",
        warnings: [],
        note: "Already in the game? Leave it and join again. The setup waits for this menu.",
        parts: [], checks: [],
        // The white Changelogs text reads better than the colored Play. Some room around it, so a menu a little off still counts; the player can move the box.
        // Not much more: the OCR reads it scaled up, three times per round
        detect: () => ({ area: { x: 1, y: 76, w: 29, h: 22 }, word: "changelog" }),
    },
    {
        state: "inGame", name: "Game screen",
        turn: { title: "Click Play in Roblox", body: "The setup goes on by itself once the game loads. Keep every window closed, so the Roll button shows.", wait: "Waiting until you load into the game", forMe: { label: "Click Play for me", clicks: ["PLAY"] } },
        progress: { title: "Getting the game screen", waiting: "Waiting until you load into the game", seen: "Game loaded", reading: "Reading the game screen", read: "Game screen read" },
        warnings: [],
        parts: ["ROLL_BTN", "INV_BTN"], checks: ["ROLL_AREA", "AUTO_ROLL_AREA", "INVENTORY_BUTTON"],
        detect: parts => ({ area: clip(parts.ROLL_BTN), word: "roll" }),
    },
    {
        state: "inventory", name: "Inventory",
        turn: { title: "Open the inventory on the Items tab", body: "It opens on Gears: click Items, then any item, so the amount box and the Use button show.", wait: "Waiting for the Items tab", forMe: { label: "Open it for me", clicks: ["INVENTORY_BUTTON", "ITEMS_TAB"] } },
        progress: { title: "Getting the inventory", waiting: "Waiting for the Items tab", seen: "Items tab open", reading: "Reading the inventory", read: "Inventory read" },
        warnings: ["Scroll the item list to the top and leave the search box empty."],
        parts: ["INV_WIN"], checks: ["INVENTORY_TITLE", "ITEMS_TAB", "SEARCH", "SLOT_CLICK", "SLOT_NAME", "SLOT_SECOND", "SELECTED_INFO", "AMOUNT_AREA", "AMOUNT_CLICK", "USE"],
        // The Use button shows only on the Items tab with an item picked, so the Gear tab does not count
        detect: (_, points) => {
            const use = points.USE as { x: number; y: number; }, amount = points.AMOUNT_AREA as Area;
            // Some room around the button, because this box is still an estimate
            return { area: clip({ x: use.x - amount.w, y: amount.y - amount.h * 0.25, w: amount.w * 1.85, h: amount.h * 1.5 }), word: "use", match: USE_WORD, variants: USE_VARIANTS };
        },
    },
    {
        state: "buffsClosed", name: "Buff bar, closed",
        turn: { title: "Close the inventory", body: "If the buff bar is open, close it with its −, so the + shows.", wait: "Waiting for the buff bar" },
        progress: { title: "Getting the buff bar", waiting: "Waiting for the buff bar", seen: "Buff bar closed", reading: "Reading the buff bar", read: "Buff bar read" },
        warnings: [`Have at least ${MIN_BUFFS} buffs on, so the + sits where it does with many buffs.`],
        parts: ["BUFF_TILE"], checks: ["BUFF_FIRST", "BUFF_PLUS_AREA"],
        // The "+ N more" text under the +
        detect: (_, points) => {
            const p = points.BUFF_PLUS_AREA as Area;
            return { area: clip({ x: p.x - p.w * 0.6, y: p.y + p.h * 0.9, w: p.w * 2.2, h: p.h * 0.7 }), word: "more" };
        },
    },
    {
        state: "buffsOpen", name: "Buff bar, open",
        turn: { title: "Open the buff bar with its +", body: "Every buff shows when it is open.", wait: "Waiting for the open bar", forMe: { label: "Open it for me", clicks: ["BUFF_PLUS_AREA"] } },
        progress: { title: "Getting the open bar", waiting: "Waiting for the open bar", seen: "Bar open", reading: "Reading the open bar", read: "Open bar read" },
        warnings: [],
        parts: [], checks: ["BUFF_BAR"],
        // The "Total N buffs" text under the − moves with the number of buffs, so the whole row under the bar is read
        detect: (parts, points) => {
            const t = parts.BUFF_TILE, { x } = points.AUTO_ROLL_AREA as Area;
            return { area: clip({ x, y: t.y + t.h * 0.78, w: t.x - x, h: t.h * 0.4 }), word: "buffs" };
        },
    },
];

export const BAR_NOTE = "The open bar must reach from here to the right edge. It grows left with more buffs, so keep it much wider than your buffs now.";
