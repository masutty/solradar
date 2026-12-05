/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Button } from "@components/Button";
import { React } from "@webpack/common";

import { armDisengage } from "../../../services/automation/disengage";
import { Native } from "../../../utils";
import { descriptionText, labelText, rowCard } from "../../ui/styles";

interface IdleInfo { lastRealInputAt: number; userBack: boolean; hookAlive: boolean; }

/** Shows what the input hook sees, to check that real input is detected and injected input is not. */
export function AutomationDebug() {
    const [watching, setWatching] = React.useState(false);
    const [info, setInfo] = React.useState<IdleInfo | null>(null);
    const [error, setError] = React.useState<string | null>(null);
    const [, tick] = React.useState(0);

    React.useEffect(() => {
        if (!watching) return;
        let stopped = false;
        const poll = async () => {
            const res = await Native.winInput({ op: "idleInfo" });
            if (stopped) return;
            if (res.ok) { setInfo(res); setError(null); } else setError(res.error);
            tick(n => n + 1);
        };
        poll();
        const id = setInterval(poll, 1000);
        return () => { stopped = true; clearInterval(id); };
    }, [watching]);

    const age = info?.lastRealInputAt ? `${Math.round((Date.now() - info.lastRealInputAt) / 1000)} s ago` : "none yet";
    const detail = error ?? (info ? `last real input: ${age} · userBack: ${info.userBack} · hookAlive: ${info.hookAlive}` : "Not watching");

    return (
        <div style={rowCard}>
            <div style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
                <span style={labelText}>Watch input</span>
                <span style={descriptionText}>{detail}</span>
            </div>
            <div style={{ display: "flex", gap: 8 }}>
                <Button size="small" variant="secondary" onClick={() => armDisengage()}>Arm</Button>
                <Button size="small" variant={watching ? "dangerPrimary" : "secondary"} onClick={() => setWatching(w => !w)}>
                    {watching ? "Stop" : "Watch"}
                </Button>
            </div>
        </div>
    );
}
