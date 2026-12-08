/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import "../ui/modal.css";

import { Button } from "@components/Button";
import { Heading } from "@components/Heading";
import { copyToClipboard } from "@utils/clipboard";
import { React, showToast } from "@webpack/common";

import { clock, isDetailEvent, OUTCOME_LABEL, RunEvent, RunOutcome, RunRecord, usedSummary } from "../../services/automation/history";
import { Plan, useAutomation } from "../../stores/AutomationStore";
import { RunHistoryStore, useRunHistory } from "../../stores/RunHistoryStore";
import { Trigger, useTriggers } from "../../stores/TriggerStore";
import { TriggerIcon } from "../tabs/stats/parts";
import { ModalContent, ModalFooter, ModalHeader, ModalProps, ModalRoot, ModalSize, openModal } from "../ui/LegacyModal";
import { COLORS, descriptionText, labelText } from "../ui/styles";
import { TruncatedText } from "../ui/TruncatedText";
import { openPlanEditor } from "./PlanEditorModal";

const OUTCOME_COLOR: Record<RunOutcome, string> = {
    finished: COLORS.positive,
    cameBack: COLORS.warning,
    outOfItem: COLORS.warning,
    failed: COLORS.danger,
    stopped: COLORS.muted,
    purchase: COLORS.danger,
};

const THUMB_W = 240;
// The pictures are 960 wide and about 505 high, so the box is reserved before they load
const THUMB_H = Math.round(THUMB_W * 505 / 960);

export const pill: React.CSSProperties = {
    fontSize: 10,
    fontWeight: 600,
    borderRadius: 4,
    padding: "1px 5px",
    letterSpacing: "0.04em",
    textTransform: "uppercase",
    background: "var(--background-mod-strong)",
};

// The result in its own color, on a faint wash of that color
const outcomeChip = (color: string): React.CSSProperties => ({ ...pill, fontWeight: 700, whiteSpace: "nowrap", color, background: `color-mix(in srgb, ${color} 16%, transparent)` });

export function OutcomeChip({ run }: { run: RunRecord; }) {
    if (!run.outcome) return <span style={outcomeChip(COLORS.brand)}>Running</span>;
    return <span style={outcomeChip(OUTCOME_COLOR[run.outcome])}>{OUTCOME_LABEL[run.outcome]}</span>;
}

const triggerChip: React.CSSProperties = {
    display: "inline-flex",
    alignItems: "center",
    gap: 6,
    height: 22,
    maxWidth: 240,
    minWidth: 0,
    padding: "0 9px 0 3px",
    borderRadius: 999,
    background: "var(--background-mod-normal)",
    color: COLORS.label,
    fontSize: 12,
    fontWeight: 600,
    flexShrink: 1,
};

