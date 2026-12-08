/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// No Vencord imports here, so the node tests can load this file

/** Why input automation stopped when the helper saw a Roblox purchase window. */
export const PURCHASE_OPEN = "a Roblox purchase window is open, so nothing was clicked";

/** What the history and the webhook call that stop. */
export const PURCHASE_TITLE = "Stopped: a purchase window opened";

export type RunOutcome = "finished" | "cameBack" | "outOfItem" | "failed" | "stopped" | "purchase";

export interface RunEvent {
    /** Epoch ms. */
    at: number;
    level: "info" | "warn";
    text: string;
    /** Id of a picture kept for this run. */
    shot?: string;
}

export interface RunRecord {
    id: string;
    startedAt: number;
    endedAt: number | null;
    test: boolean;
    routineName: string;
    /** The routine that ran. Missing on runs saved before it was kept. */
    planId?: string;
    /** The snipe that started it. Missing on tests and on older runs. */
    snipeId?: number;
    triggerName: string | null;
    biome: string | null;
    totals: Record<string, number>;
    used: Record<string, number>;
    endedBecause: string | null;
    outcome: RunOutcome | null;
    events: RunEvent[];
}

export const KEEP_RUNS = 20;

export const OUTCOME_LABEL: Record<RunOutcome, string> = {
    finished: "Finished",
    cameBack: "You came back",
    outOfItem: "Out of item",
    failed: "Failed",
    stopped: "Stopped",
    purchase: PURCHASE_TITLE,
};

const OUT_OF_ITEM = /^out of the item/i;
const FINISHED = /^(test round done|every item was used|every step is done)/i;

/** How a run ended, from the reason the runner gave and whether it logged it as a warning. */
export function outcomeOf(reason: string, warn: boolean): RunOutcome {
    if (reason === "you came back") return "cameBack";
    if (reason === PURCHASE_OPEN) return "purchase";
    if (OUT_OF_ITEM.test(reason)) return "outOfItem";
    if (warn) return "failed";
    return FINISHED.test(reason) ? "finished" : "stopped";
}

// The kinds of click path steps. The runner logs each as "<item>: <kind>".
const ACTION_KINDS = new Set(["click", "clickIfSeen", "type", "key", "wait", "waitText", "checkText", "checkColor", "waitImage", "waitChange", "findSlot"]);

/** True for an event that is one small action of the click path, or its step times. The run detail folds these away. */
export function isDetailEvent(e: RunEvent): boolean {
    if (e.level !== "info" || e.shot) return false;
    if (e.text.startsWith("Step times: ")) return true;
    const kind = /^(.+): (\w+)$/.exec(e.text);
    return !!kind && !/^Step \d+$/.test(kind[1]) && ACTION_KINDS.has(kind[2]);
}

/** Keeps the newest `keep` runs. `runs` is in start order, oldest first. */
export function pruneRuns(runs: RunRecord[], keep = KEEP_RUNS): { kept: RunRecord[]; dropped: RunRecord[]; } {
    const ordered = [...runs].sort((a, b) => a.startedAt - b.startedAt);
    const cut = Math.max(0, ordered.length - keep);
    return { kept: ordered.slice(cut), dropped: ordered.slice(0, cut) };
}

/** "m:ss" for a length of time in ms. */
export function clock(ms: number): string {
    const total = Math.max(0, Math.floor(ms / 1000));
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

/** "Lucky Potion 2/2, Speed Potion 1/3" */
export function usedSummary(used: Record<string, number>, totals: Record<string, number>): string {
    // An item with no limit has no total but still shows what was used
    const names = [...new Set([...Object.keys(totals), ...Object.keys(used)])];
    return names.map(n => `${n} ${used[n] ?? 0}${totals[n] ? `/${totals[n]}` : ""}`).join(", ");
}
