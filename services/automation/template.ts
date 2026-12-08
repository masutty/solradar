/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import type { CheckText, GameLayout, OnFail, Routine } from "../../stores/AutomationStore";
import { effectiveLayout, layoutProblem } from "./layout";
import { sizeMismatch } from "./match";

export const TEMPLATE_ROUTINE_ID = "sols-rng-pop";
// Bump when the template's steps change: a stored copy with an older rev is replaced
export const TEMPLATE_REV = 14;

const stop = (reason: string): OnFail => ({ action: "stop", reason });

/** The buff tile height in pixels of the 1920x1009 frame the built-in pictures were cut from. */
export const BUILTIN_TILE_PX = 5.3 * 1009 / 100;

/** Pictures that come with the plugin, cut from a 1920x1009 frame. A step that names one needs no picture from the user. */
export const BUILTIN_PICTURES: Record<string, string> = {
    "buff-bar-plus-2": "iVBORw0KGgoAAAANSUhEUgAAABIAAAASCAIAAADZrBkAAAAAAXNSR0IArs4c6QAAAARnQU1BAACxjwv8YQUAAAAJcEhZcwAADsIAAA7CARUoSoAAAAHtSURBVDhPfZPdbtowHMV7i+vE+XCcOCEJwcTZECla1ZeoilSxTWTSkotWKly0D9KLXvahxqi4pBQQ18C2d5iS8NU2VDrKheWfz/k7x0eirwm1VGL2LRDDAtNeCx+JG+AglpGwqkJXga4KPZxhfgps4WIx7biigLIEKCoZInSUNfbeTfRJLqGmwSoGtgQsBKtYqGrAlLKQG8MtIwUGbXrl0xptelJgQE8pmQjYkugTxNOzUiy32sdw3WolX/vDQStu488mcOSShaCnIk5QFqF4NhI6US8ZTcZRLyENGzhSZqXlVim2tTqE6aEDq+pxRU6tttg2pBJQXLdI6JDQcc94cnc9nc+Su2v3jBsnLg1dvW7pdXszWxYS+cRsehdxu9ONo14S317dPz4sVsv7x4f49irqxlE3vky+WWFF5YbM9XVIievlL6w/HIwm49FkPJ3PFqvln39/F6vldD7LF/vDgXNaw5yKnrr+Acgn9AO3XtLpxhdxmzY95BPZ13c3+cFs+SKuW3JAX3XywE0+R92EhM5+e/awTb92WMPu3PwcvTx3bmLSsNOtBdg7N/WTef7j8tfT7/PvLYUZaRXfYkVVFplGuGU2KvTEQ56Wtt5VIMvgNyF3GMPAkUFZEhiWAl3kRGAaoAhQlD82gWn/AT5frA2bGdO3AAAAAElFTkSuQmCC",
};

/** The "Pop potion (Sol's RNG)" routine at this window size, from the preset overridden by the user's game layout. */
export function solsRngPopTemplate(layout: GameLayout | null = null, size?: { w: number; h: number; }): Routine {
    const L = effectiveLayout(layout, size);
    const { spot, area } = L;
    const AUTO_ROLL_AREA = area("AUTO_ROLL_AREA");
    const AUTO_ROLL_CLICK = { x: AUTO_ROLL_AREA.x + AUTO_ROLL_AREA.w / 2, y: AUTO_ROLL_AREA.y + AUTO_ROLL_AREA.h / 2 };
    const SLOT_CLICK = spot("SLOT_CLICK");
    const SLOT_NAME = area("SLOT_NAME");
    // The amount box keeps its value between items, so it is only clicked and typed when it does not already read the wanted amount
    const amountWrong = { area: area("AMOUNT_AREA"), text: { item: "amount" as const }, present: false };
    const guards: CheckText[] = [
        { kind: "checkText", area: area("ROLL_AREA"), text: { literal: "Roll" }, onFail: stop("Aura Storage is full") },
        { kind: "checkText", area: AUTO_ROLL_AREA, text: { literal: "Auto roll : ON" }, fixBySpot: AUTO_ROLL_CLICK, noSpend: true, onFail: stop("Could not turn auto roll on") },
    ];
    return {
        id: TEMPLATE_ROUTINE_ID,
        name: "Pop potion (Sol's RNG)",
        pickedAt: { ...L.pickedAt },
        rev: TEMPLATE_REV,
        selectedInfo: area("SELECTED_INFO"),
        before: [
            { kind: "click", spot: spot("INVENTORY_BUTTON"), afterMs: 600, noSpend: true, when: { area: area("INVENTORY_TITLE"), text: { literal: "Inventory" }, present: false } },
            { kind: "waitText", area: area("INVENTORY_TITLE"), text: { literal: "Inventory" }, timeoutMs: 10_000, onFail: stop("The inventory did not open") },
            { kind: "click", spot: spot("ITEMS_TAB"), afterMs: 400, noSpend: true },
            { kind: "clickIfSeen", area: area("BUFF_PLUS_AREA"), image: { templateId: "buff-bar-plus-2" }, minScore: 0.9, noSpend: true },
            // Lets the bar finish opening before anything reads it
            { kind: "wait", ms: 400 },
        ],
        loop: {
            guards,
            perItem: [
                { kind: "click", spot: spot("SEARCH"), afterMs: 300, noSpend: true },
                { kind: "type", text: { item: "search" }, clearFirst: true, enterAfter: false },
                { kind: "wait", ms: 500 },
                { kind: "findSlot", nameArea: SLOT_NAME, clickSpot: SLOT_CLICK, pitchX: L.slotPitch, count: 6, text: { item: "name" }, timeoutMs: 10_000, onFail: { action: "skip", reason: "Out of the item" } },
                { kind: "click", spot: { ...SLOT_CLICK, slot: true }, afterMs: 300, noSpend: true },
                { kind: "checkText", area: { ...SLOT_NAME, slot: true }, text: { item: "name" }, onFail: stop("The selected slot is not the item") },
                { kind: "click", spot: spot("AMOUNT_CLICK"), afterMs: 200, noSpend: true, when: amountWrong },
                { kind: "type", text: { item: "amount" }, clearFirst: true, enterAfter: false, when: amountWrong },
                { kind: "checkText", area: area("AMOUNT_AREA"), text: { item: "amount" }, onFail: stop("Could not set the amount") },
                { kind: "click", spot: spot("USE"), afterMs: 0 },
                { kind: "waitImage", area: area("BUFF_BAR"), image: { item: "icon" }, until: "seen", minScore: 0.8, timeoutMs: 5000, grid: L.buffGrid, onFail: stop("Could not see the item icon after using it") },
            ],
        },
    };
}

/** The routine to run at this window size: a template the user did not edit is rebuilt for it, any other routine must have been set up at it. */
export function routineForSize(routine: Routine, layout: GameLayout | null, size: { w: number; h: number; }): Routine | { stop: string; } {
    if (routine.id === TEMPLATE_ROUTINE_ID && !routine.edited) return solsRngPopTemplate(layout, size);
    if (!sizeMismatch(size, routine.pickedAt)) return routine;
    return { stop: `Roblox is ${size.w}x${size.h}, the routine was set up at ${routine.pickedAt.w}x${routine.pickedAt.h}` };
}

/** Why a template the user did not edit cannot run at the size it was built for. Its own size, not the live one: an open editor holds a copy built at an older size. */
export function templateLayoutProblem(routine: Routine, layout: GameLayout | null): string | null {
    if (routine.id !== TEMPLATE_ROUTINE_ID || routine.edited) return null;
    return layoutProblem(layout, routine.pickedAt);
}
