/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import type { Snipe } from "../../models/Snipe";
import { AUTOMATION_WEBHOOK_EVENTS, AutomationEvent, settings } from "../../settings";
import { expectedBiomes, formatBiomes } from "../../stores/TriggerStore";
import { sendWebhook } from "../../utils";
import { COMPONENTS_V2_FLAG, container, mediaGallery, separator, text, withComponents } from "../forwardMessage";

const COLORS: Record<AutomationEvent, number> = {
    started: 0x5865F2,
    finished: 0x57F287,
    storageFull: 0xFEE75C,
    outOfItem: 0xFEE75C,
    checkFailed: 0xED4245,
    userBack: 0xEB459E,
    itemUsed: 0x4F545C,
    purchaseBlocked: 0xED4245,
    screenshot: 0x4F545C,
};

// A picture of the game only helps when something went wrong
const WITH_SCREENSHOT = new Set<AutomationEvent>(["checkFailed", "storageFull", "outOfItem", "purchaseBlocked", "screenshot"]);

// Sent whenever a webhook URL is set, even when the webhook or the event is off, and always with the picture. A screenshot step is its own opt-in.
const ALWAYS_SENT = new Set<AutomationEvent>(["purchaseBlocked", "screenshot"]);

const SCREENSHOT_FILE = "screenshot.png";

// Lines with these labels describe the run. The other lines are per-item counts and go in their own block.
const FACTS = ["Trigger", "Biome", "Routine", "Item"];

const escapeMd = (s: string) => s.replace(/([\*_`~|[\]<>])/g, "\$1");

function factLine(line: string): string | null {
    const m = /^([^:]+): (.*)$/.exec(line);
    return m && FACTS.includes(m[1]) ? `**${m[1]}:** ${escapeMd(m[2])}` : null;
}

/** The message as a components v2 card: title, facts, item counts, reason, picture, time. */
function card(kind: AutomationEvent, title: string, lines: string[], picture: boolean): object {
    const facts: string[] = [];
    const counts: string[] = [];
    const notes: string[] = [];
    let reason = "";
    for (const line of lines) {
        const fact = factLine(line);
        if (kind === "screenshot" && !fact) notes.push(escapeMd(line));
        else if (line.startsWith("Reason: ")) reason = line.slice("Reason: ".length);
        else if (fact) facts.push(fact);
        else counts.push(`- ${escapeMd(line)}`);
    }

    const parts: object[] = [text(`### ${escapeMd(title)}`)];
    if (facts.length) parts.push(separator(), text(facts.join("\n")));
    if (notes.length) parts.push(separator(), text(notes.join("\n")));
    if (counts.length) parts.push(separator(), text(["**Items**", ...counts].join("\n")));
    if (reason) parts.push(separator(), text(`**Why**\n> ${escapeMd(reason)}`));
    if (picture) parts.push(separator(), mediaGallery(`attachment://${SCREENSHOT_FILE}`));
    parts.push(separator(), text(`-# <t:${Math.floor(Date.now() / 1000)}:R> · SolRadar`));

    return {
        flags: COMPONENTS_V2_FLAG,
        allowed_mentions: { parse: [] },
        components: [container(parts, COLORS[kind])],
    };
}

/** Whether the user wants this event. A key added later reads its default. */
export const eventOn = (kind: AutomationEvent) => ALWAYS_SENT.has(kind) || ({ ...AUTOMATION_WEBHOOK_EVENTS, ...settings.store.automationWebhookEvents })[kind];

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
    if (!force && !ALWAYS_SENT.has(kind) && !(settings.store.automationWebhookEnabled && eventOn(kind))) return;

    const { snipe } = info;
    const lines = snipe
        ? [`Trigger: ${snipe.trigger.name}`, `Biome: ${formatBiomes(expectedBiomes(snipe.trigger))}`, ...info.lines]
        : info.lines;
    const withPicture = Boolean(info.png) && WITH_SCREENSHOT.has(kind) && (ALWAYS_SENT.has(kind) || settings.store.automationWebhookScreenshot);

    const post = (picture: boolean) => sendWebhook(
        withComponents(url),
        JSON.stringify(card(kind, info.title, lines, picture)),
        picture ? `data:image/png;base64,${info.png}` : undefined,
        SCREENSHOT_FILE,
    );
    try {
        await post(withPicture);
    } catch (err) {
        // Discord may refuse the file next to the card: the message matters more than the picture
        if (!withPicture) throw err;
        await post(false);
    }
}

/** Whether a kind takes a screenshot, so the runner skips the capture when it would not be sent. */
export function wantsScreenshot(kind: AutomationEvent): boolean {
    return WITH_SCREENSHOT.has(kind) && (ALWAYS_SENT.has(kind) || settings.store.automationWebhookScreenshot);
}

/** Whether an event would be posted, so the runner skips the work when it would not be. */
export function eventEnabled(kind: AutomationEvent): boolean {
    return (ALWAYS_SENT.has(kind) || (settings.store.automationWebhookEnabled && eventOn(kind))) && Boolean(automationWebhookUrl());
}
