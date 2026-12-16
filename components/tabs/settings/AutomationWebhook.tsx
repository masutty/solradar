/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Button } from "@components/Button";
import { Checkbox, React, showToast, TextInput, Tooltip } from "@webpack/common";

import { doneCard } from "../../../services/automation/cards";
import { automationWebhookUrl, sendCard } from "../../../services/automation/report";
import { AUTOMATION_WEBHOOK_EVENTS, AutomationEvent, settings } from "../../../settings";
import { COLORS, descriptionText, labelText, rowCard } from "../../ui/styles";

const EVENTS: { key: AutomationEvent; label: string; }[] = [
    { key: "playWorked", label: "Play got into the game" },
    { key: "playFailed", label: "Play failed" },
    { key: "started", label: "A routine runs, kept up to date" },
    { key: "finished", label: "A routine ends" },
    { key: "checkFailed", label: "A routine fails" },
    { key: "storageFull", label: "Aura storage is full" },
    { key: "purchaseBlocked", label: "A purchase window opens" },
];

// Sent whatever the toggles say, because it guards real money
const ALWAYS_ON: AutomationEvent[] = ["purchaseBlocked"];

export function AutomationWebhookEvents() {
    const stored = settings.use(["automationWebhookEvents"]).automationWebhookEvents;
    const events = { ...AUTOMATION_WEBHOOK_EVENTS, ...stored };

    return (
        <div style={{ ...rowCard, flexDirection: "column", alignItems: "stretch" }}>
            <span style={labelText}>Send a message when</span>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: "10px 16px", paddingTop: 4 }}>
                {EVENTS.map(({ key, label }) => (
                    <Checkbox
                        key={key}
                        value={ALWAYS_ON.includes(key) || !!events[key]}
                        disabled={ALWAYS_ON.includes(key)}
                        onChange={(_, v) => { settings.store.automationWebhookEvents = { ...events, [key]: v }; }}
                        size={20}
                    >
                        {ALWAYS_ON.includes(key)
                            ? <Tooltip text="Always sent, because it guards real money">{props => <span {...props} style={{ color: COLORS.text, fontSize: 14 }}>{label}</span>}</Tooltip>
                            : <span style={{ color: COLORS.text, fontSize: 14 }}>{label}</span>}
                    </Checkbox>
                ))}
            </div>
        </div>
    );
}

// The URL field and its test button share one row
export function AutomationWebhookUrl() {
    const stored = settings.use(["automationWebhookUrl", "globalWebhookUrl"]).automationWebhookUrl ?? "";
    const [raw, setRaw] = React.useState(stored);
    const [busy, setBusy] = React.useState(false);
    React.useEffect(() => setRaw(stored), [stored]);

    // Saved after a short pause, like the other text settings
    React.useEffect(() => {
        if (raw === stored) return;
        const t = setTimeout(() => { settings.store.automationWebhookUrl = raw.trim(); }, 400);
        return () => clearTimeout(t);
    }, [raw]);

    const send = async () => {
        settings.store.automationWebhookUrl = raw.trim();
        setBusy(true);
        try {
            await sendCard({ card: doneCard({ trigger: "Test message", routine: "Example routine", play: "In the game after 14 s, 1 click", items: [{ name: "Lucky Potion", used: 2, total: 2 }], out: [], reason: "", outcome: "finished", tookMs: 72_000 }) });
            showToast({ text: "Test message sent", variant: "success" });
        } catch (err) {
            showToast({ text: `Could not send: ${(err as Error).message}`, variant: "critical" });
        } finally {
            setBusy(false);
        }
    };

    const canSend = !!raw.trim() || !!automationWebhookUrl();

    return (
        <div style={{ ...rowCard, flexDirection: "column", alignItems: "stretch", gap: 8 }}>
            <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                <span style={labelText}>Webhook URL</span>
                <span style={descriptionText}>Leave empty to use the global webhook.</span>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                    <TextInput value={raw} placeholder="https://discord.com/api/webhooks/..." onChange={setRaw} />
                </div>
                <Tooltip text={canSend ? "Posts a sample message to the webhook" : "Set a webhook URL here or a global webhook first"}>
                    {props => (
                        <span {...props} style={{ flexShrink: 0 }}>
                            <Button size="medium" variant="secondary" style={{ minHeight: 40 }} disabled={!canSend || busy} onClick={send}>Send test</Button>
                        </span>
                    )}
                </Tooltip>
            </div>
        </div>
    );
}
