/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Button } from "@components/Button";
import { copyToClipboard } from "@utils/clipboard";
import { React } from "@webpack/common";

import { buildAutomationReport } from "../../../services/automation/debugReport";
import { showToast } from "../../../utils";
import { descriptionText, labelText, rowCard } from "../../ui/styles";

export function DebugInfo() {
    const [busy, setBusy] = React.useState(false);
    const copy = async () => {
        setBusy(true);
        try {
            await copyToClipboard(await buildAutomationReport());
            showToast({ text: "Copied. Paste it in the chat.", variant: "success" });
        } catch (err) {
            showToast({ text: `Could not copy it: ${(err as Error).message}`, variant: "critical" });
        } finally {
            setBusy(false);
        }
    };
    return (
        <div style={rowCard}>
            <div style={{ display: "flex", flexDirection: "column", gap: 2, flex: 1, minWidth: 0 }}>
                <span style={labelText}>Automation debug info</span>
                <span style={descriptionText}>Your presets, routines, last runs and what is read on the game. Join the game and keep it visible first. No token, webhook or server link.</span>
            </div>
            <Button size="small" disabled={busy} onClick={copy} style={{ flexShrink: 0 }}>{busy ? "Reading..." : "Copy"}</Button>
        </div>
    );
}
