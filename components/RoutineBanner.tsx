/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { React, useEffect, useReducer, useState } from "@webpack/common";

import { stopRoutineRun, useRoutineRun } from "../services/automation/AutomationRunner";
import { clock } from "../services/automation/history";
import { useRunHistory } from "../stores/RunHistoryStore";
import { openRunDetail } from "./automation/RunDetailModal";
import { TimerIcon } from "./icons/BannerIcons";
import { DrainBanner } from "./ui/DrainBanner";
import { COLORS } from "./ui/styles";

const SHOW_ENDED_MS = 30_000;

export interface RoutineBannerProps {
    style?: React.CSSProperties;
    className?: string;
}

/** Shows the running routine with what it used so far, then why it ended for a short while. */
export function RoutineBanner({ style, className }: RoutineBannerProps) {
    const run = useRoutineRun();
    const [, tick] = useReducer(x => x + 1, 0);

    const [dismissed, setDismissed] = useState<number | null>(null);

    const running = run.status === "running";
    const recent = !running && run.endedAt != null && run.endedAt !== dismissed && Date.now() - run.endedAt < SHOW_ENDED_MS;

    useEffect(() => {
        if (!running && !recent) return;
        const id = setInterval(tick, 1000);
        return () => clearInterval(id);
    }, [running, recent]);

    // The run that is going, or the last one when idle
    const lastId = useRunHistory().at(-1)?.id;
    const seeLog = lastId && (
        <span
            role="button"
            onClick={e => { e.stopPropagation(); openRunDetail(lastId); }}
            style={{ fontSize: 12, fontWeight: 600, color: COLORS.brand, cursor: "pointer", flexShrink: 0 }}
        >
            See log
        </span>
    );

    if (running) {
        const used = Object.entries(run.used).map(([name, amount]) => `${name} ${amount}${run.totals[name] ? `/${run.totals[name]}` : ""}`).join(", ");
        return (
            <DrainBanner
                accent="var(--green-400)"
                icon={<TimerIcon size={21} />}
                title={run.round > 0 ? `Routine ${run.routineName}, round ${run.round}` : `Routine ${run.routineName}`}
                subtitle={used || run.step || "Starting"}
                time={clock(Date.now() - (run.startedAt ?? Date.now()))}
                action="Stop"
                tooltip={`${run.step || "Running"}
Click Stop to end the routine.`}
                fraction={1}
                openEnded
                buttonOnly
                onClick={() => stopRoutineRun("stopped by you")}
                extra={seeLog}
                style={style}
                className={className}
            />
        );
    }

    if (!recent) return null;

    return (
        <DrainBanner
            accent="var(--blue-400)"
            icon={<TimerIcon size={21} />}
            title={`Routine ${run.routineName} ended`}
            subtitle={run.endedBecause ?? ""}
            time="Ended"
            action="Hide"
            tooltip="Click anywhere to hide this."
            fraction={1 - (Date.now() - run.endedAt!) / SHOW_ENDED_MS}
            onClick={() => setDismissed(run.endedAt)}
            extra={seeLog}
            style={style}
            className={className}
        />
    );
}
