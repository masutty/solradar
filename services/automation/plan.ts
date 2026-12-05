/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// No Vencord imports here, so the node tests can load this file
import type { Item, Plan } from "../../stores/AutomationStore";

/** One line while it runs. `left` is Infinity when the item has no limit. */
export type LineState = { items: { itemId: string; left: number; perUse: number; out: boolean; }[]; };

/** The next potion a line needs: the first item that is not out and has some left. Null when the line is done. */
export function nextInLine(line: LineState): { itemId: string; amount: number; } | null {
    const item = line.items.find(i => i.left > 0 && !i.out);
    return item ? { itemId: item.itemId, amount: Math.min(item.perUse, item.left) } : null;
}

/** The state a plan starts a run with. */
export function startLines(plan: Plan): LineState[] {
    return plan.lines.map(line => ({ items: line.items.map(i => ({ itemId: i.itemId, left: i.limit ?? Infinity, perUse: i.perUse, out: false })) }));
}

const isCount = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n > 0;

/** Why a plan cannot run, or null. */
export function planProblem(plan: Plan, items: Item[]): string | null {
    if (!plan.lines.length) return "The routine has no lines";
    const seen = new Set<string>();
    for (const [n, line] of plan.lines.entries()) {
        if (!line.items.length) return `Line ${n + 1} has no items`;
        for (const it of line.items) {
            const item = items.find(i => i.id === it.itemId);
            if (!item) return `Line ${n + 1} uses an item that no longer exists`;
            if (seen.has(it.itemId)) return `${item.name} is used more than once`;
            seen.add(it.itemId);
            if (it.limit !== null && !isCount(it.limit)) return `${item.name}: the limit must be a whole number above 0`;
            if (!isCount(it.perUse)) return `${item.name}: the amount per use must be a whole number above 0`;
        }
    }
    return null;
}

function qualifiers(it: Plan["lines"][number]["items"][number]): string {
    const parts: string[] = [];
    if (it.perUse > 1) parts.push(`${it.perUse} at a time`);
    if (it.limit !== null) parts.push(`up to ${it.limit}`);
    return parts.length ? ` (${parts.join(", ")})` : "";
}

/** The "In short" sentence of a plan. */
export function describePlan(plan: Plan, nameOf: (itemId: string) => string): string {
    const sentences: string[] = [];
    for (const line of plan.lines) {
        const [first, ...rest] = line.items;
        if (!first) continue;
        const lead = sentences.length ? "At the same time, keep" : "Keep";
        const per = first.perUse > 1 ? ` (${first.perUse} at a time)` : "";
        const tail = first.limit !== null ? ` (up to ${first.limit})` : ", one after another";
        sentences.push(`${lead} ${nameOf(first.itemId)}${per} on${tail}.`);
        if (rest.length) sentences.push(`When it runs out, use ${rest.map(i => nameOf(i.itemId) + qualifiers(i)).join(", then ")}.`);
    }
    return sentences.join(" ");
}
