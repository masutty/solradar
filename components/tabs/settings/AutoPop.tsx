/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import "./AutoPop.css";

import { Button } from "@components/Button";
import { Heading } from "@components/Heading";
import { Switch } from "@components/Switch";
import { React, Tooltip } from "@webpack/common";

import { enterGameAnywhere, resolveEnterGame } from "../../../services/automation/enterPixels";
import { layoutProblem, NO_PRESET, presetFor } from "../../../services/automation/layout";
import { PRESETS } from "../../../services/automation/presets";
import { isWaitedFor } from "../../../services/automation/plan";
import { settings } from "../../../settings";
import { AutomationStore, EnterGame, GameLayout, Item, Plan, useAutomation } from "../../../stores/AutomationStore";
import { useRunHistory } from "../../../stores/RunHistoryStore";
import { Trigger, useTriggers } from "../../../stores/TriggerStore";
import { Native } from "../../../utils";
import { useOcrStatus } from "../../automation/AutomationLists";
import { openItemEditor } from "../../automation/ItemEditorModal";
import { ItemIcon } from "../../automation/ItemIcon";
import { openPlanEditor, openRunsOnMenu } from "../../automation/PlanEditorModal";
import { planIssue } from "../../automation/planStatus";
import { OutcomeChip } from "../../automation/RunDetailModal";
import { formatTimeAgo } from "../recentJoins/components";
import { madeOn } from "./GamePresets";
import { Note } from "../../ui/Note";
import { TriggerPill } from "../../ui/TriggerPill";
import { TruncatedText } from "../../ui/TruncatedText";
import { card, chip, COLORS, descriptionText, labelText } from "../../ui/styles";

export type GroupKey = "windows" | "emulator";

/** Lets a page switch the page of the side menu. */
// Made on first use: React from webpack is not there yet when the plugin file loads
let sectionNav: React.Context<(id: string) => void> | null = null;
export const sectionNavContext = () => sectionNav ??= React.createContext<(id: string) => void>(() => { });

const NEEDS_STEP_1 = "Set up the Game page first";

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
    else if (!enter.done) fix = { problem: `Enter the game is not set up: ${lowerFirst(enter.text)}`, label: "Set it up", run: () => go?.("game") };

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

function savePlanChange(planId: string, change: Partial<Plan>): void {
    const current = AutomationStore.plan(planId);
    if (current) AutomationStore.savePlan({ ...current, ...change });
}

function setPlanOn(plan: Plan, on: boolean): void {
    const { disabled: _, ...rest } = plan;
    AutomationStore.savePlan(on ? rest : { ...rest, disabled: true });
}

function RoutineRow({ plan }: { plan: Plan; }) {
    const { items } = useAutomation();
    const allTriggers = useTriggers();
    const issue = planIssue(plan, items);
    const triggers = plan.triggerIds.map(id => allTriggers.find(t => t.id === id)).filter((t): t is Trigger => !!t);
    const on = !plan.disabled;
    const open = () => openPlanEditor(plan);
    const dim: React.CSSProperties = { opacity: on ? 1 : 0.45, transition: "opacity 0.15s ease-out" };

    return (
        <div
            role="button"
            tabIndex={0}
            className="vc-sora-hovercard"
            onClick={open}
            onKeyDown={e => { if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); open(); } }}
            style={{ ...card, display: "flex", alignItems: "center", gap: 14, padding: "12px 16px" }}
        >
            <div onClick={e => e.stopPropagation()} style={{ display: "flex", flexShrink: 0 }}>
                <Switch checked={on} onChange={v => setPlanOn(plan, v)} />
            </div>
            <div style={{ ...dim, flex: 1, minWidth: 0, display: "flex", alignItems: "baseline", gap: 8 }}>
                <TruncatedText text={plan.name} style={{ ...strong, fontSize: 15 }} />
                <span style={{ ...descriptionText, flexShrink: 0, fontVariantNumeric: "tabular-nums" }}>{plan.steps.length} {plan.steps.length === 1 ? "step" : "steps"}</span>
            </div>
            {issue && <span title={issue.message} style={{ ...chip(COLORS.warning), maxWidth: 160, overflow: "hidden", textOverflow: "ellipsis", flexShrink: 0 }}>{issue.message}</span>}
            <span style={{ ...dim, display: "flex", minWidth: 0, maxWidth: 260 }}>
                <TriggerPill
                    triggers={triggers}
                    emptyLabel="No triggers"
                    clearLabel="Remove every trigger"
                    onOpen={e => openRunsOnMenu(e, plan.id, plan.triggerIds, triggerIds => savePlanChange(plan.id, { triggerIds }))}
                    onClear={() => savePlanChange(plan.id, { triggerIds: [] })}
                />
            </span>
            <Button size="small" variant="secondary" onClick={e => { e.stopPropagation(); open(); }}>Edit</Button>
        </div>
    );
}

