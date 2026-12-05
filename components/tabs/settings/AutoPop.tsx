/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Button } from "@components/Button";
import { Heading } from "@components/Heading";
import { React } from "@webpack/common";

import { usedSummary } from "../../../services/automation/history";
import { settings } from "../../../settings";
import { AutomationStore, Item, Plan, useAutomation } from "../../../stores/AutomationStore";
import { useRunHistory } from "../../../stores/RunHistoryStore";
import { Native } from "../../../utils";
import { useOcrStatus } from "../../automation/AutomationLists";
import { openItemEditor } from "../../automation/ItemEditorModal";
import { ItemIcon } from "../../automation/ItemIcon";
import { openPlanEditor } from "../../automation/PlanEditorModal";
import { itemsOf, planIssue, planLines } from "../../automation/planStatus";
import { OutcomeChip, openRunDetail, runDuration } from "../../automation/RunDetailModal";
import { card, chip, COLORS, descriptionText, labelText } from "../../ui/styles";

export type GroupKey = "playSetup" | "automationHistory" | "automationWebhook" | "advanced";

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

function StatusCard() {
    const { inputAutomationEnabled } = settings.use(["inputAutomationEnabled"]);
    const { status, checking, check } = useOcrStatus();
    const watching = useInputWatch();

    const problem = !inputAutomationEnabled
        ? "Input automation is off, so nothing runs"
        : status && !status.ready ? "Windows cannot read text yet. Open Advanced to fix it" : null;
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

function Routines() {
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

function Items() {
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

function LastRuns({ openGroup }: { openGroup: (key: GroupKey) => void; }) {
    const runs = useRunHistory();
    const newest = [...runs].reverse().slice(0, 2);

    return (
        <section style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <SectionHeader title="Last runs">
                <Button size="small" variant="secondary" onClick={() => openGroup("automationHistory")}>See all</Button>
            </SectionHeader>
            <div style={{ ...card, display: "flex", flexDirection: "column", gap: 6, padding: "6px 8px" }}>
                {newest.map(run => {
                    const used = usedSummary(run.used, run.totals);
                    const open = () => openRunDetail(run.id);
                    return (
                        <div
                            key={run.id}
                            role="button"
                            tabIndex={0}
                            onClick={open}
                            onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); } }}
                            style={{ display: "flex", alignItems: "center", gap: 12, padding: "6px 8px", cursor: "pointer" }}
                        >
                            <OutcomeChip run={run} />
                            <span style={{ ...labelText, flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                                {[run.routineName, used].filter(Boolean).join(" · ")}
                            </span>
                            <span style={{ ...descriptionText, flexShrink: 0 }}>
                                {runDuration(run)} · {new Date(run.startedAt).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}
                            </span>
                        </div>
                    );
                })}
                {!newest.length && <span style={{ ...descriptionText, padding: "6px 8px" }}>No runs yet.</span>}
            </div>
        </section>
    );
}

function SetupRow({ title, description, button, onClick }: { title: string; description: string; button: string; onClick: () => void; }) {
    return (
        <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "10px 8px" }}>
            <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 2 }}>
                <span style={strong}>{title}</span>
                <span style={descriptionText}>{description}</span>
            </div>
            <Button size="small" variant="secondary" onClick={onClick}>{button}</Button>
        </div>
    );
}

function Setup({ openGroup }: { openGroup: (key: GroupKey) => void; }) {
    const { winAutoPlay, adbAutoPlay, automationWebhookEnabled, automationWebhookUrl } = settings.use(["winAutoPlay", "adbAutoPlay", "automationWebhookEnabled", "automationWebhookUrl"]);
    const play = [winAutoPlay && "Roblox on Windows", adbAutoPlay && "Android emulator"].filter(Boolean).join(" and ");

    return (
        <div style={{ ...card, display: "flex", flexDirection: "column", padding: "4px 8px" }}>
            <SetupRow title="Click Play after a snipe joins" description={play || "Off"} button="Set up" onClick={() => openGroup("playSetup")} />
            <SetupRow
                title="Tell a webhook what happened"
                description={automationWebhookEnabled ? (automationWebhookUrl ? "Uses its own webhook" : "Uses your main webhook") : "Off"}
                button="Set up"
                onClick={() => openGroup("automationWebhook")}
            />
            <SetupRow title="Advanced" description="Timings, reading the screen, how the game is clicked" button="Open" onClick={() => openGroup("advanced")} />
        </div>
    );
}

export function AutoPopPanel({ openGroup }: { openGroup: (key: GroupKey) => void; }) {
    return (
        <div style={{ display: "flex", flexDirection: "column", gap: 18, padding: "4px 0" }}>
            <StatusCard />
            <Routines />
            <Items />
            <LastRuns openGroup={openGroup} />
            <Setup openGroup={openGroup} />
        </div>
    );
}
