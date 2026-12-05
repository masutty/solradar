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

import { clock, OUTCOME_LABEL, RunOutcome, RunRecord, usedSummary } from "../../services/automation/history";
import { RunHistoryStore, useRunHistory } from "../../stores/RunHistoryStore";
import { ModalContent, ModalFooter, ModalHeader, ModalProps, ModalRoot, ModalSize, openModal } from "../ui/LegacyModal";
import { COLORS, descriptionText, labelText } from "../ui/styles";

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

export function OutcomeChip({ run }: { run: RunRecord; }) {
    if (!run.outcome) return <span style={{ ...pill, color: COLORS.brand }}>Running</span>;
    return <span style={{ ...pill, color: OUTCOME_COLOR[run.outcome] }}>{OUTCOME_LABEL[run.outcome]}</span>;
}

export const runDuration = (run: RunRecord) => clock((run.endedAt ?? Date.now()) - run.startedAt);

export function runFacts(run: RunRecord): string {
    const used = usedSummary(run.used, run.totals);
    return [
        new Date(run.startedAt).toLocaleString(),
        run.triggerName && `Trigger ${run.triggerName}`,
        run.biome && `Biome ${run.biome}`,
        used && `Used ${used}`,
        runDuration(run),
    ].filter(Boolean).join(" · ");
}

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

function RunDetail({ modalProps, runId }: { modalProps: ModalProps; runId: string; }) {
    const run = useRunHistory().find(r => r.id === runId);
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

    return (
        <ModalRoot {...modalProps} size={ModalSize.LARGE}>
            <ModalHeader className="vc-sora-modal-header vc-sora-modal-header-tall">
                <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 2 }}>
                    <Heading tag="h2" className="vc-sora-modal-title" style={{ margin: 0, display: "flex", alignItems: "center", gap: 8 }}>
                        {run ? run.routineName : "Run"}
                        {run?.test && <span style={{ ...pill, color: COLORS.muted }}>Test</span>}
                        {run && <OutcomeChip run={run} />}
                    </Heading>
                    {run && <span style={descriptionText}>{runFacts(run)}</span>}
                    {run?.endedBecause && <span style={descriptionText}>{run.endedBecause}</span>}
                </div>
            </ModalHeader>

            <ModalContent>
                <div style={{ display: "flex", flexDirection: "column", gap: 8, padding: "12px 0" }}>
                    {!run && <span style={descriptionText}>This run was deleted.</span>}
                    {run && viewing && (
                        <>
                            <div><Button size="small" variant="secondary" onClick={() => setViewing(null)}>Back</Button></div>
                            {shots[viewing]
                                ? <img src={`data:image/jpeg;base64,${shots[viewing]}`} style={{ width: "100%", borderRadius: 6 }} />
                                : <span style={descriptionText}>The picture is gone.</span>}
                        </>
                    )}
                    {run && !viewing && run.events.map((e, i) => (
                        <div key={i} style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                            <div style={{ display: "flex", gap: 8, alignItems: "baseline" }}>
                                <span style={{ ...descriptionText, fontFamily: "var(--font-code)", flexShrink: 0 }}>+{clock(e.at - run.startedAt)}</span>
                                <span style={{ ...labelText, fontSize: 13, color: e.level === "warn" ? COLORS.warning : COLORS.label, minWidth: 0, overflowWrap: "anywhere" }}>{e.text}</span>
                            </div>
                            {e.shot && (
                                <div
                                    role="button"
                                    tabIndex={0}
                                    onClick={() => setViewing(e.shot!)}
                                    onKeyDown={k => { if (k.key === "Enter" || k.key === " ") { k.preventDefault(); setViewing(e.shot!); } }}
                                    style={{ width: THUMB_W, height: THUMB_H, borderRadius: 6, overflow: "hidden", background: "var(--background-mod-subtle)", cursor: "pointer", marginLeft: 44 }}
                                >
                                    {shots[e.shot] && <img src={`data:image/jpeg;base64,${shots[e.shot]}`} style={{ width: "100%", height: "100%", display: "block" }} />}
                                </div>
                            )}
                        </div>
                    ))}
                    {run && !viewing && !run.events.length && <span style={descriptionText}>Nothing logged yet.</span>}
                </div>
            </ModalContent>

            <ModalFooter className="vc-sora-modal-footer">
                <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, width: "100%" }}>
                    <Button size="small" variant="secondary" disabled={!run} onClick={copy}>Copy log</Button>
                    <Button size="small" variant="dangerSecondary" disabled={!run} onClick={remove}>Delete run</Button>
                    <Button size="small" variant="secondary" onClick={modalProps.onClose}>Close</Button>
                </div>
            </ModalFooter>
        </ModalRoot>
    );
}

export function openRunDetail(runId: string): void {
    openModal(p => <RunDetail modalProps={p} runId={runId} />);
}