function useEnterStep(): { done: boolean; text: string; } {
    return enterStep(useAutomation().enterGame, AutomationStore.currentSize());
}

// Pixels of any size are enough to add things: the window size last seen may be old
function useEnterReady(): boolean {
    return enterGameAnywhere(useAutomation().enterGame);
}

function enterStep(enter: EnterGame | undefined, size: { w: number; h: number; }): { done: boolean; text: string; } {
    const resolved = resolveEnterGame(enter, size);
    if (resolved) return { done: true, text: resolved.source === "preset" ? `Preset ${presetFor(size)?.name}` : "Play button and game picked" };
    if (!enter?.play.length) return { done: false, text: "Pick the Play button" };
    if (!enter.inGame.length) return { done: false, text: "Pick something in the game" };
    // Both picked, at another size than the window
    return { done: false, text: NO_PRESET };
}

export function Routines() {
    const { plans } = useAutomation();
    const ready = useEnterReady();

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
                    <div style={{ minWidth: 0, display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 2 }}>
                        <span style={{ ...strong, lineHeight: 1.3, overflow: "hidden", display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflowWrap: "anywhere" }}>{item.name}</span>
                        {item.origin === "changed" && <span style={chip(COLORS.label)}>Changed</span>}
                        {note.warn && <span style={{ ...descriptionText, color: COLORS.warning }}>{note.text}</span>}
                    </div>
                </div>
            )}
        </Tooltip>
    );
}

const itemGrid: React.CSSProperties = { display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 10 };

function GroupTitle({ children }: { children: string; }) {
    return (
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 4 }}>
            <span style={{ ...labelText, fontSize: 12, fontWeight: 600 }}>{children}</span>
            <span style={{ flex: 1, height: 1, background: "var(--background-mod-strong)" }} />
        </div>
    );
}

export function Items() {
    const { items } = useAutomation();
    const ready = useEnterReady();
    const builtins = items.filter(i => i.origin);
    const yours = items.filter(i => !i.origin);

    return (
        <section style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {!ready && <Note variant="warning">{NEEDS_STEP_1}</Note>}
            <SectionHeader description="Potions the routines can use. Built-in items are ready to use. Change one to make your own version of it.">
                <span title={ready ? undefined : NEEDS_STEP_1}>
                    <Button size="small" variant="primary" disabled={!ready} onClick={() => openItemEditor()}>Add item</Button>
                </span>
            </SectionHeader>
            <GroupTitle>Built-in</GroupTitle>
            <div style={itemGrid}>
                {builtins.map(item => <ItemCard key={item.id} item={item} />)}
            </div>
            <GroupTitle>Yours</GroupTitle>
            <div style={itemGrid}>
                {yours.map(item => <ItemCard key={item.id} item={item} />)}
                <button type="button" className="vc-sora-addcard" disabled={!ready} title={ready ? undefined : NEEDS_STEP_1} onClick={() => openItemEditor()}>
                    + Add item
                </button>
            </div>
        </section>
    );
}

function lowerFirst(text: string): string {
    return text.charAt(0).toLowerCase() + text.slice(1);
}

type Step = { page: string; title: string; done: boolean; text: string; };

// What the game uses at the window size routines run on, named by the monitor the preset was made on
function gameStep(layout: GameLayout | null, enter: EnterGame | undefined, size: { w: number; h: number; }): Omit<Step, "page" | "title"> {
    const preset = presetFor(size);
    if (!preset) return { done: false, text: "No preset for your monitor yet" };
    const bad = layoutProblem(layout, size);
    if (bad) return { done: false, text: bad };
    if (!resolveEnterGame(enter, size)) return { done: false, text: "Play colors not set: run the guided setup" };
    return { done: true, text: `${PRESETS.includes(preset) ? "Built-in" : preset.name} · ${madeOn(preset)}` };
}

function useSetupSteps(): Step[] {
    const { plans, items, layout, enterGame } = useAutomation();
    const game = gameStep(layout, enterGame, AutomationStore.currentSize());

    const badItem = items.map(item => ({ item, note: itemNote(item, isWaitedFor(plans, item.id)) })).find(x => x.note.warn);
    const itemsStep = items.length === 0 ? { done: false, text: "Add an item" }
        : badItem ? { done: false, text: `${badItem.item.name}: ${lowerFirst(badItem.note.text)}` }
            : { done: true, text: `${items.length} ready` };

    const issue = plans.map(plan => ({ plan, issue: planIssue(plan, items) })).find(x => x.issue);
    const unused = plans.find(plan => !plan.disabled && !AutomationStore.triggersUsing("plan", plan.id).length);
    const on = plans.filter(plan => !plan.disabled).length;
    const routinesStep = plans.length === 0 ? { done: false, text: "Make a routine" }
        : issue ? { done: false, text: `${issue.plan.name}: ${lowerFirst(issue.issue!.message)}` }
            : unused ? { done: false, text: `${unused.name} runs on no trigger` }
                : !on ? { done: false, text: "Every routine is off" }
                    : { done: true, text: `${on} on` };

    return [
        { page: "game", title: "Game", ...game },
        { page: "items", title: "Items", ...itemsStep },
        { page: "routines", title: "Routines", ...routinesStep },
    ];
}

