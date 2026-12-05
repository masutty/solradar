/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import type { Snipe } from "../../models/Snipe";
import { AUTOMATION_WEBHOOK_EVENTS, AutomationEvent, settings } from "../../settings";
import { expectedBiomes, formatBiomes } from "../../stores/TriggerStore";
import { sendWebhook } from "../../utils";

const COLORS: Record<AutomationEvent, number> = {
    started: 0x5865F2,
    finished: 0x57F287,
    storageFull: 0xFEE75C,
    outOfItem: 0xFEE75C,
    checkFailed: 0xED4245,
    userBack: 0xEB459E,
    itemUsed: 0x4F545C,
};

// A picture of the game only helps when something went wrong
const WITH_SCREENSHOT = new Set<AutomationEvent>(["checkFailed", "storageFull", "outOfItem"]);

const SCREENSHOT_FILE = "screenshot.png";

/** Whether the user wants this event. A key added later reads its default. */
export const eventOn = (kind: AutomationEvent) => ({ ...AUTOMATION_WEBHOOK_EVENTS, ...settings.store.automationWebhookEvents })[kind];

/** The webhook the routine events go to: its own, or the global one. Empty when neither is set. */
export function automationWebhookUrl(): string {
    return settings.store.automationWebhookUrl.trim() || settings.store.globalWebhookUrl.trim();
}

/** Posts one routine event. Does nothing when the webhook or the event is off, unless `force` is set (the test button). Throws when the post fails. */
export async function sendAutomationEvent(
    kind: AutomationEvent,
    info: { snipe?: Snipe; title: string; lines: string[]; png?: string; },
    force = false,
): Promise<void> {
    const url = automationWebhookUrl();
    if (!url) return;
    if (!force && !(settings.store.automationWebhookEnabled && eventOn(kind))) return;

    const { snipe } = info;
    const lines = snipe
        ? [`Trigger: ${snipe.trigger.name}`, `Biome: ${formatBiomes(expectedBiomes(snipe.trigger))}`, ...info.lines]
        : info.lines;
    const withPicture = Boolean(info.png) && WITH_SCREENSHOT.has(kind) && settings.store.automationWebhookScreenshot;

    const body = {
        embeds: [{
            title: info.title,
            description: lines.join("\n"),
            color: COLORS[kind],
            timestamp: new Date().toISOString(),
            image: withPicture ? { url: `attachment://${SCREENSHOT_FILE}` } : undefined,
            footer: { text: "SolRadar" },
        }],
    };

    await sendWebhook(url, JSON.stringify(body), withPicture ? `data:image/png;base64,${info.png}` : undefined, SCREENSHOT_FILE);
}

/** Whether a kind takes a screenshot, so the runner skips the capture when it would not be sent. */
export function wantsScreenshot(kind: AutomationEvent): boolean {
    return WITH_SCREENSHOT.has(kind) && settings.store.automationWebhookScreenshot;
}

/** Whether an event would be posted, so the runner skips the work when it would not be. */
export function eventEnabled(kind: AutomationEvent): boolean {
    return settings.store.automationWebhookEnabled && eventOn(kind) && Boolean(automationWebhookUrl());
}