function PlayGlyph() {
    return (
        <span style={{ width: 16, height: 16, borderRadius: 5, flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center", background: "var(--background-mod-strong)" }}>
            <svg width="8" height="8" viewBox="0 0 24 24" fill="currentColor" aria-hidden><path d="M7 4v16l13-8Z" /></svg>
        </span>
    );
}

/** What started a run: its trigger, or the Test button. */
export function StartedBy({ run, triggers }: { run: RunRecord; triggers: Trigger[]; }) {
    if (run.test) return <span style={triggerChip}><PlayGlyph />Test button</span>;
    if (!run.triggerName) return null;
    const icon = triggers.find(t => t.name === run.triggerName)?.iconUrl;
    return (
        <span style={triggerChip}>
            <TriggerIcon src={icon} size={16} />
            <TruncatedText text={run.triggerName} />
        </span>
    );
}

/** The routine a run used, if it still exists. Runs saved before the id was kept match by name. */
export function planOfRun(run: RunRecord, plans: Plan[]): Plan | undefined {
    return run.planId ? plans.find(p => p.id === run.planId) : plans.find(p => p.name === run.routineName);
}

export const runDuration = (run: RunRecord) => clock((run.endedAt ?? Date.now()) - run.startedAt);

function logText(run: RunRecord): string {
    const lines = [
        `Routine: ${run.routineName}${run.test ? " (test)" : ""}`,
        `Started: ${new Date(run.startedAt).toLocaleString()}`,
        run.triggerName && `Trigger: ${run.triggerName}`,
        run.biome && `Biome: ${run.biome}`,
        `Result: ${run.outcome ? OUTCOME_LABEL[run.outcome] : "Running"}`,
        run.endedBecause && `Reason: ${run.endedBecause}`,
        `Used: ${usedSummary(run.used, run.totals) || "nothing"}`,
        `Duration: ${runDuration(run)}`,
        "",
        ...run.events.map(e => `[+${clock(e.at - run.startedAt)}] ${e.text}`),
    ];
    return lines.filter((l): l is string => typeof l === "string").join("\n");
}

const factLabel: React.CSSProperties = { fontSize: 11, fontWeight: 700, letterSpacing: "0.06em", textTransform: "uppercase", color: COLORS.muted };

function Fact({ label, children }: { label: string; children: React.ReactNode; }) {
    return (
        <div style={{ display: "flex", flexDirection: "column", gap: 5, minWidth: 0 }}>
            <span style={factLabel}>{label}</span>
            <div style={{ ...labelText, fontSize: 13, fontWeight: 500, minHeight: 22, display: "flex", alignItems: "center", minWidth: 0 }}>{children}</div>
        </div>
    );
}

const timeOf = (at: number) => new Date(at).toLocaleTimeString(undefined, { hourCycle: "h23" });
const TIME_W = 64;

type LogPart = { kind: "line"; event: RunEvent; } | { kind: "details"; at: number; events: RunEvent[]; };

// Runs of small click path actions fold into one row each
function logParts(events: RunEvent[]): LogPart[] {
    const parts: LogPart[] = [];
    events.forEach((event, i) => {
        const last = parts[parts.length - 1];
        if (!isDetailEvent(event)) parts.push({ kind: "line", event });
        else if (last?.kind === "details") last.events.push(event);
        else parts.push({ kind: "details", at: i, events: [event] });
    });
    return parts;
}

function Details({ events }: { events: RunEvent[]; }) {
    const [open, setOpen] = React.useState(false);
    const label = `${open ? "Hide " : ""}${events.length} ${events.length === 1 ? "detail" : "details"}`;

    return (
        <div style={{ paddingLeft: TIME_W + 12 }}>
            <button
                type="button"
                onClick={() => setOpen(o => !o)}
                aria-expanded={open}
                style={{ display: "inline-flex", alignItems: "center", gap: 6, height: 24, padding: "0 8px 0 4px", marginLeft: -4, border: 0, borderRadius: 6, background: "transparent", color: COLORS.muted, font: "inherit", fontSize: 12, fontWeight: 500, cursor: "pointer" }}
            >
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden style={{ rotate: open ? "90deg" : "0deg", transition: "rotate 0.15s ease-out" }}><path d="m9 6 6 6-6 6" /></svg>
                {label}
            </button>
            {open && (
                <div style={{ borderLeft: "2px solid var(--background-mod-strong)", margin: "0 0 4px 2px", paddingLeft: 12 }}>
                    {events.map((e, i) => (
                        <div key={i} style={{ fontFamily: "var(--font-code)", fontSize: 11.5, lineHeight: "19px", color: COLORS.muted, overflowWrap: "anywhere" }}>{e.text}</div>
                    ))}
                </div>
            )}
        </div>
    );
}

function RunDetail({ modalProps, runId }: { modalProps: ModalProps; runId: string; }) {
    const run = useRunHistory().find(r => r.id === runId);
    const triggers = useTriggers();
    const { plans } = useAutomation();
    const plan = run && !run.test ? planOfRun(run, plans) : undefined;
    const [shots, setShots] = React.useState<Record<string, string>>({});
    const [viewing, setViewing] = React.useState<string | null>(null);

    const shotCount = run?.events.filter(e => e.shot).length ?? 0;
    React.useEffect(() => {
        let stale = false;
        void RunHistoryStore.shots(runId).then(s => { if (!stale) setShots(s); });
        return () => { stale = true; };
    }, [runId, shotCount]);

    const copy = () => {
        if (!run) return;
        copyToClipboard(logText(run));
        showToast({ text: "Log copied", variant: "success" });
    };
    const remove = () => {
        RunHistoryStore.remove(runId);
        modalProps.onClose();
    };
    const used = run ? usedSummary(run.used, run.totals) : "";

    return (
        <ModalRoot {...modalProps} size={ModalSize.LARGE}>
            <ModalHeader className="vc-sora-modal-header vc-sora-modal-header-tall">
                <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 12, padding: "4px 0" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                        <Heading tag="h2" className="vc-sora-modal-title" style={{ margin: 0, minWidth: 0, display: "flex" }}>
                            <TruncatedText text={run ? run.routineName : "Run"} />
                        </Heading>
                        {run && <span style={{ flexShrink: 0, display: "flex" }}><OutcomeChip run={run} /></span>}
                        <span style={{ flex: 1 }} />
                        {run && <span style={{ ...descriptionText, flexShrink: 0, fontVariantNumeric: "tabular-nums" }}>{new Date(run.startedAt).toLocaleString()}</span>}
                    </div>
                    {run && (
                        <div style={{ display: "flex", gap: 32, flexWrap: "wrap" }}>
                            <Fact label={run.test ? "Started by" : "Trigger"}><StartedBy run={run} triggers={triggers} /></Fact>
                            {run.biome && <Fact label="Biome">{run.biome}</Fact>}
                            {used && <Fact label="Used">{used}</Fact>}
                            <Fact label="Took"><span style={{ fontVariantNumeric: "tabular-nums" }}>{runDuration(run)}</span></Fact>
                        </div>
                    )}
                    {run?.endedBecause && run.outcome !== "finished" && <span style={{ ...descriptionText, color: COLORS.warning }}>{run.endedBecause}</span>}
                </div>
            </ModalHeader>

            <ModalContent>
                <div style={{ display: "flex", flexDirection: "column", padding: "12px 0" }}>
                    {!run && <span style={descriptionText}>This run was deleted.</span>}
                    {run && viewing && (
                        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                            <div><Button size="small" variant="secondary" onClick={() => setViewing(null)}>Back</Button></div>
                            {shots[viewing]
                                ? <img src={`data:image/jpeg;base64,${shots[viewing]}`} style={{ width: "100%", borderRadius: 6, outline: "1px solid rgb(255 255 255 / 10%)", outlineOffset: -1 }} />
                                : <span style={descriptionText}>The picture is gone.</span>}
                        </div>
                    )}
                    {run && !viewing && logParts(run.events).map(part => part.kind === "details"
                        ? <Details key={`d${part.at}`} events={part.events} />
                        : (
                            <div key={`l${run.events.indexOf(part.event)}`} style={{ display: "flex", gap: 12, alignItems: "flex-start" }}>
                                <span style={{ fontFamily: "var(--font-code)", fontSize: 11, lineHeight: "22px", color: COLORS.muted, width: TIME_W, flexShrink: 0, fontVariantNumeric: "tabular-nums" }}>{timeOf(part.event.at)}</span>
                                <div style={{ minWidth: 0, display: "flex", flexDirection: "column" }}>
                                    <span style={{ fontSize: 13.5, lineHeight: "22px", fontWeight: 500, color: part.event.level === "warn" ? COLORS.warning : COLORS.label, overflowWrap: "anywhere" }}>{part.event.text}</span>
                                    {part.event.shot && (
                                        <div
                                            role="button"
                                            tabIndex={0}
                                            onClick={() => setViewing(part.event.shot!)}
                                            onKeyDown={k => { if (k.key === "Enter" || k.key === " ") { k.preventDefault(); setViewing(part.event.shot!); } }}
                                            style={{ width: THUMB_W, height: THUMB_H, margin: "4px 0 6px", borderRadius: 6, overflow: "hidden", background: "var(--background-mod-subtle)", outline: "1px solid rgb(255 255 255 / 10%)", outlineOffset: -1, cursor: "zoom-in" }}
                                        >
                                            {shots[part.event.shot] && <img src={`data:image/jpeg;base64,${shots[part.event.shot]}`} style={{ width: "100%", height: "100%", display: "block" }} />}
                                        </div>
                                    )}
                                </div>
                            </div>
                        ))}
                    {run && !viewing && !run.events.length && <span style={descriptionText}>Nothing logged yet.</span>}
                </div>
            </ModalContent>

            <ModalFooter className="vc-sora-modal-footer">
                <div style={{ display: "flex", alignItems: "center", gap: 8, width: "100%" }}>
                    <Button size="small" variant="dangerSecondary" disabled={!run} onClick={remove}>Delete run</Button>
                    <span style={{ flex: 1 }} />
                    {plan && <Button size="small" variant="secondary" onClick={() => openPlanEditor(plan)}>Open routine</Button>}
                    <Button size="small" variant="secondary" disabled={!run} onClick={copy}>Copy log</Button>
                    <Button size="small" variant="secondary" onClick={modalProps.onClose}>Close</Button>
                </div>
            </ModalFooter>
        </ModalRoot>
    );
}

export function openRunDetail(runId: string): void {
    openModal(p => <RunDetail modalProps={p} runId={runId} />);
}
