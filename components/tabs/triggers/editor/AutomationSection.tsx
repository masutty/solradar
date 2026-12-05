/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Select } from "@webpack/common";

import { settings } from "../../../../settings";
import { useAutomation } from "../../../../stores/AutomationStore";
import { TriggerAutomation } from "../../../../stores/TriggerStore";
import { Note } from "../../../ui/Note";
import { descriptionText, labelText } from "../../../ui/styles";
import { rowStacked, SwitchRow } from "./fields";
import type { Draft, Patch } from "./sections";

const STOPS_WHEN = ["The biome ends", "A new snipe starts", "You came back", "You leave the game", "A check fails"];

type Auto = TriggerAutomation;

export const BLOCKED_REASON = "Needs biome check";

export function automationSummary(d: Draft, planName: string | undefined): string | null {
    const a = d.automation;
    if (!a?.enabled || !d.biome?.detectionEnabled) return null;
    return planName ?? "No routine";
}

export function AutomationSection({ draft, patch }: { draft: Draft; patch: Patch; }) {
    const { plans } = useAutomation();
    const { inputAutomationEnabled } = settings.use(["inputAutomationEnabled"]);
    const blocked = !draft.biome?.detectionEnabled;
    const auto: Auto = draft.automation ?? { enabled: false, planId: plans[0]?.id ?? "" };
    const set = (p: Partial<Auto>) => patch({ automation: { ...auto, ...p } });

    return (
        <>
            {!inputAutomationEnabled && <Note variant="warning">Input automation is off, so routines will not run until you turn it on in Settings.</Note>}
            <SwitchRow
                label="Run a routine after the biome is confirmed"
                hint="Keeps the potions of the routine going while you are away."
                value={auto.enabled && !blocked}
                disabledReason={blocked ? BLOCKED_REASON : undefined}
                onChange={v => set({ enabled: v })}
            />
            {auto.enabled && !blocked && <>
                <div style={rowStacked}>
                    <span style={labelText}>Routine</span>
                    <Select
                        options={plans.map(p => ({ label: p.name, value: p.id }))}
                        maxVisibleItems={5}
                        closeOnSelect={true}
                        select={(v: string) => set({ planId: v })}
                        isSelected={(v: string) => v === auto.planId}
                        serialize={(v: string) => v}
                    />
                    {!plans.some(p => p.id === auto.planId) && <span style={descriptionText}>Pick a routine to run.</span>}
                </div>
                <div style={rowStacked}>
                    <span style={labelText}>Stops right away when</span>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                        {STOPS_WHEN.map(s => (
                            <span key={s} style={{ ...descriptionText, padding: "2px 10px", borderRadius: 999, background: "var(--background-mod-strong)" }}>{s}</span>
                        ))}
                    </div>
                </div>
            </>}
        </>
    );
}
