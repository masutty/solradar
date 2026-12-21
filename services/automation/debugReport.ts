/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { getRecentLogs } from "../../logger";
import { settings } from "../../settings";
import { type Area, AutomationStore, type LayoutKey } from "../../stores/AutomationStore";
import { RunHistoryStore } from "../../stores/RunHistoryStore";
import { SnipeStore } from "../../stores/SnipeStore";
import { Native, PLUGIN_VERSION } from "../../utils";
import { windowsAutoPlay } from "../WindowsAutoPlay";
import { readEnterGame, seesGame, seesPixels, seesRoll } from "./enterGame";
import { resolveEnterGame } from "./enterPixels";
import { watchGame } from "./gameWatch";
import { call, isStop } from "./helper";
import { LAYOUT_KEYS, LAYOUT_POINTS, presetFor, resolveLayout } from "./layout";
import { NAME_VARIANTS } from "./match";
import { describePlan } from "./plan";
import { isRobloxApp, windowDrift } from "./presetRegistry";
import { cleanLine } from "./reportText";
import { routineRun } from "./RoutineRunState";

// What a developer needs to find out why the automation misbehaves on someone else's PC

const RUNS = 3;
// Snipes that went wrong, kept apart so tests do not push them out
const FAILED_SNIPES = 3;
const LOG_LINES = 80;
// What the log of a snipe says about Play and the routine. The rest is about the message it came from.
const SNIPE_LINES = /auto play|\bPlay\b|Roblox|Routine|Maximize|In the game|Gave up|skipped a click/;
const LOG_SOURCES = /Routine|Guide|AutoPlay|Automation|Disengage|Report|Purchase|RunHistory/i;

const why = (err: unknown) => isStop(err) ? err.stop : (err as Error)?.message ?? String(err);

/** A part that fails says so, and the rest of the report still comes. */
async function part<T>(read: () => Promise<T>): Promise<T | { failed: string; }> {
    try {
        return await read();
    } catch (err) {
        return { failed: cleanLine(why(err)) };
    }
}

type Info = { found?: boolean; x: number; y: number; w: number; h: number; minimized?: boolean; maximized?: boolean; foreground?: boolean; };

// Only looks: it copies what shows where Roblox is, and never clicks, focuses or moves the mouse
async function readGame() {
    const found = await Native.findRobloxProcesses();
    if (!found.ok) return { failed: cleanLine(found.error) };
    const windows: { pid: number; info: Info; }[] = [];
    for (const { pid } of found.processes) {
        const info = await call<Info>({ op: "info", pid });
        if (info.found) windows.push({ pid, info });
    }
    if (!windows.length) return { processes: found.processes.length, window: null };

    const { pid, info } = windows[0];
    const monitor = await Native.monitorAt(info.x + 1, info.y + 1);
    const base = { processes: found.processes.length, windows: windows.length, window: { x: info.x, y: info.y, w: info.w, h: info.h, minimized: info.minimized, maximized: info.maximized, foreground: info.foreground }, monitor };
    if (info.minimized) return base;
    // Its pages can show friends and messages, and no preset is for them
    if (info.maximized && isRobloxApp(info.y, monitor.top)) return { ...base, screen: "not read, Roblox shows its app and not a game, or is in full screen" };

    const preset = presetFor(info);
    const { source, spots, missing } = resolveLayout(AutomationStore.layout(), info);
    const using = { preset: preset?.name ?? null, source, missing, madeOn: preset?.client, drift: preset && windowDrift(preset, info) ? "noticeable" : "none" };
    return { ...base, using, screen: await part(() => readScreen(pid, info, spots)) };
}

async function readScreen(pid: number, size: { w: number; h: number; }, spots: Partial<Record<LayoutKey, unknown>>) {
    // A routine reads the same helper frame, so its next check could judge this one
    if (routineRun.get().status === "running" || windowsAutoPlay.get().status !== "idle") return "not read, a routine or Play is running";
    const look = await call<{ visible?: boolean; coveredBy?: string | null; }>({ op: "snapshot", pid, look: true });
    // The text of another window must not end up in the report
    if (!look.visible) return `not read, ${look.coveredBy ?? "another window"} covers Roblox`;

    const enter = resolveEnterGame(AutomationStore.enterGame(), size);
    const reads = enter && await readEnterGame(call, enter);
    const keys = LAYOUT_KEYS.filter(k => LAYOUT_POINTS[k].kind === "area" && spots[k]);
    const { texts } = keys.length ? await call<{ texts: string[][]; }>({ op: "readText", areas: keys.map(k => spots[k] as Area), variants: NAME_VARIANTS }) : { texts: [] };
    return {
        rollRead: await seesRoll(call),
        log: await (await watchGame(pid)).read(),
        enterGame: enter && reads && {
            source: enter.source,
            seesGame: await seesGame(call, reads, enter),
            seesPlay: seesPixels(reads.play, enter.play),
            play: enter.play.map((p, i) => ({ at: p.at, wants: p.rgb, reads: reads.play[i] })),
            inGame: enter.inGame.map((p, i) => ({ at: p.at, wants: p.rgb, reads: reads.inGame[i] })),
        },
        texts: Object.fromEntries(keys.map((k, i) => [k, texts[i]])),
    };
}

