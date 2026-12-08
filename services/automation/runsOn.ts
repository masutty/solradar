/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// No Vencord imports here, so the node tests can load this file
import type { Plan } from "../../stores/AutomationStore";

/** What an older version stored in a trigger: the routine to run once the biome was confirmed. */
export type LegacyAutomation = { triggerId: string; enabled: boolean; planId: string; };

/** The routine that runs on this trigger. A trigger runs at most one. */
export const planForTrigger = (plans: Plan[], triggerId: string): Plan | undefined =>
    plans.find(p => p.triggerIds.includes(triggerId));

/** The routine that runs when this trigger fires: the one that holds it, unless it is turned off. */
export function runningPlanForTrigger(plans: Plan[], triggerId: string): Plan | undefined {
    const plan = planForTrigger(plans, triggerId);
    return plan && !plan.disabled ? plan : undefined;
}

/** Trigger id -> name of the routine that holds it, leaving out `exceptPlanId` (the routine being edited). */
export function takenTriggers(plans: Plan[], exceptPlanId: string): Map<string, string> {
    const taken = new Map<string, string>();
    for (const plan of plans) {
        if (plan.id === exceptPlanId) continue;
        for (const id of plan.triggerIds) if (!taken.has(id)) taken.set(id, plan.name);
    }
    return taken;
}

/** The ids of the triggers that still exist, in the routine's order. */
export const knownTriggerIds = (plan: Plan, exists: (id: string) => boolean): string[] => plan.triggerIds.filter(exists);

/**
 * Moves each enabled trigger setting of an older version into the routine it named.
 * A trigger that another routine already holds stays with that routine. Returns the new plans and what moved.
 */
export function moveAutomationToPlans(plans: Plan[], legacy: LegacyAutomation[]): { plans: Plan[]; moved: { triggerId: string; planId: string; }[]; } {
    const next = plans.map(p => ({ ...p, triggerIds: [...p.triggerIds] }));
    const moved: { triggerId: string; planId: string; }[] = [];
    for (const { triggerId, enabled, planId } of legacy) {
        const plan = next.find(p => p.id === planId);
        if (!enabled || !plan || next.some(p => p.triggerIds.includes(triggerId))) continue;
        plan.triggerIds.push(triggerId);
        moved.push({ triggerId, planId });
    }
    return { plans: moved.length ? next : plans, moved };
}

/** Ticked state of a menu row over these trigger ids. Triggers in `blocked` (held by another routine) cannot be ticked, so they do not count. */
export function tickOf(ids: string[], keys: string[], blocked: ReadonlyMap<string, string>): "on" | "part" | "off" {
    const free = keys.filter(k => !blocked.has(k));
    const ticked = free.filter(k => ids.includes(k)).length;
    return ticked === 0 ? "off" : ticked === free.length ? "on" : "part";
}

/** Ticks the keys, or unticks them when they are all ticked already. Triggers in `blocked` are never added. */
export function toggleTriggerIds(ids: string[], keys: string[], blocked: ReadonlyMap<string, string>): string[] {
    const free = keys.filter(k => !blocked.has(k));
    if (tickOf(ids, keys, blocked) === "on") return ids.filter(id => !free.includes(id));
    return [...ids, ...free.filter(k => !ids.includes(k))];
}

/** Moves a trigger to the routine `planId`, or off every routine when null. Returns only the routines that changed. */
export function assignTrigger(plans: Plan[], triggerId: string, planId: string | null): Plan[] {
    return plans.flatMap(p => {
        const has = p.triggerIds.includes(triggerId);
        const wants = p.id === planId;
        if (has === wants) return [];
        return [{ ...p, triggerIds: wants ? [...p.triggerIds, triggerId] : p.triggerIds.filter(id => id !== triggerId) }];
    });
}
