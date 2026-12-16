/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// No Vencord imports here, so the node tests can load this file
import { COMPONENTS_V2_FLAG, container, escapeMd, mediaGallery, separator, text } from "../cardParts";
import { isDetailEvent, type RunOutcome } from "./history";

export const PICTURE_NAME = "game.jpg";

const RED = 0xED4245, GREEN = 0x57F287, YELLOW = 0xFEE75C, BLUE = 0x5865F2, GREY = 0x4F545C;

/** What a message says. `parts` are split by lines, and the picture goes where `pictureAt` points, or last. */
export interface Card {
    color: number;
    title: string;
    sub?: string;
    parts: string[];
    /** Small text at the end, next to the time. */
    foot?: string;
    /** Seconds since the epoch. Fixed when the card is made, so the same card always reads the same. */
    at: number;
}

export interface RunInfo {
    trigger?: string;
    routine: string;
    /** "In the game after 14 s, 1 click" */
    play?: string;
    items: { name: string; used: number; total: number | null; }[];
    /** Names of the items that ran out. */
    out: string[];
}

const seconds = () => Math.floor(Date.now() / 1000);
const code = (s: string) => `\`${s.replace(/`/g, "'").slice(0, 200) || " "}\``;
const join = (...s: (string | undefined)[]) => s.filter(Boolean).join(" · ");
export const clicks = (n: number) => `${n} click${n === 1 ? "" : "s"}`;

export function took(ms: number): string {
    const s = Math.round(ms / 1000);
    return s < 60 ? `${s} s` : `${Math.floor(s / 60)}m ${s % 60}s`;
}

/** The JSON body of a card. The attachment list also takes away the picture of the state before. */
export function cardBody(card: Card, picture: boolean) {
    const blocks: object[] = [text([`### ${escapeMd(card.title)}`, card.sub && `-# ${escapeMd(card.sub)}`].filter(Boolean).join("\n"))];
    for (const part of card.parts.filter(Boolean)) blocks.push(separator(), text(part));
    if (picture) blocks.push(separator(), mediaGallery(`attachment://${PICTURE_NAME}`));
    blocks.push(text(`-# ${join(card.foot, `<t:${card.at}:R>`)}`));
    return {
        flags: COMPONENTS_V2_FLAG,
        allowed_mentions: { parse: [] as string[] },
        attachments: picture ? [{ id: 0, filename: PICTURE_NAME }] : [],
        components: [container(blocks, card.color)],
    };
}

// --- The card of a run ---

const playLine = (r: RunInfo) => r.play ? `✅ ${escapeMd(r.play)}` : "";
const itemLines = (r: RunInfo) => r.items.map(i =>
    `- ${escapeMd(i.name)} **${i.used}${i.total === null ? "" : `/${i.total}`}**${r.out.includes(i.name) ? ", ran out" : ""}`).join("\n");

/** The run step as a short line. The small actions of the click path all read as using the item. */
export function nowText(step: string): string {
    if (isDetailEvent({ at: 0, level: "info", text: step })) {
        const item = step.slice(0, step.lastIndexOf(": "));
        return item === "Setup" ? "opening the inventory" : `using ${item}`;
    }
    return step.replace(/^Step \d+: /, "").replace(/^(Waiting|Checking|Starting)/, w => w.toLowerCase());
}

export function runningCard(r: RunInfo & { now: string; at?: number; }): Card {
    return { color: BLUE, title: `▶️ ${r.routine} is running`, sub: r.trigger, parts: [playLine(r), itemLines(r)], foot: `Now: ${escapeMd(r.now)} · started`, at: r.at ?? seconds() };
}

/** How a run ended. A failure has its own message, so here it only points to it when there is one. */
export function doneCard(r: RunInfo & { reason: string; outcome: RunOutcome; tookMs: number; told?: boolean; }): Card {
    const base = { sub: r.trigger, parts: [playLine(r), itemLines(r)], foot: `Took ${took(r.tookMs)}`, at: seconds() };
    if (r.outcome === "finished") {
        return r.out.length
            ? { ...base, color: YELLOW, title: `⚠️ ${r.routine} finished, an item ran out` }
            : { ...base, color: GREEN, title: `✅ ${r.routine} finished` };
    }
    if (r.outcome === "cameBack") return { ...base, color: GREY, title: `⏹️ ${r.routine} stopped, you came back` };
    if (r.told) return { ...base, color: GREY, title: `⏹️ ${r.routine} stopped`, foot: `See the message below · took ${took(r.tookMs)}` };
    return { ...base, color: r.outcome === "stopped" ? GREY : RED, title: `${r.outcome === "stopped" ? "⏹️" : "❌"} ${r.routine} stopped`, parts: [...base.parts, `**Why:** ${escapeMd(r.reason)}`] };
}

// --- Play ---

export function playCard({ trigger, count, tookMs }: { trigger: string; count: number; tookMs: number; }): Card {
    return { color: GREEN, title: "✅ In the game", sub: trigger, parts: [count ? `Clicked Play ${count} time${count === 1 ? "" : "s"}, took ${took(tookMs)}.` : "The game was already open."], at: seconds() };
}

/** Blind clicks after which the Roll button was never read. The read can miss it, so this is not a failure. */
export function blindCard({ trigger, count }: { trigger: string; count: number; }): Card {
    return { color: GREY, title: "▶️ Clicked Play", sub: trigger, parts: [`Sent ${clicks(count)}. Could not confirm that the game opened.`, "**Fix:** run the guided setup"], at: seconds() };
}

export function playFailCard(f: { trigger: string; routine?: string; why: string; clicks: number; saw?: string; want?: string; fix?: string; marked?: boolean; noPicture?: string; }): Card {
    const facts = [
        f.marked && `**${f.clicks ? "Clicked" : "Play expected"} at** the red mark`,
        f.saw && f.want && `**Color there** ${code(f.saw)}, expected ${code(f.want)}`,
        f.routine && "**Routine** did not start",
    ].filter(Boolean).join("\n");
    return { color: RED, title: "❌ Could not click Play", sub: join(f.trigger, f.routine), parts: [escapeMd(f.why), facts, f.fix ? `**Fix:** ${f.fix}` : ""], foot: f.noPicture, at: seconds() };
}

// --- A run that failed ---

export function failCard(f: { trigger?: string; routine: string; title: string; why: string; want?: string; got?: string; fix?: string; soft?: boolean; noPicture?: string; }): Card {
    const reads = [f.want !== undefined && `**Expected** ${code(f.want)}`, f.got !== undefined && `**Read** ${f.got.trim() ? code(f.got) : "nothing"}`].filter(Boolean).join("\n");
    return { color: f.soft ? YELLOW : RED, title: `${f.soft ? "⚠️" : "❌"} ${f.title}`, sub: join(f.trigger, f.routine), parts: [escapeMd(f.why), reads, f.fix ? `**Fix:** ${f.fix}` : ""], foot: f.noPicture, at: seconds() };
}

export function purchaseCard({ sub, noPicture }: { sub?: string; noPicture?: string; }): Card {
    return { color: RED, title: "🛑 A Roblox purchase window is open", sub, parts: ["**Close it yourself.** Nothing was clicked, and everything is stopped."], foot: noPicture, at: seconds() };
}

export function screenshotCard({ trigger, routine, note }: { trigger?: string; routine: string; note: string; }): Card {
    return { color: GREY, title: `📷 ${note || "Screenshot"}`, sub: join(trigger, routine), parts: [], at: seconds() };
}
