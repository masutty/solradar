/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import "./AutoPop.css";

import { Button } from "@components/Button";
import { Heading } from "@components/Heading";
import { React, Tooltip } from "@webpack/common";

import { usedSummary } from "../../../services/automation/history";
import { layoutProblem, resolveLayout } from "../../../services/automation/layout";
import { hasEnterGame } from "../../../services/automation/enterGame";
import { isWaitedFor } from "../../../services/automation/plan";
import { settings } from "../../../settings";
import { AutomationStore, EnterGame, Item, Plan, useAutomation } from "../../../stores/AutomationStore";
import { useRunHistory } from "../../../stores/RunHistoryStore";
import { Native } from "../../../utils";
import { useOcrStatus } from "../../automation/AutomationLists";
import { openItemEditor } from "../../automation/ItemEditorModal";
import { ItemIcon } from "../../automation/ItemIcon";
import { openPlanEditor } from "../../automation/PlanEditorModal";
import { planIssue, planItemNames } from "../../automation/planStatus";
import { OutcomeChip } from "../../automation/RunDetailModal";
import { Note } from "../../ui/Note";
import { badge, card, chip, COLORS, descriptionText, labelText } from "../../ui/styles";

export type GroupKey = "windows" | "emulator";

/** Lets a page switch the page of the side menu. */
// Made on first use: React from webpack is not there yet when the plugin file loads
let sectionNav: React.Context<(id: string) => void> | null = null;
export const sectionNavContext = () => sectionNav ??= React.createContext<(id: string) => void>(() => { });

const NEEDS_STEP_1 = "Set up Enter the game first";

const strong: React.CSSProperties = { ...labelText, fontWeight: 600 };

// The page already shows its title, so this is only the hint and the main button
function SectionHeader({ description, children }: { description: string; children?: React.ReactNode; }) {
    return (
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 2 }}>
                <span style={descriptionText}>{description}</span>
            </div>
            {children}
        </div>
    );
}

const WATCH_IDLE = "Watching starts after a snipe or a test";

// Polls only while the panel is mounted, and only when the helper already runs: asking must never start it
function useInputWatch(): string {
    const [info, setInfo] = React.useState<{ lastRealInputAt: number; hookAlive: boolean; armed: boolean; } | null | "idle">(null);
    const [, tick] = React.useState(0);

    React.useEffect(() => {
        let stopped = false;
        const poll = async () => {
            const running = await Native.inputHelperRunning().catch(() => false);
            const res = running ? await Native.winInput({ op: "idleInfo" }) : null;
            if (stopped) return;
            setInfo(!running ? "idle" : res?.ok ? res : null);
            tick(n => n + 1);
        };
        void poll();
        const id = setInterval(poll, 2000);
        return () => { stopped = true; clearInterval(id); };
    }, []);

    if (!info) return "Checking…";
    if (info === "idle" || !info.armed) return WATCH_IDLE;
    const lastInput = info.lastRealInputAt ? `${Math.round((Date.now() - info.lastRealInputAt) / 1000)} s ago` : "none yet";
    return `${info.hookAlive ? "Watching your input" : "Not watching your input"} · last input: ${lastInput}`;
}

// No button for the master switch: turning on mouse control stays on the switch itself
type Fix = { problem: string; label?: string; run?: () => void; };

/** Shows whether Auto Pop can run. When it cannot, one line says why and one button goes where it is fixed. */
export function StatusCard({ go }: { go?: (page: string) => void; }) {
    const { inputAutomationEnabled } = settings.use(["inputAutomationEnabled"]);
    const { status } = useOcrStatus();
    const enter = useEnterStep();
    const watching = useInputWatch();

    let fix: Fix | null = null;
    if (!inputAutomationEnabled) fix = { problem: "Input automation is off, so nothing runs" };
    else if (status && !status.ready) fix = { problem: "Windows cannot read text yet", label: "Language settings", run: () => void Native.openUri("ms-settings:regionlanguage", "shell") };
    else if (!enter.done) fix = { problem: `Enter the game is not set up: ${lowerFirst(enter.text)}`, label: "Set it up", run: () => go?.("enter") };

    const color = fix ? COLORS.warning : status ? COLORS.positive : COLORS.muted;

    return (
        <div style={{ ...card, display: "flex", alignItems: "center", gap: 14, minHeight: 56 }}>
            <span style={{ width: 10, height: 10, borderRadius: "50%", background: color, flexShrink: 0 }} />
            <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 2 }}>
                <span style={strong}>{fix?.problem ?? (status ? "Ready" : "Checking…")}</span>
                <span style={descriptionText}>Any mouse move or key press stops everything until the next snipe. {watching}</span>
            </div>
            {fix?.label && fix.run && (fix.label !== "Set it up" || go) && <Button size="small" variant="secondary" onClick={fix.run}>{fix.label}</Button>}
        </div>
    );
}

