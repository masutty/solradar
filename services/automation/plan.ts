/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// No Vencord imports here, so the node tests can load this file
import type { Item, ItemStep, Plan, PlanStep, StepMode } from "../../stores/AutomationStore";

const MODES: StepMode[] = ["once", "spam", "wait"];

export const WAIT_MAX_SECONDS = 3600;
export const NOTE_MAX = 80;
/** A test never waits longer than this on a wait step. */
export const TEST_WAIT_SECONDS = 10;

const isCount = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n > 0;
const isSeconds = (n: unknown): n is number => isCount(n) && n <= WAIT_MAX_SECONDS;

export const isItemStep = (s: PlanStep): s is ItemStep => s.kind === "item";

/** The id of the item a step names, or null for a step with no item. */
export const stepItemId = (s: PlanStep): string | null => s.kind === "item" || s.kind === "waitEnd" ? s.itemId : null;

/** True when the plan names this item in a step, to use it or to wait for it to end. */
export const planUses = (plan: Plan, itemId: string): boolean => plan.steps.some(s => stepItemId(s) === itemId);

/** The ids of the items the plan uses, once each, in order. An item that is only waited for is not used. */
export const usedItemIds = (plan: Plan): string[] => [...new Set(plan.steps.filter(isItemStep).map(s => s.itemId))];

/** How many uses of one item the plan makes, in the order the items first appear. Null when some step of the item has no limit. */
export function planTotals(plan: Plan): Map<string, number | null> {
    const totals = new Map<string, number | null>();
    for (const s of plan.steps) {
        if (!isItemStep(s)) continue;
        const uses = s.mode === "once" ? 1 : s.count;
        const before = totals.get(s.itemId);
        totals.set(s.itemId, before === null || uses === null ? null : (before ?? 0) + uses);
    }
    return totals;
}

/** The plan a test runs: every count is at most 2, and "all I have" is 2. A "once" step stays one use. A wait step is at most 10 seconds. */
export const capForTest = (plan: Plan): Plan => ({
    ...plan,
    steps: plan.steps.map((s): PlanStep => {
        if (s.kind === "wait") return { ...s, seconds: Math.min(s.seconds, TEST_WAIT_SECONDS) };
        if (s.kind !== "item" || s.mode === "once") return s;
        return { ...s, count: Math.min(s.count ?? 2, 2) };
    }),
});

function cleanStep(raw: any): PlanStep | null {
    switch (raw?.kind) {
        case "wait":
            return isSeconds(raw.seconds) ? { kind: "wait", seconds: raw.seconds } : null;
        case "waitEnd":
            return typeof raw.itemId === "string" ? { kind: "waitEnd", itemId: raw.itemId } : null;
        case "screenshot":
            return { kind: "screenshot", note: typeof raw.note === "string" ? raw.note.slice(0, NOTE_MAX) : "" };
        case undefined:
        case "item":
            break;
        default:
            return null;
    }
    if (typeof raw?.itemId !== "string" || !MODES.includes(raw.mode)) return null;
    if (raw.mode === "once") return { kind: "item", itemId: raw.itemId, mode: "once", count: null };
    if (raw.count !== null && !isCount(raw.count)) return null;
    return { kind: "item", itemId: raw.itemId, mode: raw.mode, count: raw.count };
}

// A routine of the lines model: its start items, then each line in order, each item in order
function stepsFromLines(raw: any): any[] {
    const steps: any[] = [];
    if (Array.isArray(raw.startWith)) {
        for (const s of raw.startWith) steps.push({ itemId: s?.itemId, mode: "once", count: null });
    }
    if (Array.isArray(raw.lines)) {
        for (const line of raw.lines) {
            if (!Array.isArray(line?.items)) continue;
            for (const it of line.items) steps.push({ itemId: it?.itemId, mode: it?.wait === false ? "spam" : "wait", count: it?.limit ?? null });
        }
    }
    return steps;
}

/** A stored routine as a valid plan, or null when it is not one. A routine of the lines model becomes steps, and `onMigrated` gets its name. */
export function cleanPlan(raw: any, onMigrated?: (name: string) => void): Plan | null {
    if (typeof raw?.id !== "string" || typeof raw.name !== "string") return null;
    let stored: unknown[];
    if (Array.isArray(raw.steps)) {
        stored = raw.steps;
    } else if (Array.isArray(raw.lines) || Array.isArray(raw.startWith)) {
        stored = stepsFromLines(raw);
        onMigrated?.(raw.name);
    } else {
        return null;
    }
    const steps = stored.map(cleanStep).filter((s): s is PlanStep => s !== null);
    // Ids of triggers that no longer exist stay, because the triggers may not have loaded yet
    const triggerIds: string[] = Array.isArray(raw.triggerIds) ? [...new Set<string>(raw.triggerIds.filter((id: unknown): id is string => typeof id === "string" && id !== ""))] : [];
    return { id: raw.id, name: raw.name, triggerIds, steps, ...(raw.disabled === true && { disabled: true }) };
}

