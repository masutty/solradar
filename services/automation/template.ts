/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import type { Area, CheckText, OnFail, Routine, Spot } from "../../stores/AutomationStore";

export const TEMPLATE_ROUTINE_ID = "sols-rng-pop";
// Bump when the template's steps change: a stored copy with an older rev is replaced
export const TEMPLATE_REV = 6;

const stop = (reason: string): OnFail => ({ action: "stop", reason });

const INVENTORY_BUTTON: Spot = { x: 1.72, y: 47.37 };
const INVENTORY_TITLE: Area = { x: 45.31, y: 24.28, w: 9.38, h: 3.96 };
const ITEMS_TAB: Spot = { x: 66.25, y: 29.83 };
const SEARCH: Spot = { x: 50.42, y: 32.9 };
export const SLOT_NAME: Area = { x: 41.82, y: 41.82, w: 4.79, h: 3.96 };
const SLOT_CLICK: Spot = { x: 44.22, y: 46.58 };
const SLOT_PITCH = 5.31;
// Only the white count text of the slot is compared, not the see-through tile
const SLOT_COUNT: Area = { x: 43.9, y: 45.6, w: 2.6, h: 2.2, slot: true };
export const AMOUNT_CLICK: Spot = { x: 29.48, y: 53.72 };
export const SELECTED_INFO: Area = { x: 25.5, y: 57.4, w: 14.1, h: 1.9 };
export const AMOUNT_AREA: Area = { x: 27.08, y: 51.93, w: 4.95, h: 3.77 };
const USE: Spot = { x: 35.52, y: 53.81 };
const ROLL_AREA: Area = { x: 47.66, y: 89.49, w: 4.69, h: 3.77 };
const AUTO_ROLL_AREA: Area = { x: 35.83, y: 89.69, w: 7.19, h: 3.57 };
const AUTO_ROLL_CLICK: Spot = { x: AUTO_ROLL_AREA.x + AUTO_ROLL_AREA.w / 2, y: AUTO_ROLL_AREA.y + AUTO_ROLL_AREA.h / 2 };
const BUFF_BAR: Area = { x: 60.4, y: 93.6, w: 39.6, h: 6.4 };
export const BUFF_GRID = { first: { x: 97.27, y: 95.94 }, pitchX: -2.79, cells: 20 };
// The stored icon: a strip from the clean middle of a cell, away from the countdown and the count (offsets from the cell start, percent of the client)
export const BUFF_ICON_STRIP = { dx: 0.16, w: 1.77, y: 96.33, h: 1.09 };
// The whole tile as the gallery shows it
export const BUFF_CELL_VIEW = { dx: -0.2, y: 94.3, h: 5.3 };
// Only where the collapsed bar shows its +, because across the whole bar the + scores 0.86 on the - of the open bar
const BUFF_PLUS_AREA: Area = { x: 78.02, y: 95.34, w: 1.77, h: 2.97 };

/** Pictures that come with the plugin, cut from a 1920x1009 frame. A step that names one needs no picture from the user. */
export const BUILTIN_PICTURES: Record<string, string> = {
    "buff-bar-plus": "iVBORw0KGgoAAAANSUhEUgAAABIAAAASCAIAAADZrBkAAAAAAXNSR0IArs4c6QAAAARnQU1BAACxjwv8YQUAAAAJcEhZcwAADsIAAA7CARUoSoAAAAHtSURBVDhPfZPdbtowHMV7i+vE+XCcOCEJwcTZECla1ZeoilSxTWTSkotWKly0D9KLXvahxqi4pBQQ18C2d5iS8NU2VDrKheWfz/k7x0eirwm1VGL2LRDDAtNeCx+JG+AglpGwqkJXga4KPZxhfgps4WIx7biigLIEKCoZInSUNfbeTfRJLqGmwSoGtgQsBKtYqGrAlLKQG8MtIwUGbXrl0xptelJgQE8pmQjYkugTxNOzUiy32sdw3WolX/vDQStu488mcOSShaCnIk5QFqF4NhI6US8ZTcZRLyENGzhSZqXlVim2tTqE6aEDq+pxRU6tttg2pBJQXLdI6JDQcc94cnc9nc+Su2v3jBsnLg1dvW7pdXszWxYS+cRsehdxu9ONo14S317dPz4sVsv7x4f49irqxlE3vky+WWFF5YbM9XVIievlL6w/HIwm49FkPJ3PFqvln39/F6vldD7LF/vDgXNaw5yKnrr+Acgn9AO3XtLpxhdxmzY95BPZ13c3+cFs+SKuW3JAX3XywE0+R92EhM5+e/awTb92WMPu3PwcvTx3bmLSsNOtBdg7N/WTef7j8tfT7/PvLYUZaRXfYkVVFplGuGU2KvTEQ56Wtt5VIMvgNyF3GMPAkUFZEhiWAl3kRGAaoAhQlD82gWn/AT5frA2bGdO3AAAAAElFTkSuQmCC",
};

