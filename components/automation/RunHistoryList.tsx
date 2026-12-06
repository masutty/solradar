/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Button } from "@components/Button";
import { Paragraph } from "@components/Paragraph";
import { Alerts } from "@webpack/common";

import { RunHistoryStore, useRunHistory } from "../../stores/RunHistoryStore";
import type { RunRecord } from "../../services/automation/history";
import { Trigger, useTriggers } from "../../stores/TriggerStore";
import { TruncatedText } from "../ui/TruncatedText";
import { descriptionText, labelText, rowCard } from "../ui/styles";
import { OutcomeChip, openRunDetail, StartedBy } from "./RunDetailModal";

function confirmClear(): void {
    Alerts.show({
        title: "Clear history",
        body: <Paragraph>Delete every run and its pictures?</Paragraph>,
        confirmText: "Clear",
        cancelText: "Cancel",
        onConfirm: () => RunHistoryStore.clear(),
    });
}

/** One run in one line: routine, result, what started it and when. Opens the run detail. */
export function RunRow({ run, triggers }: { run: RunRecord; triggers: Trigger[]; }) {
    return (
        <div
            role="button"
            tabIndex={0}
            onClick={() => openRunDetail(run.id)}
            onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openRunDetail(run.id); } }}
            className="vc-sora-hovercard"
            style={{ ...rowCard, gap: 10 }}
        >
            <TruncatedText text={run.routineName} style={labelText} />
            <span style={{ flexShrink: 0, display: "flex" }}><OutcomeChip run={run} /></span>
            <span style={{ flex: 1 }} />
            <StartedBy run={run} triggers={triggers} />
            <span style={{ ...descriptionText, flexShrink: 0, width: 130, textAlign: "right", fontVariantNumeric: "tabular-nums" }}>
                {new Date(run.startedAt).toLocaleString(undefined, { dateStyle: "short", timeStyle: "short" })}
            </span>
        </div>
    );
}

export function RunHistoryList() {
    const runs = useRunHistory();
    const triggers = useTriggers();
    const newestFirst = [...runs].reverse();

    return (
        <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            {runs.length > 0 && (
                <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 4 }}>
                    <Button size="small" variant="dangerSecondary" onClick={confirmClear}>Clear history</Button>
                </div>
            )}
            {newestFirst.map(run => <RunRow key={run.id} run={run} triggers={triggers} />)}
            {!runs.length && <span style={{ ...descriptionText, padding: "4px 14px" }}>No runs yet.</span>}
        </div>
    );
}
