/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Button } from "@components/Button";
import { FormSwitch } from "@components/FormSwitch";
import { React, showToast } from "@webpack/common";

import { AUTOMATION_WEBHOOK_EVENTS, AutomationEvent, settings } from "../../../settings";
import { automationWebhookUrl, sendAutomationEvent } from "../../../services/automation/webhook";
import { descriptionText, labelText, rowCard } from "../../ui/styles";

const EVENTS: { key: AutomationEvent; label: string; }[] = [
    { key: "started", label: "The routine starts" },
    { key: "finished", label: "The routine ends" },
    { key: "storageFull", label: "Aura storage is full" },
    { key: "outOfItem", label: "An item runs out" },
    { key: "checkFailed", label: "A check fails" },
    { key: "userBack", label: "You come back" },
    { key: "itemUsed", label: "Each time an item is used" },
];

export function AutomationWebhookEvents() {
    const stored = settings.use(["automationWebhookEvents"]).automationWebhookEvents;
    const events = { ...AUTOMATION_WEBHOOK_EVENTS, ...stored };

    return (
        <div style={{ ...rowCard, flexDirection: "column", alignItems: "stretch" }}>
            <span style={labelText}>Send a message when</span>
            {EVENTS.map(({ key, label }) => (
                <FormSwitch
                    key={key}
                    title={label}
                    value={!!events[key]}
                    onChange={v => { settings.store.automationWebhookEvents = { ...events, [key]: v }; }}
                    hideBorder
                />
            ))}
        </div>
    );
}

export function AutomationWebhookTest() {
    // Reads the settings so the button follows the URL fields
    settings.use(["automationWebhookUrl", "globalWebhookUrl"]);
    const [busy, setBusy] = React.useState(false);
    const url = automationWebhookUrl();

    const send = async () => {
        setBusy(true);
        try {
            await sendAutomationEvent("started", { title: "Routine started", lines: ["This is a test message from SolRadar."] }, true);
            showToast({ text: "Test message sent", variant: "success" });
        } catch (err) {
            showToast({ text: `Could not send: ${(err as Error).message}`, variant: "critical" });
        } finally {
            setBusy(false);
        }
    };

    return (
        <div style={{ ...rowCard, justifyContent: "space-between", gap: 12 }}>
            <div style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
                <span style={labelText}>Send a test message</span>
                <span style={descriptionText}>{url ? "Posts a sample message to the webhook." : "Set a webhook URL here or a global webhook first."}</span>
            </div>
            <Button size="small" variant="primary" disabled={!url || busy} onClick={send}>Send test</Button>
        </div>
    );
}