// The newest runs, then the newest failed snipes that are not among them
function runsToTell() {
    const newest = [...RunHistoryStore.get()].sort((a, b) => b.startedAt - a.startedAt);
    const recent = newest.slice(0, RUNS);
    return [...recent, ...newest.filter(r => !r.test && r.outcome === "failed" && !recent.includes(r)).slice(0, FAILED_SNIPES)];
}

/** The report as text to paste in a chat. It holds no token, no webhook, no link and no user folder. */
export async function buildAutomationReport(): Promise<string> {
    const { plans, customPresets, lastSize } = AutomationStore.get();
    const s = settings.store;
    const nameOf = (id: string) => AutomationStore.item(id)?.name ?? "deleted item";
    const at = (ms: number) => new Date(ms).toISOString();

    return JSON.stringify({
        report: "Automation debug info",
        generatedAt: at(Date.now()),
        version: PLUGIN_VERSION,
        build: await part(async () => {
            const git = await Native.getGitInfo(1);
            return git.ok ? { branch: git.branch, commit: git.commits[0]?.hash } : { failed: cleanLine(git.error) };
        }),
        system: navigator.userAgent,
        ocr: await part(() => call({ op: "ocrStatus" })),
        game: await part(readGame),
        lastWindowSize: lastSize,
        settings: {
            inputAutomationEnabled: s.inputAutomationEnabled, winMaximize: s.winMaximize,
            winPlayX: s.winPlayX, winPlayY: s.winPlayY, winPlayDelayMs: s.winPlayDelayMs, winPlayIntervalMs: s.winPlayIntervalMs, winPlayDurationMs: s.winPlayDurationMs,
            webhookEvents: s.automationWebhookEnabled, webhookPictures: s.automationWebhookScreenshot, webhookWholeScreen: s.automationWebhookWholeScreen,
            webhookSet: Boolean(s.automationWebhookUrl.trim() || s.globalWebhookUrl.trim()),
        },
        presets: customPresets.map(p => ({ name: p.name, inUse: p.inUse, setUp: p.setUp, client: p.client, monitor: p.monitor, scale: p.scale, spots: p.spots, enterGame: p.enterGame })),
        routines: plans.map(p => ({ name: p.name, triggers: p.triggerIds.length, does: describePlan(p, nameOf) })),
        lastPlay: { ...windowsAutoPlay.get(), endedBecause: cleanLine(windowsAutoPlay.get().endedBecause ?? "") || null },
        lastRuns: runsToTell().map(r => ({
            routine: r.routineName, test: r.test, biome: r.biome, startedAt: at(r.startedAt), endedAt: r.endedAt && at(r.endedAt),
            outcome: r.outcome, endedBecause: r.endedBecause && cleanLine(r.endedBecause), used: r.used, totals: r.totals,
            snipeLog: (r.snipeId === undefined ? undefined : SnipeStore.getById(r.snipeId))?.log.filter(l => SNIPE_LINES.test(l.message)).slice(0, 40).map(l => `${((l.timestamp - r.startedAt) / 1000).toFixed(1)}s ${l.level === "info" ? "" : `${l.level.toUpperCase()} `}${cleanLine(l.message)}`),
            events: r.events.map(e => `+${((e.at - r.startedAt) / 1000).toFixed(1)}s ${e.level === "warn" ? "WARN " : ""}${cleanLine(e.text)}`),
        })),
        logs: getRecentLogs(Infinity).filter(l => LOG_SOURCES.test(l.source)).slice(-LOG_LINES).map(l => `${at(l.time)} [${l.level}] ${l.source}: ${cleanLine(l.message)}`),
    }, null, 1);
}
