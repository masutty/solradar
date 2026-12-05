/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { routineProblem } from "../../services/automation/AutomationRunner";
import { planProblem, waitNeed } from "../../services/automation/plan";
import { TEMPLATE_ROUTINE_ID } from "../../services/automation/template";
import { AutomationStore, Item, Plan } from "../../stores/AutomationStore";

// Why a routine cannot run. `itemId` is set when one item is the cause, so Fix can open it.
export type PlanIssue = { message: string; itemId?: string; };

// The same checks as a real run, so the screens warn before the run refuses
export function planIssue(plan: Plan, items: Item[]): PlanIssue | null {
    const invalid = planProblem(plan, items, false);
    if (invalid) return { message: invalid };

    for (const { itemId } of plan.steps) {
        const item = items.find(i => i.id === itemId)!;
        if (!item.describe) return { message: `${item.name} has no description yet, so this routine cannot run.`, itemId };
    }

    // Only a potion the routine waits for needs its icon or its duration
    const needs = waitNeed(plan, items);
    if (needs) return { message: `${needs.item.name} has no ${needs.need === "icon" ? "buff icon" : "duration"} yet, and this routine waits for it to end, so it cannot run.`, itemId: needs.item.id };

    const path = AutomationStore.routine(TEMPLATE_ROUTINE_ID);
    const broken = path ? routineProblem(path) : "the click path no longer exists";
    return broken ? { message: `The click path is not ready: ${broken}` } : null;
}

// Each item once, in the order of its first step
export const itemsOf = (plan: Plan, items: Item[]): Item[] =>
    [...new Set(plan.steps.map(s => s.itemId))].map(id => items.find(x => x.id === id)).filter((i): i is Item => !!i);

// "Lucky Potion, Heavenly Potion": the items of the steps, each once
export const planItemNames = (plan: Plan, items: Item[]): string =>
    [...new Set(plan.steps.map(s => items.find(i => i.id === s.itemId)?.name ?? "a missing item"))].join(", ");
