/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Button } from "@components/Button";
import { React, Select, TextInput } from "@webpack/common";

import { settings } from "../../../../settings";
import { singleDigitAmounts } from "../../../../services/automation/match";
import { Digit, useAutomation } from "../../../../stores/AutomationStore";
import { TriggerAutomation } from "../../../../stores/TriggerStore";
import { Note } from "../../../ui/Note";
import { descriptionText, labelText } from "../../../ui/styles";
import { rowStacked, SwitchRow } from "./fields";
import type { Draft, Patch } from "./sections";

const STOPS_WHEN = ["The biome ends", "A new snipe starts", "You came back", "You leave the game", "A check fails"];

type Auto = TriggerAutomation;
type AutoItem = Auto["items"][number];

export const BLOCKED_REASON = "Needs biome check";

export function automationSummary(d: Draft, routineName: string | undefined): string | null {
    const a = d.automation;
    if (!a?.enabled || !d.biome?.detectionEnabled) return null;
    const n = a.items.length;
    return `${routineName ?? "No routine"}: ${n} ${n === 1 ? "item" : "items"}`;
}

// Keeps what you type until it is a valid whole number in range, and snaps back on blur
function CountInput({ value, min, max, onCommit }: { value: number; min: number; max?: number; onCommit: (v: number) => void; }) {
    const [text, setText] = React.useState(String(value));
    React.useEffect(() => setText(String(value)), [value]);
    return (
        <div style={{ width: 80 }}>
            <TextInput
                value={text}
                onChange={v => {
                    setText(v);
                    const n = Number(v);
                    if (/^\d+$/.test(v) && n >= min && (max === undefined || n <= max)) onCommit(n);
                }}
                onBlur={() => setText(String(value))}
            />
        </div>
    );
}

export function AutomationSection({ draft, patch }: { draft: Draft; patch: Patch; }) {
    const { routines, items, digits } = useAutomation();
    const { inputAutomationEnabled } = settings.use(["inputAutomationEnabled"]);
    const blocked = !draft.biome?.detectionEnabled;
    const auto: Auto = draft.automation ?? { enabled: false, routineId: routines[0]?.id ?? "", items: [] };
    const set = (p: Partial<Auto>) => patch({ automation: { ...auto, ...p } });
    const setItem = (i: number, p: Partial<AutoItem>) => set({ items: auto.items.map((x, j) => j === i ? { ...x, ...p } : x) });
    const unused = items.find(x => !auto.items.some(o => o.itemId === x.id));

    return (
        <>
            {!inputAutomationEnabled && <Note variant="warning">Input automation is off, so routines will not run until you turn it on in Settings.</Note>}
            <SwitchRow
                label="Run a routine after the biome is confirmed"
                hint="Uses the items below, a few at a time, while you are away."
                value={auto.enabled && !blocked}
                disabledReason={blocked ? BLOCKED_REASON : undefined}
                onChange={v => set({ enabled: v })}
            />
            {auto.enabled && !blocked && <>
                <div style={rowStacked}>
                    <span style={labelText}>Routine</span>
                    <Select
                        options={routines.map(r => ({ label: r.name, value: r.id }))}
                        maxVisibleItems={5}
                        closeOnSelect={true}
                        select={(v: string) => set({ routineId: v })}
                        isSelected={(v: string) => v === auto.routineId}
                        serialize={(v: string) => v}
                    />
                    {!routines.some(r => r.id === auto.routineId) && <span style={descriptionText}>Pick a routine to run.</span>}
                </div>
                <div style={rowStacked}>
                    <span style={labelText}>Items</span>
                    {!items.length && <span style={descriptionText}>No items yet. Add them in Settings, Input automation, Windows, Items.</span>}
                    {auto.items.map((it, i) => (
                        <div key={it.itemId} style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                                <div style={{ flex: 1, minWidth: 0 }}>
                                    <Select
                                        options={items.filter(x => x.id === it.itemId || !auto.items.some(o => o.itemId === x.id)).map(x => ({ label: x.name, value: x.id }))}
                                        maxVisibleItems={5}
                                        closeOnSelect={true}
                                        placeholder="Pick an item"
                                        select={(v: string) => setItem(i, { itemId: v })}
                                        isSelected={(v: string) => v === it.itemId}
                                        serialize={(v: string) => v}
                                    />
                                </div>
                                <span style={descriptionText}>Total</span>
                                <CountInput value={it.total} min={1} onCommit={v => setItem(i, { total: v, perUse: Math.min(it.perUse, v) })} />
                                <span style={descriptionText}>Per use</span>
                                <CountInput value={it.perUse} min={1} max={it.total} onCommit={v => setItem(i, { perUse: v })} />
                                <Button size="small" variant="dangerSecondary" onClick={() => set({ items: auto.items.filter((_, j) => j !== i) })}>Remove</Button>
                            </div>
                            {(() => {
                                const missing = singleDigitAmounts(it.total, it.perUse).filter(n => !digits[String(n) as Digit]);
                                return missing.length > 0 && (
                                    <span style={{ ...descriptionText, color: "var(--text-warning)" }}>
                                        Teach the amount {missing.length === 1 ? "digit" : "digits"} {missing.join(", ")} in Settings first
                                    </span>
                                );
                            })()}
                        </div>
                    ))}
                    <div>
                        <Button
                            size="small"
                            variant="secondary"
                            disabled={!unused}
                            onClick={() => unused && set({ items: [...auto.items, { itemId: unused.id, total: 1, perUse: 1 }] })}
                        >
                            Add item
                        </Button>
                    </div>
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
