/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Button } from "@components/Button";
import { Heading } from "@components/Heading";
import { React } from "@webpack/common";

import { usedSummary } from "../../../services/automation/history";
import { describePlan } from "../../../services/automation/plan";
import { settings } from "../../../settings";
import { AutomationStore, Item, Plan, useAutomation } from "../../../stores/AutomationStore";
import { useRunHistory } from "../../../stores/RunHistoryStore";
import { Native } from "../../../utils";
import { useOcrStatus } from "../../automation/AutomationLists";
import { openItemEditor } from "../../automation/ItemEditorModal";
import { ItemIcon } from "../../automation/ItemIcon";
import { openPlanEditor } from "../../automation/PlanEditorModal";
import { itemsOf, planIssue, planLines } from "../../automation/planStatus";
import { OutcomeChip } from "../../automation/RunDetailModal";
import { card, chip, COLORS, descriptionText, labelText } from "../../ui/styles";

export type GroupKey = "windows" | "emulator";

const strong: React.CSSProperties = { ...labelText, fontWeight: 600 };

function SectionHeader({ title, description, children }: { title: string; description?: string; children?: React.ReactNode; }) {
    return (
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 2 }}>
                <Heading tag="h3" style={{ margin: 0, fontSize: 16 }}>{title}</Heading>
                {description && <span style={descriptionText}>{description}</span>}
            </div>
            {children}
        </div>
    );
}

// Polls only while the panel is mounted, which is only while the block is open
function useInputWatch(): string {
    const [info, setInfo] = React.useState<{ lastRealInputAt: number; hookAlive: boolean; } | null>(null);
    const [, tick] = React.useState(0);

    React.useEffect(() => {
        let stopped = false;
        const poll = async () => {
            const res = await Native.winInput({ op: "idleInfo" });
            if (stopped) return;
            setInfo(res.ok ? res : null);
            tick(n => n + 1);
        };
        void poll();
        const id = setInterval(poll, 2000);
        return () => { stopped = true; clearInterval(id); };
    }, []);

    if (!info) return "Checking…";
    const lastInput = info.lastRealInputAt ? `${Math.round((Date.now() - info.lastRealInputAt) / 1000)} s ago` : "none yet";
    return `${info.hookAlive ? "Watching your input" : "Not watching your input"} · last input: ${lastInput}`;
}

export function StatusCard() {
    const { inputAutomationEnabled } = settings.use(["inputAutomationEnabled"]);
    const { status, checking, check } = useOcrStatus();
    const watching = useInputWatch();

    const problem = !inputAutomationEnabled
        ? "Input automation is off, so nothing runs"
        : status && !status.ready ? "Windows cannot read text yet. Open Windows to fix it" : null;
    const color = problem ? COLORS.warning : status ? COLORS.positive : COLORS.muted;

    return (
        <div style={{ ...card, display: "flex", alignItems: "center", gap: 14 }}>
            <span style={{ width: 10, height: 10, borderRadius: "50%", background: color, flexShrink: 0 }} />
            <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 2 }}>
                <span style={strong}>{problem ?? (status ? "Ready" : "Checking…")}</span>
                <span style={descriptionText}>Any mouse move or key press stops everything until the next snipe. {watching}</span>
            </div>
            <Button size="small" variant="secondary" disabled={checking} onClick={check}>Check</Button>
        </div>
    );
}

function RoutineRow({ plan }: { plan: Plan; }) {
    const { items } = useAutomation();
    const issue = planIssue(plan, items);
    const used = itemsOf(plan, items);
    const onlyTests = used.length > 0 && used.every(i => i.testItem);
    const triggers = AutomationStore.triggersUsing("plan", plan.id);
    const lines = planLines(plan, items);

    return (
        <div style={{ ...card, display: "flex", alignItems: "center", gap: 14, padding: "14px 16px" }}>
            <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 4 }}>
                <span style={{ ...strong, fontSize: 15 }}>{plan.name}</span>
                <span style={descriptionText}>
                    {[lines && `Keeps on: ${lines}`, triggers.length ? `runs on ${triggers.map(t => t.name).join(", ")}` : "not used by any trigger"].filter(Boolean).join(" · ")}
                </span>
            </div>
            {issue
                ? <span title={issue.message} style={{ ...chip(COLORS.warning), maxWidth: 200, overflow: "hidden", textOverflow: "ellipsis" }}>{issue.message}</span>
                : <span style={chip(onlyTests ? COLORS.muted : COLORS.positive)}>{onlyTests ? "Test" : "Ready"}</span>}
            <Button size="small" variant="secondary" onClick={() => openPlanEditor(plan)}>Edit</Button>
        </div>
    );
}

export function Routines() {
    const { plans } = useAutomation();

    return (
        <section style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <SectionHeader title="Routines" description="What to pop, how many, and when to stop.">
                <Button size="small" variant="primary" onClick={() => openPlanEditor()}>New routine</Button>
            </SectionHeader>
            {plans.map(plan => <RoutineRow key={plan.id} plan={plan} />)}
            {!plans.length && <span style={{ ...descriptionText, padding: "4px 2px" }}>No routines yet. A routine says which potions to keep active.</span>}
        </section>
    );
}

