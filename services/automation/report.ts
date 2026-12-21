/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Logger } from "../../logger";
import type { Snipe } from "../../models/Snipe";
import { AUTOMATION_WEBHOOK_EVENTS, AutomationEvent, settings } from "../../settings";
import type { Area } from "../../stores/AutomationStore";
import { sendWebhook } from "../../utils";
import { withComponents } from "../cardParts";
import { showNotification } from "../heldNotifications";
import { PRIORITY, refusedFile } from "../webhookQueue";
import { blindCard, Card, cardBody, clicks, failCard, PICTURE_NAME, playCard, playFailCard, took } from "./cards";
import { call, isStop } from "./helper";
import { createLiveCard, LiveCard } from "./liveCard";
import { markPicture } from "./marks";

// Tells the user how the automation is going: webhook cards, and a desktop notification when something failed

const logger = new Logger("SolRadar.Report");

export const PICTURE_WIDTH = 1600;
export const PICTURE_QUALITY = 85;

// Sent whenever a webhook URL is set, even when routine events are off. A screenshot step is its own opt-in.
const ALWAYS_SENT = new Set<AutomationEvent>(["purchaseBlocked", "screenshot"]);

/** The webhook the routine events go to: its own, or the global one. Empty when neither is set. */
export function automationWebhookUrl(): string {
    return settings.store.automationWebhookUrl.trim() || settings.store.globalWebhookUrl.trim();
}

/** Whether an event would be posted. An event added later reads its default. */
export function eventEnabled(kind: AutomationEvent): boolean {
    if (!automationWebhookUrl()) return false;
    return ALWAYS_SENT.has(kind) || (settings.store.automationWebhookEnabled && { ...AUTOMATION_WEBHOOK_EVENTS, ...settings.store.automationWebhookEvents }[kind]);
}

/** Whether a message of this kind carries a picture, so none is taken for nothing. */
export const wantsPicture = (kind: AutomationEvent) => eventEnabled(kind) && (ALWAYS_SENT.has(kind) || settings.store.automationWebhookScreenshot);

// --- Sending ---

export interface Message { card: Card; jpg?: string; }

async function deliver({ card, jpg }: Message, url: string, priority: number, messageId?: string): Promise<string | null> {
    const send = (picture: boolean) => sendWebhook({
        url: withComponents(url),
        method: messageId ? "PATCH" : "POST",
        messageId,
        body: JSON.stringify(cardBody(card, picture)),
        file: picture ? { dataUrl: `data:image/jpeg;base64,${jpg}`, name: PICTURE_NAME } : undefined,
    }, priority);
    try {
        return (await send(Boolean(jpg))).id ?? null;
    } catch (err) {
        // The message matters more than the picture
        if (!jpg || !refusedFile(err)) throw err;
        return (await send(false)).id ?? null;
    }
}

const warn = (err: unknown) => logger.warn(`Webhook failed: ${(err as Error).message}`);

/** Posts a card without checking the toggles, for the test button. Throws when it fails. */
export async function sendCard(message: Message, priority: number = PRIORITY.event): Promise<void> {
    await deliver(message, automationWebhookUrl(), priority);
}

/** Posts a card when its event is on. Never throws and never waits. */
export function post(kind: AutomationEvent, message: Message): void {
    if (eventEnabled(kind)) void sendCard(message, kind === "purchaseBlocked" ? PRIORITY.purchase : PRIORITY.event).catch(warn);
}

// --- Pictures ---

export interface Shot {
    jpg?: string;
    /** Something is on top of the game, so a picture would show it. */
    covered?: true;
    /** The program on top of it, when Windows tells. */
    by?: string;
    /** The picture is of the whole screen, because the user asked for one when the game is covered. */
    wholeScreen?: true;
}

interface Look { visible?: boolean; w: number; coveredBy?: string | null; }

async function coveredShot(pid: number, look: Look): Promise<Shot> {
    const shot: Shot = { covered: true, by: look.coveredBy ?? undefined };
    if (!settings.store.automationWebhookWholeScreen) return shot;
    try {
        const { jpg } = await call<{ jpg: string; }>({ op: "screenJpeg", pid, w: PICTURE_WIDTH, q: PICTURE_QUALITY });
        return { ...shot, jpg, wholeScreen: true };
    } catch (err) {
        logger.warn(`Could not take the whole screen: ${isStop(err) ? err.stop : (err as Error).message}`);
        return shot;
    }
}

const jpegOfFrame = (width: number) => call<{ jpg: string; }>({ op: "frameJpeg", w: Math.min(PICTURE_WIDTH, width), q: PICTURE_QUALITY });

/** A picture of the game right now. It only looks, so it never takes the focus or moves the mouse. */
export async function lookShot(pid: number): Promise<Shot> {
    try {
        const look = await call<Look>({ op: "snapshot", pid, look: true });
        return look.visible ? { jpg: (await jpegOfFrame(look.w)).jpg } : await coveredShot(pid, look);
    } catch {
        return {};
    }
}

