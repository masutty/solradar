/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// No Vencord imports here, so the node tests can load this file
import type { Item, Plan, PlanItem } from "../../stores/AutomationStore";

/** One line while it runs. `left` is Infinity when the item has no limit. */
export type LineState = { items: { itemId: string; left: number; perUse: number; wait: boolean; out: boolean; }[]; };

/** The next potion a line needs: the first item that is not out and has some left. Null when the line is done. `wait` false means it is used one after another, so the line is free again right after. */
export function nextInLine(line: LineState): { itemId: string; amount: number; wait: boolean; } | null {
    const item = line.items.find(i => i.left > 0 && !i.out);
    return item ? { itemId: item.itemId, amount: Math.min(item.perUse, item.left), wait: item.wait } : null;
}

/** The state a plan starts a run with. */
export function startLines(plan: Plan): LineState[] {
    return plan.lines.map(line => ({ items: line.items.map(i => ({ itemId: i.itemId, left: i.limit ?? Infinity, perUse: i.perUse, wait: i.wait, out: false })) }));
}

/** True when the plan uses this item in a line or in its start list. */
export const planUses = (plan: Plan, itemId: string): boolean =>
    plan.startWith.some(s => s.itemId === itemId) || plan.lines.some(l => l.items.some(i => i.itemId === itemId));

const isCount = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n > 0;

/** Why a plan cannot run, or null. */
export function planProblem(plan: Plan, items: Item[]): string | null {
    if (!plan.lines.length) return "The routine has no lines";
    const started = new Set<string>();
    for (const s of plan.startWith) {
        const item = items.find(i => i.id === s.itemId);
        if (!item) return "Start with uses an item that no longer exists";
        if (started.has(s.itemId)) return `${item.name} is in Start with more than once`;
        started.add(s.itemId);
        if (!isCount(s.perUse)) return `${item.name}: the amount per use must be a whole number above 0`;
    }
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

/** The first item that a routine waits for whose effect cannot be watched: it has no icon (roll) or no duration (timer). Spam items never need either. */
export function waitNeed(plan: Plan, items: Item[]): { item: Item; need: "icon" | "duration"; } | null {
    for (const row of plan.lines.flatMap(l => l.items)) {
        if (!row.wait) continue;
        const item = items.find(i => i.id === row.itemId);
        if (!item) continue;
        if (item.lasts === "roll" && !item.icon) return { item, need: "icon" };
        if (item.lasts === "timer" && !(item.durationSec && item.durationSec > 0)) return { item, need: "duration" };
    }
    return null;
}

/** True when some routine waits for this item to end, so it needs its icon or its duration. */
export const isWaitedFor = (plans: Plan[], itemId: string): boolean =>
    plans.some(p => p.lines.some(l => l.items.some(i => i.itemId === itemId && i.wait)));

function qualifiers(it: PlanItem): string {
    const parts: string[] = [];
    if (!it.wait) parts.push("one after another");
    if (it.perUse > 1) parts.push(`${it.perUse} at a time`);
    if (it.limit !== null) parts.push(`up to ${it.limit}`);
    return parts.length ? ` (${parts.join(", ")})` : "";
}

/** The "In short" sentence of a plan. */
export function describePlan(plan: Plan, nameOf: (itemId: string) => string): string {
    const sentences: string[] = [];
    const start: string[] = [];
    if (plan.startWith.length) {
        const names = plan.startWith.map(s => nameOf(s.itemId) + (s.perUse > 1 ? ` (${s.perUse} at a time)` : ""));
        const list = names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0];
        start.push(`Start with ${list}, if you have them.`);
    }
    for (const line of plan.lines) {
        const [first, ...rest] = line.items;
        if (!first) continue;
        const per = first.perUse > 1 ? ` (${first.perUse} at a time)` : "";
        const limit = first.limit !== null ? ` (up to ${first.limit})` : "";
        const also = sentences.length ? "At the same time, " : "";
        if (first.wait) sentences.push(`${also}${sentences.length ? "keep" : "Keep"} ${nameOf(first.itemId)}${per} on${limit}, waiting for each to end.`);
        else sentences.push(`${also}${sentences.length ? "use" : "Use"} ${nameOf(first.itemId)}${per} one after another${limit}.`);
        if (rest.length) sentences.push(`When it runs out, use ${rest.map(i => nameOf(i.itemId) + qualifiers(i)).join(", then ")}.`);
    }
    return [...start, ...sentences].join(" ");
}