function itemNote(item: Item): { text: string; warn: boolean; } {
    if (!item.describe) return { text: "Needs its description", warn: true };
    if (item.lasts === "roll" && !item.icon) return { text: "Needs its icon", warn: true };
    if (item.lasts === "timer" && !(item.durationSec && item.durationSec > 0)) return { text: "Needs its duration", warn: true };
    const lasts = item.lasts === "roll" ? "Until its icon goes" : `${item.durationSec} s`;
    return { text: item.testItem ? `Test item · ${lasts}` : lasts, warn: false };
}

function ItemCard({ item }: { item: Item; }) {
    const note = itemNote(item);
    const open = () => openItemEditor(item);

    return (
        <div
            role="button"
            tabIndex={0}
            onClick={open}
            onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); } }}
            style={{ ...card, display: "flex", alignItems: "center", gap: 10, padding: 12, cursor: "pointer" }}
        >
            <ItemIcon item={item} />
            <div style={{ minWidth: 0, display: "flex", flexDirection: "column", gap: 2 }}>
                <span style={{ ...strong, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{item.name}</span>
                <span style={{ ...descriptionText, color: note.warn ? COLORS.warning : COLORS.muted }}>{note.text}</span>
            </div>
        </div>
    );
}

export function Items() {
    const { items } = useAutomation();

    return (
        <section style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <SectionHeader title="Items" description="Potions the routines can use. Each one is taught once.">
                <Button size="small" variant="primary" onClick={() => openItemEditor()}>Add item</Button>
            </SectionHeader>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 10 }}>
                {items.map(item => <ItemCard key={item.id} item={item} />)}
                <button
                    type="button"
                    onClick={() => openItemEditor()}
                    style={{ display: "flex", alignItems: "center", justifyContent: "center", padding: 12, minHeight: 58, borderRadius: 8, border: "1px dashed var(--background-mod-strong)", background: "transparent", color: COLORS.muted, fontSize: 13, fontWeight: 600, cursor: "pointer" }}
                >
                    + Add item
                </button>
            </div>
        </section>
    );
}

function OverviewBlock({ title, children }: { title: string; children: React.ReactNode; }) {
    return (
        <section style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <Heading tag="h3" style={{ ...strong, margin: 0, fontSize: 15 }}>{title}</Heading>
            {children}
        </section>
    );
}

function OverviewRow({ label, value, warn }: { label: string; value: React.ReactNode; warn?: boolean; }) {
    return (
        <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "8px 14px" }}>
            <span style={{ ...labelText, flex: 1, minWidth: 0 }}>{label}</span>
            <span style={{ ...descriptionText, color: warn ? COLORS.warning : COLORS.muted, textAlign: "right" }}>{value}</span>
        </div>
    );
}

// Read only: what is set up and what still needs something, so the other pages are only for changes
export function WindowsOverview() {
    const { plans, items } = useAutomation();
    const runs = useRunHistory();
    const { winAutoPlay, automationWebhookEnabled, automationWebhookUrl } = settings.use(["winAutoPlay", "automationWebhookEnabled", "automationWebhookUrl"]);
    const nameOf = (id: string) => AutomationStore.item(id)?.name ?? "a removed item";
    const last = runs[runs.length - 1];

    return (
        <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
            <StatusCard />
            <OverviewBlock title="Routines">
                {plans.map(plan => {
                    const issue = planIssue(plan, items);
                    const triggers = AutomationStore.triggersUsing("plan", plan.id);
                    return (
                        <div key={plan.id} style={{ ...card, display: "flex", flexDirection: "column", gap: 4, padding: "12px 14px" }}>
                            <span style={strong}>{plan.name}</span>
                            <span style={descriptionText}>{describePlan(plan, nameOf)}</span>
                            <span style={{ ...descriptionText, color: issue ? COLORS.warning : COLORS.muted }}>
                                {issue ? issue.message : triggers.length ? `Runs on ${triggers.map(t => t.name).join(", ")}` : "Not used by any trigger yet"}
                            </span>
                        </div>
                    );
                })}
                {!plans.length && <span style={descriptionText}>No routines yet. Make one in Routines.</span>}
            </OverviewBlock>
            <OverviewBlock title="Items">
                <div style={{ ...card, display: "flex", flexDirection: "column", padding: "4px 0" }}>
                    {items.map(item => {
                        const note = itemNote(item);
                        return (
                            <div key={item.id} style={{ display: "flex", alignItems: "center", gap: 10, padding: "6px 14px" }}>
                                <ItemIcon item={item} size={24} />
                                <span style={{ ...labelText, flex: 1, minWidth: 0 }}>{item.name}</span>
                                <span style={{ ...descriptionText, color: note.warn ? COLORS.warning : COLORS.muted }}>{note.text}</span>
                            </div>
                        );
                    })}
                    {!items.length && <span style={{ ...descriptionText, padding: "6px 14px" }}>No items yet. Add them in Items.</span>}
                </div>
            </OverviewBlock>
            <OverviewBlock title="Setup">
                <div style={{ ...card, display: "flex", flexDirection: "column", padding: "4px 0" }}>
                    <OverviewRow label="Click Play after a snipe joins" value={winAutoPlay ? "On" : "Off"} />
                    <OverviewRow label="Webhook" value={automationWebhookEnabled ? (automationWebhookUrl ? "On, its own webhook" : "On, your main webhook") : "Off"} />
                    <OverviewRow
                        label="Last run"
                        value={last
                            ? <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}><OutcomeChip run={last} />{[last.routineName, usedSummary(last.used, last.totals)].filter(Boolean).join(" · ")}</span>
                            : "No runs yet"}
                    />
                </div>
            </OverviewBlock>
        </div>
    );
}