/**
 * The picture the bot just read, so the message shows what it saw and not what came after. The second look only tells if
 * something covers the game. Both are queued before this returns, so a later snapshot cannot replace the frame.
 */
export async function frameShot(pid: number, width: number): Promise<Shot> {
    const frame = jpegOfFrame(width);
    const look = call<Look>({ op: "snapshot", pid, look: true });
    const [f, l] = await Promise.allSettled([frame, look]);
    if (l.status === "rejected" || f.status === "rejected") return {};
    return l.value.visible ? { jpg: f.value.jpg } : coveredShot(pid, l.value);
}

/** Marks a spot or an area on a picture. A picture that cannot be marked is sent as it is. */
export async function marked(shot: Shot, at: Omit<Area, "w" | "h"> & { w?: number; h?: number; } | undefined): Promise<string | undefined> {
    // The spot is a part of the game, not of the whole screen
    if (!shot.jpg || !at || shot.wholeScreen) return shot.jpg;
    try {
        return await markPicture(shot.jpg, { x: at.x, y: at.y, w: at.w ?? 0, h: at.h ?? 0 });
    } catch (err) {
        logger.warn(`Could not mark the picture: ${(err as Error).message}`);
        return shot.jpg;
    }
}

/** Why the message has no picture of the game, or undefined. */
export function noPictureNote(shot: Shot): string | undefined {
    if (!shot.covered) return undefined;
    return `${shot.wholeScreen ? "Whole screen" : "No picture"}, because ${shot.by ?? "something"} covers Roblox`;
}

// --- Desktop ---

/** Shows a failure on this PC. Waits while a routine runs, so it never covers the game. */
export function notifyFailure(title: string, body: string): void {
    try {
        showNotification({ title, body });
    } catch (err) {
        logger.warn(`Could not show the notification: ${(err as Error).message}`);
    }
}

// --- The card of a snipe ---

// Play opens the card and the routine goes on with it
let current: { snipeId: number; card: LiveCard<Message>; } | null = null;
let played: { snipeId: number; line: string; } | null = null;

/** The card of this snipe, a new one when it has none. */
export function liveCard(snipeId: number): LiveCard<Message> {
    if (current?.snipeId === snipeId) return current.card;
    const url = automationWebhookUrl();
    const card = createLiveCard<Message>({
        post: m => deliver(m, url, PRIORITY.event),
        edit: async (id, m) => { await deliver(m, url, PRIORITY.edit, id); },
        onError: warn,
    });
    current = { snipeId, card };
    return card;
}

/** How Play went for this snipe, as a line for the card. */
export const playLineOf = (snipeId: number) => played?.snipeId === snipeId ? played.line : undefined;

// --- Play ---

export function reportPlayed(snipe: Snipe, count: number, tookMs: number, jpg?: string): void {
    played = { snipeId: snipe.id, line: count ? `In the game after ${took(tookMs)}, ${clicks(count)}` : "In the game" };
    if (eventEnabled("playWorked")) liveCard(snipe.id).update({ card: playCard({ trigger: snipe.trigger.name, count, tookMs }), jpg });
}

/** Blind clicks that nothing confirmed, so this says they were sent and no more. */
export function reportBlindPlay(snipe: Snipe, count: number): void {
    played = { snipeId: snipe.id, line: `Clicked Play, ${clicks(count)}` };
    if (eventEnabled("playWorked")) liveCard(snipe.id).update({ card: blindCard({ trigger: snipe.trigger.name, count }) });
}

export interface PlayFailure {
    snipe: Snipe;
    /** The routine that now does not start, if one was going to. */
    routine?: string;
    why: string;
    clicks: number;
    /** Where Play is clicked, in percent. */
    at?: { x: number; y: number; };
    saw?: string;
    want?: string;
    fix?: string;
    pid?: number;
    /** The width of the frame that was read last, when one was. */
    frameWidth?: number;
}

export async function reportPlayFailed(f: PlayFailure): Promise<void> {
    // Asked for before anything else runs, because the frame it shows is the last one taken
    const shot = !f.pid || !wantsPicture("playFailed") ? {} : await (f.frameWidth ? frameShot(f.pid, f.frameWidth) : lookShot(f.pid));
    const jpg = await marked(shot, f.at);
    post("playFailed", { jpg, card: playFailCard({ ...f, trigger: f.snipe.trigger.name, marked: Boolean(jpg && f.at && !shot.wholeScreen), noPicture: noPictureNote(shot) }) });
    notifyFailure("Could not click Play", f.routine ? `${f.why} ${f.routine} did not start.` : f.why);
}

/** A routine that was refused before it could run. */
export function reportNotStarted(snipe: Snipe, routine: string, reason: string): void {
    const title = `${routine} did not start`;
    const why = sentence(reason);
    post("checkFailed", { card: failCard({ trigger: snipe.trigger.name, routine, title, why }) });
    notifyFailure(title, why);
}

/** A reason from the log as a sentence. */
export function sentence(reason: string): string {
    const s = reason.trim();
    return s ? `${s[0].toUpperCase()}${s.slice(1)}${/[.!?]$/.test(s) ? "" : "."}` : "";
}