/** The first item that a routine waits for whose effect cannot be watched: it has no icon (roll) or no duration (timer). A "wait until it ends" step always needs the icon. */
export function waitNeed(plan: Plan, items: Item[]): { item: Item; need: "icon" | "duration"; } | null {
    for (const step of plan.steps) {
        if (step.kind === "waitEnd") {
            const item = items.find(i => i.id === step.itemId);
            if (item && !item.icon) return { item, need: "icon" };
            continue;
        }
        if (step.kind !== "item" || step.mode !== "wait") continue;
        const item = items.find(i => i.id === step.itemId);
        if (!item) continue;
        if (item.lasts === "roll" && !item.icon) return { item, need: "icon" };
        if (item.lasts === "timer" && !(item.durationSec && item.durationSec > 0)) return { item, need: "duration" };
    }
    return null;
}

/** Why a plan cannot run, or null. With `waits` false, a "wait" step needs no icon or duration, as in a test that ends after the first use. */
export function planProblem(plan: Plan, items: Item[], waits = true): string | null {
    if (!plan.steps.length) return "The routine has no steps";
    for (const [n, step] of plan.steps.entries()) {
        if (step.kind === "wait") {
            if (!isSeconds(step.seconds)) return `Step ${n + 1}: the wait must be a whole number of seconds from 1 to ${WAIT_MAX_SECONDS}`;
            continue;
        }
        if (step.kind === "screenshot") continue;
        const item = items.find(i => i.id === step.itemId);
        if (!item) return `Step ${n + 1} uses an item that no longer exists`;
        if (step.kind === "waitEnd") {
            if (waits && !item.icon) return `Step ${n + 1} waits for ${item.name}, which has no buff icon`;
            continue;
        }
        if (step.mode !== "once" && step.count !== null && !isCount(step.count)) return `${item.name}: the number must be a whole number above 0`;
    }
    const needs = waits ? waitNeed(plan, items) : null;
    if (needs) return needs.need === "icon" ? `${needs.item.name} has no buff icon, so the end of its effect cannot be seen` : `${needs.item.name} has no duration`;
    return null;
}

/** True when some routine waits for this item to end, so it needs its icon or its duration. */
export const isWaitedFor = (plans: Plan[], itemId: string): boolean =>
    plans.some(p => p.steps.some(s => (s.kind === "waitEnd" || (s.kind === "item" && s.mode === "wait")) && s.itemId === itemId));

// Only the word Potion takes an s: "Heavenly Potion II" reads "Heavenly Potions II", other names stay as they are
const plural = (name: string, count: number | null): string => count === 1 ? name : name.replace(/\bPotion\b/, "Potions");

function sentence(step: PlanStep, nameOf: (itemId: string) => string, first: boolean): string {
    const use = first ? "Use" : "Then use";
    switch (step.kind) {
        case "wait": return `${first ? "Wait" : "Then wait"} ${step.seconds} ${step.seconds === 1 ? "second" : "seconds"}.`;
        case "waitEnd": return `${first ? "Wait" : "Then wait"} until ${nameOf(step.itemId)} ends.`;
        case "screenshot": return `${first ? "Take" : "Then take"} a screenshot${step.note.trim() ? ` ("${step.note.trim()}")` : ""}.`;
    }
    const name = nameOf(step.itemId);
    if (step.mode === "once") return `${use} 1 ${name} if you have it.`;
    const what = step.count === null ? `all your ${plural(name, null)}` : `${step.count} ${plural(name, step.count)}`;
    return `${use} ${what}, ${step.mode === "spam" ? "one after another" : "waiting for each to end"}.`;
}

/** The "In short" sentence of a plan. */
export function describePlan(plan: Plan, nameOf: (itemId: string) => string): string {
    if (!plan.steps.length) return "Add a step to see what this routine does.";
    return [...plan.steps.map((s, i) => sentence(s, nameOf, i === 0)), "Then stop."].join(" ");
}