function RoutineRow({ plan }: { plan: Plan; }) {
    const { items } = useAutomation();
    const issue = planIssue(plan, items);
    const triggers = AutomationStore.triggersUsing("plan", plan.id);
    const uses = planItemNames(plan, items);
    const open = () => openPlanEditor(plan);

    return (
        <Tooltip text={`Edit ${plan.name}`}>
            {props => (
                <div
                    {...props}
                    className="vc-sora-hovercard"
                    onClick={open}
                    style={{ ...card, display: "flex", alignItems: "center", gap: 14, padding: "14px 16px" }}
                >
                    <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 4 }}>
                        <span style={{ ...strong, fontSize: 15 }}>{plan.name}</span>
                        <span style={descriptionText}>
                            {[uses && `Uses: ${uses}`, triggers.length ? `Runs on ${triggers.map(t => t.name).join(", ")}` : "Runs on no trigger yet"].filter(Boolean).join(" · ")}
                        </span>
                    </div>
                    {issue && <span title={issue.message} style={{ ...chip(COLORS.warning), maxWidth: 200, overflow: "hidden", textOverflow: "ellipsis" }}>{issue.message}</span>}
                    <Button size="small" variant="secondary" onClick={e => { e.stopPropagation(); open(); }}>Edit</Button>
                </div>
            )}
        </Tooltip>
    );
}

function useEnterStep(): { done: boolean; text: string; } {
    const { winAutoPlay } = settings.use(["winAutoPlay"]);
    return enterStep(winAutoPlay, useAutomation().enterGame);
}

function enterStep(on: boolean, enter: EnterGame | undefined): { done: boolean; text: string; } {
    if (!on) return { done: false, text: "Turned off" };
    if (!enter?.play.length) return { done: false, text: "Pick the Play button" };
    if (!enter.inGame.length) return { done: false, text: "Pick something in the game" };
    return { done: true, text: "Play button and game picked" };
}

export function Routines() {
    const { plans } = useAutomation();
    const ready = useEnterStep().done;

    return (
        <section style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {!ready && <Note variant="warning">{NEEDS_STEP_1}</Note>}
            <SectionHeader description="What to pop, and on which triggers.">
                <span title={ready ? undefined : NEEDS_STEP_1}>
                    <Button size="small" variant="primary" disabled={!ready} onClick={() => openPlanEditor()}>New routine</Button>
                </span>
            </SectionHeader>
            {plans.map(plan => <RoutineRow key={plan.id} plan={plan} />)}
            {!plans.length && (
                <button type="button" className="vc-sora-addcard" disabled={!ready} title={ready ? undefined : NEEDS_STEP_1} onClick={() => openPlanEditor()}>
                    + New routine
                </button>
            )}
        </section>
    );
}

// The icon or duration only matters when a routine waits for the potion to end
function itemNote(item: Item, waited: boolean): { text: string; warn: boolean; } {
    if (!item.describe) return { text: "Needs its description", warn: true };
    if (waited && item.lasts === "roll" && !item.icon) return { text: "Needs its icon", warn: true };
    if (waited && item.lasts === "timer" && !(item.durationSec && item.durationSec > 0)) return { text: "Needs its duration", warn: true };
    const lasts = item.lasts === "roll" ? (item.icon ? "Until its icon goes" : "") : item.durationSec ? `${item.durationSec} s` : "";
    return { text: item.testItem ? (lasts ? `Test item · ${lasts}` : "Test item") : lasts || "Ready", warn: false };
}

function ItemCard({ item }: { item: Item; }) {
    const waited = isWaitedFor(useAutomation().plans, item.id);
    const note = itemNote(item, waited);
    const open = () => openItemEditor(item);

    return (
        <Tooltip text={`Edit ${item.name}`}>
            {props => (
                <div
                    {...props}
                    role="button"
                    tabIndex={0}
                    className="vc-sora-hovercard"
                    onClick={open}
                    onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); } }}
                    style={{ ...card, display: "flex", alignItems: "center", gap: 10, padding: 12 }}
                >
                    <ItemIcon item={item} />
                    <div style={{ minWidth: 0, display: "flex", flexDirection: "column", gap: 2 }}>
                        <span style={{ ...strong, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{item.name}</span>
                        <span style={{ ...descriptionText, color: note.warn ? COLORS.warning : COLORS.muted }}>{note.text}</span>
                    </div>
                </div>
            )}
        </Tooltip>
    );
}