/** The "Pop potion (Sol's RNG)" routine, with spots from a 1920x1009 maximized window. */
export function solsRngPopTemplate(): Routine {
    const guards: CheckText[] = [
        { kind: "checkText", area: ROLL_AREA, text: { literal: "Roll" }, onFail: stop("Aura Storage is full") },
        { kind: "checkText", area: AUTO_ROLL_AREA, text: { literal: "Auto roll : ON" }, fixBySpot: AUTO_ROLL_CLICK, noSpend: true, onFail: stop("Could not turn auto roll on") },
    ];
    return {
        id: TEMPLATE_ROUTINE_ID,
        name: "Pop potion (Sol's RNG)",
        pickedAt: { w: 1920, h: 1009 },
        rev: TEMPLATE_REV,
        selectedInfo: SELECTED_INFO,
        before: [
            { kind: "click", spot: INVENTORY_BUTTON, afterMs: 600, noSpend: true, when: { area: INVENTORY_TITLE, text: { literal: "Inventory" }, present: false } },
            { kind: "waitText", area: INVENTORY_TITLE, text: { literal: "Inventory" }, timeoutMs: 10_000, onFail: stop("The inventory did not open") },
            { kind: "click", spot: ITEMS_TAB, afterMs: 400, noSpend: true },
            { kind: "clickIfSeen", area: BUFF_PLUS_AREA, image: { templateId: "buff-bar-plus" }, minScore: 0.9, noSpend: true },
        ],
        loop: {
            guards,
            perItem: [
                { kind: "click", spot: SEARCH, afterMs: 300, noSpend: true },
                { kind: "type", text: { item: "search" }, clearFirst: true, enterAfter: false },
                { kind: "wait", ms: 500 },
                { kind: "findSlot", nameArea: SLOT_NAME, clickSpot: SLOT_CLICK, pitchX: SLOT_PITCH, count: 6, text: { item: "name" }, timeoutMs: 10_000, onFail: { action: "skip", reason: "Out of the item" } },
                { kind: "click", spot: { ...SLOT_CLICK, slot: true }, afterMs: 300, noSpend: true },
                { kind: "checkText", area: { ...SLOT_NAME, slot: true }, text: { item: "name" }, onFail: stop("The selected slot is not the item") },
                { kind: "click", spot: AMOUNT_CLICK, afterMs: 200, noSpend: true },
                { kind: "type", text: { item: "amount" }, clearFirst: true, enterAfter: false },
                // Roblox draws the typed number a moment later, and Teach waits the same before its pictures
                { kind: "wait", ms: 300 },
                { kind: "checkText", area: AMOUNT_AREA, text: { item: "amount" }, onFail: stop("Could not set the amount") },
                { kind: "click", spot: USE, afterMs: 0 },
                { kind: "waitChange", area: SLOT_COUNT, timeoutMs: 3000, onFail: stop("The item was not used") },
                { kind: "waitImage", area: BUFF_BAR, image: { item: "icon" }, until: "seen", minScore: 0.8, timeoutMs: 5000, grid: BUFF_GRID, onFail: stop("Could not see the item icon after using it") },
            ],
            afterRound: [
                { kind: "waitImage", area: BUFF_BAR, image: { item: "icon" }, until: "gone", minScore: 0.8, timeoutMs: 0, grid: BUFF_GRID, onFail: stop("The item effect never ended") },
            ],
        },
    };
}
