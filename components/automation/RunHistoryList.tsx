/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Button } from "@components/Button";
import { Paragraph } from "@components/Paragraph";
import { Alerts } from "@webpack/common";

import { usedSummary } from "../../services/automation/history";
import { RunHistoryStore, useRunHistory } from "../../stores/RunHistoryStore";
import { COLORS, descriptionText, labelText, rowCard } from "../ui/styles";
import { OutcomeChip, openRunDetail, pill, runDuration } from "./RunDetailModal";

function confirmClear(): void {
    Alerts.show({
        title: "Clear history",
        body: <Paragraph>Delete every run and its pictures?</Paragraph>,
        confirmText: "Clear",
        cancelText: "Cancel",
        onConfirm: () => RunHistoryStore.clear(),
    });
}

export function RunHistoryList() {
    const runs = useRunHistory();
    const newestFirst = [...runs].reverse();

    return (
        <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            {newestFirst.map(run => {
                const used = usedSummary(run.used, run.totals);
                const where = [run.triggerName, run.biome].filter(Boolean).join(" · ");
                return (
                    <div
                        key={run.id}
                        role="button"
                        tabIndex={0}
                        onClick={() => openRunDetail(run.id)}
                        onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openRunDetail(run.id); } }}
                        style={{ ...rowCard, cursor: "pointer" }}
                    >
                        <div style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0, flex: 1 }}>
                            <span style={{ ...labelText, display: "flex", alignItems: "center", gap: 8 }}>
                                {run.routineName}
                                {run.test && <span style={{ ...pill, color: COLORS.muted }}>Test</span>}
                                <OutcomeChip run={run} />
                            </span>
                            <span style={descriptionText}>
                                {[new Date(run.startedAt).toLocaleString(), where, used].filter(Boolean).join(" · ")}
                            </span>
                        </div>
                        <span style={{ ...descriptionText, flexShrink: 0 }}>{runDuration(run)}</span>
                    </div>
                );
            })}
            {!runs.length && <span style={{ ...descriptionText, padding: "4px 14px" }}>No runs yet.</span>}
            {runs.length > 0 && <div><Button size="small" variant="dangerSecondary" onClick={confirmClear}>Clear history</Button></div>}
        </div>
    );
}
