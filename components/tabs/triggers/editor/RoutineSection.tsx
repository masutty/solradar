/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import type { Plan } from "../../../../stores/AutomationStore";
import { descriptionText } from "../../../ui/styles";
import { SwitchRow } from "./fields";

/** The routine picked for this trigger in the editor. It is saved on the routine when the trigger is saved. */
export interface RoutinePick {
    plans: Plan[];
    planId: string | null;
    set: (planId: string | null) => void;
    /** The trigger being edited. Null for a new one. */
    triggerId: string | null;
}

export const pickedPlan = (r: RoutinePick) => r.plans.find(p => p.id === r.planId);

function otherTriggers(plan: Plan, triggerId: string | null): string {
    const others = plan.triggerIds.filter(id => id !== triggerId).length;
    if (plan.disabled) return "Turned off in the routine list, so it does not run";
    return others === 0 ? "No other trigger" : `Also runs on ${others} other ${others === 1 ? "trigger" : "triggers"}`;
}

export function RoutineSection({ routine }: { routine: RoutinePick; }) {
    if (!routine.plans.length) return <span style={descriptionText}>No routines yet. Make one in Settings, Auto Pop.</span>;
    return (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <span style={descriptionText}>Runs once the biome is confirmed. Each trigger starts one routine. This is saved on the routine, not on this trigger.</span>
            {routine.plans.map(plan => (
                <SwitchRow
                    key={plan.id}
                    label={plan.name}
                    hint={otherTriggers(plan, routine.triggerId)}
                    value={routine.planId === plan.id}
                    onChange={on => routine.set(on ? plan.id : null)}
                />
            ))}
        </div>
    );
}