// Functions, not constants: JSX at module load needs React, which webpack has not given yet
function StepIcon({ page }: { page: string; }) {
    const paths = page === "game" ? <><rect x="3" y="4" width="18" height="12" rx="2" /><path d="M8 20h8M12 16v4" /></>
        : page === "items" ? <><path d="M9 3h6M10 3v5L5 18a2 2 0 0 0 1.8 3h10.4A2 2 0 0 0 19 18l-5-10V3" /><path d="M7.5 14h9" /></>
            : <><path d="M17 2l4 4-4 4" /><path d="M3 11V9a3 3 0 0 1 3-3h15" /><path d="M7 22l-4-4 4-4" /><path d="M21 13v2a3 3 0 0 1-3 3H3" /></>;
    return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>{paths}</svg>;
}

function Chevron() {
    return <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden><path d="m9 6 6 6-6 6" /></svg>;
}

function StepRow({ step, first, go }: { step: Step; first: boolean; go: (page: string) => void; }) {
    const tint = step.done ? "var(--brand-500)" : COLORS.warning;
    return (
        <button type="button" className="vc-sora-steprow" onClick={() => go(step.page)} style={first ? undefined : { borderTop: "1px solid var(--background-mod-subtle)" }}>
            <span style={{ width: 30, height: 30, borderRadius: 8, flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center", color: tint, background: `color-mix(in srgb, ${tint} 16%, transparent)` }}><StepIcon page={step.page} /></span>
            <span style={{ ...strong, flex: 1 }}>{step.title}</span>
            <span style={{ ...descriptionText, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: step.done ? COLORS.muted : COLORS.warning }}>{step.text}</span>
            <span style={{ display: "flex", color: COLORS.muted, flexShrink: 0 }}><Chevron /></span>
        </button>
    );
}

// One line: ready, or the first thing that stops every routine, with the button that fixes it
function StatusLine({ steps }: { steps: Step[]; }) {
    const { inputAutomationEnabled } = settings.use(["inputAutomationEnabled"]);
    const { status } = useOcrStatus();
    const waiting = steps.filter(step => !step.done).map(step => step.title);

    let text = "Ready for the next snipe";
    let fix: { label: string; run: () => void; } | null = null;
    // No button for the master switch: turning on mouse control stays on the switch itself
    if (!inputAutomationEnabled) text = "Input automation is off, so nothing runs";
    else if (status && !status.ready) {
        text = "Windows cannot read text yet";
        fix = { label: "Language settings", run: () => void Native.openUri("ms-settings:regionlanguage", "shell") };
    } else if (waiting.length) text = `${waiting.join(" and ")} ${waiting.length === 1 ? "needs" : "need"} you`;
    else if (!status) text = "Checking…";

    const good = text === "Ready for the next snipe";
    const color = good ? COLORS.positive : text === "Checking…" ? COLORS.muted : COLORS.warning;
    return (
        <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "12px 16px", borderRadius: 10, background: `color-mix(in srgb, ${color} 10%, transparent)`, boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${color} 35%, transparent)` }}>
            <span style={{ width: 26, height: 26, borderRadius: "50%", flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center", background: color, color: "#111", fontWeight: 800, fontSize: 14 }}>{good ? <CheckGlyph /> : "!"}</span>
            <span style={{ ...strong, flex: 1, fontSize: 16 }}>{text}</span>
            {fix && <Button size="small" variant="primary" onClick={fix.run}>{fix.label}</Button>}
        </div>
    );
}

function CheckGlyph() {
    return <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="m5 12 5 5 9-10" /></svg>;
}

// Read only: what is set up and what still needs something, so the other pages are only for changes
export function WindowsOverview() {
    const runs = useRunHistory();
    const steps = useSetupSteps();
    const go = React.useContext(sectionNavContext());
    const last = runs[runs.length - 1];

    return (
        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
            <StatusLine steps={steps} />
            <div style={{ ...card, display: "flex", flexDirection: "column", padding: 4 }}>
                {steps.map((step, i) => <StepRow key={step.page} step={step} first={i === 0} go={go} />)}
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "0 4px" }}>
                <span style={descriptionText}>Last run</span>
                {last
                    ? <>
                        <span style={{ display: "flex", flexShrink: 0 }}><OutcomeChip run={last} /></span>
                        <TruncatedText text={last.routineName} style={labelText} />
                        <span style={{ ...descriptionText, flexShrink: 0 }}>{formatTimeAgo(last.startedAt)}</span>
                    </>
                    : <span style={descriptionText}>none yet</span>}
                <span style={{ flex: 1 }} />
                {last && <button type="button" className="vc-sora-seeall" onClick={() => go("history")}>Run history</button>}
            </div>
        </div>
    );
}