export function Items() {
    const { items } = useAutomation();
    const ready = useEnterStep().done;

    return (
        <section style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {!ready && <Note variant="warning">{NEEDS_STEP_1}</Note>}
            <SectionHeader description="Potions the routines can use. Each one is taught once.">
                <span title={ready ? undefined : NEEDS_STEP_1}>
                    <Button size="small" variant="primary" disabled={!ready} onClick={() => openItemEditor()}>Add item</Button>
                </span>
            </SectionHeader>
            {items.length > 0
                ? (
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 10 }}>
                        {items.map(item => <ItemCard key={item.id} item={item} />)}
                    </div>
                )
                : (
                    <button type="button" className="vc-sora-addcard" disabled={!ready} title={ready ? undefined : NEEDS_STEP_1} onClick={() => openItemEditor()}>
                        + Add item
                    </button>
                )}
        </section>
    );
}

function lowerFirst(text: string): string {
    return text.charAt(0).toLowerCase() + text.slice(1);
}

type Step = { page: string; title: string; done: boolean; text: string; };

function useSetupSteps(): Step[] {
    const { plans, items, layout } = useAutomation();
    const enter = useEnterStep();

    const layoutBad = layoutProblem(layout);
    const { pickedAt } = resolveLayout(layout);
    const layoutStep = { done: !layoutBad, text: layoutBad ?? `Set up for ${pickedAt.w}x${pickedAt.h}` };

    const badItem = items.map(item => ({ item, note: itemNote(item, isWaitedFor(plans, item.id)) })).find(x => x.note.warn);
    const itemsStep = items.length === 0 ? { done: false, text: "Add an item" }
        : badItem ? { done: false, text: `${badItem.item.name} ${lowerFirst(badItem.note.text)}` }
            : { done: true, text: `${items.length} ${items.length === 1 ? "item" : "items"} ready` };

    const issue = plans.map(plan => ({ plan, issue: planIssue(plan, items) })).find(x => x.issue);
    const unused = plans.find(plan => !AutomationStore.triggersUsing("plan", plan.id).length);
    const used = [...new Set(plans.flatMap(plan => AutomationStore.triggersUsing("plan", plan.id).map(t => t.name)))];
    const routinesStep = plans.length === 0 ? { done: false, text: "Make a routine" }
        : issue ? { done: false, text: `${issue.plan.name}: ${issue.issue!.message}` }
            : unused ? { done: false, text: `${unused.name} does not run on any trigger` }
                : { done: true, text: `${plans.length} ${plans.length === 1 ? "routine" : "routines"}, running on ${used.join(", ")}` };

    return [
        { page: "enter", title: "Enter the game", ...enter },
        { page: "layout", title: "Game layout matches your window", ...layoutStep },
        { page: "items", title: "Items", ...itemsStep },
        { page: "routines", title: "Routines", ...routinesStep },
    ];
}

// Read only: what is set up and what still needs something, so the other pages are only for changes
export function WindowsOverview() {
    const runs = useRunHistory();
    const steps = useSetupSteps();
    const go = React.useContext(sectionNavContext());
    const next = steps.findIndex(step => !step.done);
    const last = runs[runs.length - 1];

    return (
        <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
            <StatusCard go={go} />
            <section style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                <Heading tag="h3" style={{ ...strong, margin: 0, fontSize: 15 }}>Setup</Heading>
                <div style={{ ...card, display: "flex", flexDirection: "column", padding: "4px 0" }}>
                    {steps.map((step, i) => (
                        <div key={step.page} style={{ display: "flex", alignItems: "center", gap: 12, padding: "8px 14px", minHeight: 40 }}>
                            <span style={badge(step.done)}>{step.done ? "\u2713" : i + 1}</span>
                            <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 2 }}>
                                <span style={labelText}>{step.title}</span>
                                <span style={{ ...descriptionText, color: step.done ? COLORS.muted : COLORS.warning }}>{step.text}</span>
                            </div>
                            {i === next && <Button size="small" variant="primary" onClick={() => go(step.page)}>Next step</Button>}
                        </div>
                    ))}
                </div>
                <div style={{ ...card, display: "flex", alignItems: "center", gap: 12, padding: "8px 14px" }}>
                    <span style={{ ...labelText, flex: 1, minWidth: 0 }}>Last run</span>
                    <span style={{ ...descriptionText, textAlign: "right" }}>
                        {last
                            ? <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}><OutcomeChip run={last} />{[last.routineName, usedSummary(last.used, last.totals)].filter(Boolean).join(" \u00b7 ")}</span>
                            : "No runs yet"}
                    </span>
                </div>
            </section>
        </div>
    );
}
