/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { routineProblem } from "../../services/automation/AutomationRunner";
import { planProblem } from "../../services/automation/plan";
import { TEMPLATE_ROUTINE_ID } from "../../services/automation/template";
import { AutomationStore, Item, Plan } from "../../stores/AutomationStore";

/** Why a routine cannot run. `itemId` is set when one item is the cause, so Fix can open it. */
export type PlanIssue = { message: string; itemId?: string; };

// The same checks as a real run, so the screens warn before the run refuses
export function planIssue(plan: Plan, items: Item[]): PlanIssue | null {
    const invalid = planProblem(plan, items);
    if (invalid) return { message: invalid };

    for (const { itemId } of plan.lines.flatMap(l => l.items)) {
        const item = items.find(i => i.id === itemId)!;
        if (!item.describe) return { message: `${item.name} has no description yet, so this routine cannot run.`, itemId };
        if (item.lasts === "roll" && !item.icon) return { message: `${item.name} has no buff icon yet, so this routine cannot run.`, itemId };
        if (item.lasts === "timer" && !(item.durationSec && item.durationSec > 0)) return { message: `${item.name} has no duration yet, so this routine cannot run.`, itemId };
    }

    const path = AutomationStore.routine(TEMPLATE_ROUTINE_ID);
    const broken = path ? routineProblem(path) : "the click path no longer exists";
    return broken ? { message: `The click path is not ready: ${broken}` } : null;
}

export const itemsOf = (plan: Plan, items: Item[]): Item[] =>
    plan.lines.flatMap(l => l.items).map(i => items.find(x => x.id === i.itemId)).filter((i): i is Item => !!i);

/** "Warp, then Transcendence and Heavenly II": each line joined with then, the lines joined with and. */
export function planLines(plan: Plan, items: Item[]): string {
    const name = (id: string) => items.find(i => i.id === id)?.name ?? "a missing item";
    return plan.lines.map(l => l.items.map(i => name(i.itemId)).join(", then ")).filter(Boolean).join(" and ");
}
