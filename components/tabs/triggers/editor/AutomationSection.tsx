/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Button } from "@components/Button";
import { Select } from "@webpack/common";

import { describePlan } from "../../../../services/automation/plan";
import { settings } from "../../../../settings";
import { Plan, useAutomation } from "../../../../stores/AutomationStore";
import { TriggerAutomation } from "../../../../stores/TriggerStore";
import { openItemEditor } from "../../../automation/ItemEditorModal";
import { openPlanEditor } from "../../../automation/PlanEditorModal";
import { planIssue } from "../../../automation/planStatus";
import { Note } from "../../../ui/Note";
import { card, chip, COLORS, descriptionText, labelText } from "../../../ui/styles";
import { rowStacked, SwitchRow } from "./fields";
import type { Draft, Patch } from "./sections";

type Auto = TriggerAutomation;

const NEW_ROUTINE = "__new";

export const BLOCKED_REASON = "Needs biome check";

export function automationSummary(d: Draft, planName: string | undefined): string | null {
    const a = d.automation;
    if (!a?.enabled || !d.biome?.detectionEnabled) return null;
    return planName ?? "No routine";
}

function PlanCard({ plan }: { plan: Plan; }) {
    const { items } = useAutomation();
    const nameOf = (id: string) => items.find(i => i.id === id)?.name ?? "a missing item";
    const issue = planIssue(plan, items);
    const item = issue?.itemId ? items.find(i => i.id === issue.itemId) : undefined;

    return (
        <>
            <div style={{ ...card, display: "flex", flexDirection: "column", gap: 10, padding: "14px 16px" }}>
                {plan.lines.map((line, li) => (
                    <div key={li} style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                        {line.items.map((it, ii) => (
                            <span key={it.itemId} style={{ ...chip(COLORS.text), fontSize: 12, padding: "4px 10px" }}>{ii ? "then " : ""}{nameOf(it.itemId)}</span>
                        ))}
                    </div>
                ))}
                <span style={{ color: COLORS.text, fontSize: 14, lineHeight: 1.5 }}>
                    {plan.lines.some(l => l.items.length) ? `${describePlan(plan, nameOf)} Stop when the biome ends.` : "This routine has no items yet."}
                </span>
                <div><Button size="small" variant="secondary" onClick={() => openPlanEditor(plan)}>Edit routine</Button></div>
            </div>
            {issue && (
                <div style={{ ...card, display: "flex", alignItems: "center", gap: 12, padding: "12px 16px", background: "color-mix(in srgb, var(--status-warning) 15%, transparent)", border: "1px solid var(--status-warning)" }}>
                    <span style={{ flex: 1, color: COLORS.warning, fontSize: 14 }}>{issue.message}</span>
                    <Button size="small" variant="secondary" onClick={() => item ? openItemEditor(item) : openPlanEditor(plan)}>Fix</Button>
                </div>
            )}
        </>
    );
}

export function AutomationSection({ draft, patch }: { draft: Draft; patch: Patch; }) {
    const { plans } = useAutomation();
    const { inputAutomationEnabled } = settings.use(["inputAutomationEnabled"]);
    const blocked = !draft.biome?.detectionEnabled;
    const auto: Auto = draft.automation ?? { enabled: false, planId: plans[0]?.id ?? "" };
    const set = (p: Partial<Auto>) => patch({ automation: { ...auto, ...p } });
    const plan = plans.find(p => p.id === auto.planId);

    const pick = (v: string) => {
        if (v === NEW_ROUTINE) openPlanEditor(undefined, saved => set({ planId: saved.id }));
        else set({ planId: v });
    };

    return (
        <>
            {!inputAutomationEnabled && <Note variant="warning">Input automation is off, so routines will not run until you turn it on in Settings.</Note>}
            <SwitchRow
                label="Pop potions after the biome is confirmed"
                hint="Only while you are away from the PC."
                value={auto.enabled && !blocked}
                disabledReason={blocked ? BLOCKED_REASON : undefined}
                onChange={v => set({ enabled: v })}
            />
            {auto.enabled && !blocked && <>
                <div style={rowStacked}>
                    <span style={labelText}>Routine</span>
                    <Select
                        options={[...plans.map(p => ({ label: p.name, value: p.id })), { label: "New routine", value: NEW_ROUTINE }]}
                        maxVisibleItems={5}
                        closeOnSelect={true}
                        select={pick}
                        isSelected={(v: string) => v === auto.planId}
                        serialize={(v: string) => v}
                    />
                    {!plan && <span style={descriptionText}>Pick a routine to run.</span>}
                </div>
                {plan && <PlanCard plan={plan} />}
            </>}
        </>
    );
}
