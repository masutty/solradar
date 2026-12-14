/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Logger } from "../../../logger";
import { settings } from "../../../settings";
import { type Area, AutomationStore, type LayoutKey, type PixelCheck, type Spot } from "../../../stores/AutomationStore";
import { isDeveloper, Native } from "../../../utils";
import { closeGame, joinLink, joinSolsPublicServer } from "../../RobloxService";
import type { CustomPreset } from "../customPresets";
import { call, isStop } from "../helper";
import { POINT_INFO, presetFor } from "../layout";
import { NAME_VARIANTS, sizeMismatch } from "../match";
import { routineRun } from "../RoutineRunState";
import { colorSeeds, finalPoints, PART_POINTS, partPreview,type Parts } from "./derive";
import { estimatePart, type PartKey, REF_PARTS, type Size } from "./estimate";
import { BLACK, falseMatches, findSteadyPixel, type Frame, PLAY_TEXT, type State, WHITE } from "./pixels";
import { COLOR_REFS, PART_REFS, POINT_REFS } from "./refs";
import type { TourAction, TourPoint, TourStep } from "./tourPage";
import { BAR_NOTE, KEEP_MAXIMIZED, PART_TEXT, POINT_LABELS, SCREENS, type TourScreen } from "./tourSteps";

const logger = new Logger("SolRadar:Guide");

const POLL_MS = 700;
const SETTLE_MS = 1200;
// The two marks of each color check, in the order the colors are saved
const COLOR_LABELS = { inGame: ["Inventory potion", "First l of Roll"], play: ["P of Play", "Black inside Play"] };
const COLOR_KEYS = ["first", "second"];
const STEADY = "Each mark goes on the middle of a thick stroke, where the color does not change.";

type Rect = { x: number; y: number; w: number; h: number; };
type Shot = { png: string; frame: Frame; };
type Step =
    | { t: "wait"; s: TourScreen; }
    | { t: "part"; s: TourScreen; part: PartKey; }
    | { t: "check"; s: TourScreen; keys: LayoutKey[]; }
    | { t: "colors"; s: TourScreen; set: "inGame" | "play"; }
    | { t: "end"; }
    | { t: "saveColors"; set: "inGame" | "play"; };

/** What the guided setup saved. */
export interface TourResult { message: string; preset: CustomPreset | null; size: Size | null; }

let running = false;

class TourStop { constructor(readonly reason: string) { } }

const fold = (t: string) => t.toLowerCase().replace(/[1|!]/g, "l").replace(/0/g, "o").replace(/\s+/g, "");

async function decode(png: string): Promise<Frame> {
    const bytes = Uint8Array.from(atob(png), c => c.charCodeAt(0));
    const bmp = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
    const canvas = new OffscreenCanvas(bmp.width, bmp.height);
    const g = canvas.getContext("2d")!;
    g.drawImage(bmp, 0, 0);
    bmp.close();
    return { w: canvas.width, h: canvas.height, rgba: g.getImageData(0, 0, canvas.width, canvas.height).data };
}

// One color set only: its screen, the colors, and a save that keeps every point
function colorSteps(set: "inGame" | "play"): Step[] {
    const s = SCREENS.find(x => x.state === (set === "play" ? "menu" : "inGame"))!;
    return [{ t: "wait", s }, { t: "colors", s, set }, { t: "saveColors", set }];
}

function buildSteps(): Step[] {
    const steps: Step[] = [];
    for (const s of SCREENS) {
        steps.push({ t: "wait", s });
        for (const part of s.parts) steps.push({ t: "part", s, part });
        // One point at a time, so close points do not crowd each other. The open bar is one box and stays alone.
        if (s.checks.includes("BUFF_BAR")) steps.push({ t: "check", s, keys: s.checks });
        else for (const k of s.checks) steps.push({ t: "check", s, keys: [k] });
        if (s.state === "inGame") steps.push({ t: "colors", s, set: "inGame" });
        if (s.state === "menu") steps.push({ t: "colors", s, set: "play" });
    }
    steps.push({ t: "end" });
    return steps;
}

/** Why the guided setup cannot start, or the window to run it on. Only looks. */
async function startChecks(): Promise<{ pid: number; rect: Rect; monitor: Size; } | string> {
    if (routineRun.get().status === "running") return "A routine is running. Start the setup when it is done.";
    const found = await Native.findRobloxProcesses();
    if (!found.ok) return `Could not list Roblox windows: ${found.error}`;
    if (!found.processes.length) return "Roblox is not running. Open it and join the game first.";
    if (found.processes.length > 1) return "More than one Roblox is open. Close the others first.";
    const { pid } = found.processes[0];
    const info = await Native.winInput({ op: "info", pid });
    if (!info.ok || !info.found) return "Could not find the Roblox window.";
    if (info.minimized) return "Roblox is minimized. Restore it and maximize it first.";
    const monitor = await Native.monitorAt(info.x + 1, info.y + 1);
    if (info.w >= monitor.w && info.h >= monitor.h) return "Roblox is in full screen. Press F11 to leave it, then maximize the window.";
    if (!info.maximized) return "Maximize Roblox first (not full screen). The setup reads the size of the maximized window.";
    return { pid, rect: { x: info.x, y: info.y, w: info.w, h: info.h }, monitor };
}

/** The game the guided setup opens: the private server when its link is set, else a public server. */
export const setupServer = () => settings.store.privateServerLink?.trim() ? "your private server" : "a public server";

const OPEN_WAIT_MS = 180_000;

// Closes Roblox, opens the game and waits for its window, then maximizes it. Returns why it failed, or null.
async function openGame(say: (text: string) => void): Promise<string | null> {
    const before = await Native.findRobloxProcesses().catch(() => null);
    const old = new Set(before?.ok ? before.processes.map(p => p.pid) : []);
    if (old.size) {
        say("Closing your game...");
        await closeGame({ graceful: true });
        // A second Roblox next to the old one fails the start checks, so the old one must be gone first
        if (!await gone(old, 10_000)) {
            await closeGame();
            if (!await gone(old, 5000)) return "Could not close Roblox. Close it, then start the setup again.";
        }
    }
    say(`Opening the game in ${setupServer()}...`);
    const link = settings.store.privateServerLink?.trim();
    if (link) await joinLink(link);
    else await joinSolsPublicServer();
    const until = Date.now() + OPEN_WAIT_MS;
    while (Date.now() < until) {
        await new Promise(r => setTimeout(r, 2000));
        const found = await Native.findRobloxProcesses().catch(() => null);
        const fresh = found?.ok ? found.processes.filter(p => !old.has(p.pid)) : [];
        if (fresh.length !== 1) continue;
        const { pid } = fresh[0];
        const info = await Native.winInput({ op: "info", pid });
        if (!info.ok || !info.found || info.minimized) continue;
        const monitor = await Native.monitorAt(info.x + 1, info.y + 1);
        if (!info.maximized && info.w >= monitor.w && info.h >= monitor.h) return "Roblox opened in full screen. Press F11 in Roblox to leave it, then start the setup again.";
        if (!info.maximized) {
            say("Maximizing Roblox...");
            await Native.winInput({ op: "maximize", pid, byUser: true });
        }
        // Roblox resizes its window while it loads, so wait for the same maximized window three reads in a row
        if (!await steadyMaximized(pid)) continue;
        return null;
    }
    return "Roblox did not open in 3 minutes. Open the game, maximize it, then start the setup again.";
}

async function gone(pids: Set<number>, ms: number): Promise<boolean> {
    for (const until = Date.now() + ms; Date.now() < until;) {
        const found = await Native.findRobloxProcesses().catch(() => null);
        if (found?.ok && !found.processes.some(p => pids.has(p.pid))) return true;
        await new Promise(r => setTimeout(r, 1000));
    }
    return false;
}

async function steadyMaximized(pid: number): Promise<boolean> {
    let last = "";
    for (let same = 0, tries = 0; tries < 20; tries++) {
        const info = await Native.winInput({ op: "info", pid });
        if (!info.ok || !info.found || info.minimized) return false;
        if (!info.maximized) await Native.winInput({ op: "maximize", pid, byUser: true });
        const now = info.maximized ? `${info.x},${info.y},${info.w},${info.h}` : "";
        same = now && now === last ? same + 1 : 0;
        last = now;
        if (same >= 2) return true;
        await new Promise(r => setTimeout(r, 500));
    }
    return false;
}

/**
 * Runs the guided setup on preset `target`. The game is opened (again, when it is open) and maximized first, so it starts on
 * the Play menu and the player never has to race to it. With `only`, just that color set is read again on the open game.
 */
export async function runGuidedSetup(target: { id: string; name: string; }, { say = () => { }, only }: { say?: (text: string) => void; only?: "inGame" | "play"; } = {}): Promise<TourResult> {
    if (running) return { message: "The guided setup is already open.", preset: null, size: null };
    running = true;
    try {
        return await prepareAndRun(target, say, only);
    } finally {
        running = false;
        // Roblox was in front for the whole setup, so on one monitor the page with the result is behind it
        await Native.focusDiscord().catch(() => { });
    }
}

async function prepareAndRun(target: { id: string; name: string; }, say: (text: string) => void, only: "inGame" | "play" | undefined): Promise<TourResult> {
    const fail = (message: string): TourResult => ({ message, preset: null, size: null });
    if (routineRun.get().status === "running") return fail("A routine is running. Start the setup when it is done.");
    const found = await Native.findRobloxProcesses();
    if (!found.ok) return fail(`Could not list Roblox windows: ${found.error}`);
    if (found.processes.length > 1) return fail("More than one Roblox is open. Close the others first.");
    const pid = found.processes[0]?.pid;
    if (pid !== undefined) {
        // Roblox keeps full screen when it opens again, so refuse before closing anything
        const info = await Native.winInput({ op: "info", pid });
        if (info.ok && info.found && !info.minimized && !info.maximized) {
            const monitor = await Native.monitorAt(info.x + 1, info.y + 1);
            if (info.w >= monitor.w && info.h >= monitor.h) return fail("Roblox is in full screen. Press F11 in Roblox to leave it, then start the setup again.");
        }
    }
    let prep: string[];
    if (!only) {
        // The setup starts on the Play menu, and a game that is open may be past it, so it always opens the game again
        const failed = await openGame(say);
        if (failed) return fail(failed);
        prep = [pid !== undefined ? "Game opened again" : "Game opened", "Window maximized"];
    } else {
        if (pid === undefined) return fail("Roblox is not running. Open the game first.");
        // Before the overlay opens: these move the window, which the overlay must not be over
        say("Bringing Roblox to the front...");
        await Native.winInput({ op: "focus", pid, byUser: true });
        if (!await steadyMaximized(pid)) return fail("Could not maximize Roblox. Maximize it (not full screen), then start again.");
        prep = ["Roblox in front", "Window maximized"];
    }
    say("The guided setup is open over Roblox.");
    return await runTour(target, only, prep);
}

async function runTour(target: { id: string; name: string; }, only: "inGame" | "play" | undefined, prep: string[]): Promise<TourResult> {
    const start = await startChecks();
    if (typeof start === "string") return { message: start, preset: null, size: null };
    const { rect, monitor } = start;
    let { pid } = start;
    AutomationStore.fitBlank(target.id, rect, monitor);
    const chosen = AutomationStore.get().customPresets.find(p => p.id === target.id);
    if (only && !chosen?.setUp) return { message: "Set the preset up first with the guided setup.", preset: null, size: null };
    await Native.overlayTourStart();
    const size: Size = { w: rect.w, h: rect.h };
    AutomationStore.noteSize(size);

    const parts = Object.fromEntries((Object.keys(REF_PARTS) as PartKey[]).map(k => [k, estimatePart(k, size)])) as Parts;
    const moved: Partial<Record<LayoutKey, Spot | Area>> = {};
    const shots: Partial<Record<State, Shot>> = {};
    const colors: { inGame: (PixelCheck | null)[]; play: (PixelCheck | null)[]; } = { inGame: [], play: [] };
    const truth = isDeveloper() ? presetFor(size)?.spots ?? null : null;
    const steps = only ? colorSteps(only) : buildSteps();
    const screens = SCREENS.length;
    const progressOf = (s: TourScreen) => only ? "1 of 1" : `${SCREENS.indexOf(s) + 1} of ${screens}`;
    // Colors read again start from where the preset has them
    const saved = only ? chosen?.enterGame ?? presetFor(rect)?.enterGame : undefined;

    // While waiting for the main menu the player leaves the game and joins again, so Roblox may go away for a while
    let away = false;
    type Info = { found?: boolean; w: number; h: number; x: number; y: number; minimized?: boolean; maximized?: boolean; };
    // The window must keep the size it started with: every point is in percent of it.
    // Returns false while Roblox is away, only when `away` allows it.
    const guard = async (): Promise<boolean> => {
        if (stopped) throw new TourStop("Stopped. Nothing was saved.");
        if (routineRun.get().status === "running") throw new TourStop("A routine started, so the setup stopped. Nothing was saved.");
        let info = await call<Info>({ op: "info", pid }).catch(() => null);
        if (!info?.found && away) {
            const found = await Native.findRobloxProcesses().catch(() => null);
            if (!found?.ok || found.processes.length !== 1) return false;
            pid = found.processes[0].pid;
            info = await call<Info>({ op: "info", pid }).catch(() => null);
        }
        const fault = !info?.found ? "Roblox closed, so the setup stopped. Nothing was saved."
            : info.minimized ? "Roblox was minimized, so the setup stopped. Nothing was saved."
                : !info.maximized ? `Roblox is no longer maximized, so the setup stopped. Nothing was saved. ${KEEP_MAXIMIZED}`
                    : sizeMismatch(info, size, 0) || info.x !== rect.x || info.y !== rect.y ? `The Roblox window changed size, so the setup stopped. Nothing was saved. ${KEEP_MAXIMIZED}`
                        : null;
        if (fault && away) return false;
        if (fault) throw new TourStop(fault);
        return true;
    };

    // While a step is open, the window is still checked, so a closed or resized Roblox ends the setup without a button press
    const show = async (step: TourStep): Promise<TourAction> => {
        let timer: ReturnType<typeof setInterval> | undefined;
        const watch = new Promise<never>((_, reject) => { timer = setInterval(() => guard().catch(reject), 1000); });
        watch.catch(() => { });
        try {
            const res = await Promise.race([Native.overlayTour(rect, step), watch]);
            if (res.action === "blocked") throw new TourStop(res.reason);
            return res;
        } finally {
            clearInterval(timer);
        }
    };

    const capture = async (): Promise<Shot> => {
        const shot = await call<{ png?: string; }>({ op: "snapshot", pid, look: true, save: true });
        if (!shot.png) throw new TourStop("Could not take a picture of the game.");
        return { png: shot.png, frame: await decode(shot.png) };
    };

    // What the screen shows where it is read: the text with the word when one read has it, else the longest read. Null text when Roblox is covered.
    // Where the player moved the read box, by screen
    const readAt: Partial<Record<State, Area>> = {};
    const sees = async (s: TourScreen): Promise<{ area: Area; word: string; text: string | null; match: boolean; }> => {
        const found = s.detect(parts, finalPoints(parts, moved));
        const { word } = found, area = readAt[s.state] ?? found.area;
        const look = await call<{ visible?: boolean; }>({ op: "snapshot", pid, look: true });
        if (look.visible === false) return { area, word, text: null, match: false };
        const { texts } = await call<{ texts: string[][]; }>({ op: "readText", areas: [area], variants: NAME_VARIANTS });
        const reads = (texts[0] ?? []).map(t => t.trim()).filter(Boolean);
        const hit = reads.find(t => fold(t).includes(word));
        return { area, word, text: hit ?? reads.reduce((a, b) => b.length > a.length ? b : a, ""), match: !!hit };
    };

    // Waits for the screen. Two reads in a row, so a screen half drawn does not count.
    // The clicks of a "for me" button. Play is where its color was just found; the others are points of this preset.
    // The inventory one never clicks a slot: the Use button sits next to it and the points are still estimates.
    const clickFor = async (keys: ("PLAY" | LayoutKey)[]) => {
        const all = finalPoints(parts, moved);
        for (const key of keys) {
            await guard();
            const p: Spot | Area = key === "PLAY" ? colors.play[0]?.at ?? { x: 13.9, y: 92.4 } : all[key];
            const box = p as Area;
            const at = typeof box.w === "number" ? { x: box.x + box.w / 2, y: box.y + box.h / 2 } : { x: p.x, y: p.y };
            const res = await Native.winInput({ op: "click", pid, fx: at.x, fy: at.y, byUser: true });
            if (res.purchase) throw new TourStop("A purchase window is open in Roblox, so the setup stopped. Close it with its X. Nothing was saved.");
            if (!res.ok || res.userBack || res.userMoved) throw new TourStop(`Could not click in Roblox${res.error ? `: ${res.error}` : ""}. Nothing was saved.`);
            await new Promise(r => setTimeout(r, 900));
        }
    };

    // A progress card stays up while the setup works. Its Stop is seen by guard().
    let stopped = false;
    const progressCard = (s: TourScreen, jobs: { text: string; done: boolean; }[], waiting = false) => {
        void show({ kind: "wait", screen: s.name, progress: progressOf(s), canBack: false, title: s.progress.title, body: null, jobs, waitText: null, canSkip: waiting, warnings: [], alert: s.alert ?? null })
            .then(a => { if (a.action === "stop") stopped = true; }, () => { });
    };

    // Waits for the screen. Two reads in a row, so a screen half drawn does not count.
    // The screen the setup starts on waits in the progress card; every other one is the player's turn.
    const waitFor = async (s: TourScreen, canBack: boolean): Promise<"next" | "back"> => {
        const first = steps[0].t === "wait" && steps[0].s === s;
        const before = first ? prep.map(text => ({ text, done: true })) : [];
        let answer: TourAction | null = null;
        let failed: unknown = null;
        const card = first || !s.turn
            ? { kind: "wait" as const, screen: s.name, progress: progressOf(s), canBack, title: s.progress.title, body: only ? s.note ?? null : null, jobs: [...before, { text: s.progress.waiting, done: false }], waitText: null, canSkip: true, warnings: s.warnings, alert: s.alert ?? null }
            : { kind: "wait" as const, screen: s.name, progress: progressOf(s), canBack, title: s.turn.title, body: s.turn.body, jobs: null, waitText: s.turn.wait, canSkip: true, warnings: s.warnings, alert: null,
                // Only a player who turned on input automation wants the setup to click for them
                forMe: settings.store.inputAutomationEnabled ? s.turn.forMe?.label ?? null : null };
        const ask = () => {
            answer = null;
            void show(card).then(a => { answer = a; }, e => { failed = e ?? new TourStop("The waiting card failed."); });
        };
        ask();
        let hits = 0;
        away = s.state === "menu";
        for (; ;) {
            if (failed) throw failed;
            const a = answer as TourAction | null;
            if (a && a.action !== "superseded") {
                if (a.action === "stop") throw new TourStop("Stopped. Nothing was saved.");
                if (a.action === "back") return "back";
                if (a.action === "screen-right") break;
                if (a.action === "forMe" && s.turn?.forMe) {
                    await clickFor(s.turn.forMe.clicks);
                    // A click closes the setup to the game for safety, so open it again for the next card
                    await Native.overlayTourStart();
                    ask();
                    continue;
                }
            }
            const read = await guard() ? await sees(s) : null;
            hits = read?.match ? hits + 1 : 0;
            if (read) {
                const at = await Native.overlayTourRead({ area: read.area, word: read.word, text: read.text, hits, need: 2 }).catch(() => null);
                // A box moved by the player is read from the next round on, and the reads in a row start again
                if (at && (["x", "y", "w", "h"] as const).some(k => Math.abs(at[k] - read.area[k]) > 0.05)) { readAt[s.state] = at; hits = 0; }
            }
            if (hits >= 2) break;
            await new Promise(r => setTimeout(r, POLL_MS));
        }
        away = false;
        progressCard(s, [...before, { text: s.progress.seen, done: true }, { text: s.progress.reading, done: false }]);
        // The game fades its screens in, so a picture taken at once can hold grey where white comes
        await new Promise(r => setTimeout(r, SETTLE_MS));
        await guard();
        shots[s.state] = await capture();
        return "next";
    };

    const pointsOf = (keys: LayoutKey[]): TourPoint[] => {
        const all = finalPoints(parts, moved);
        return keys.map(key => ({ key, label: POINT_LABELS[key], ...all[key] }));
    };

    // The pixel set of a screen: found by itself near the estimate, else the player clicks the spot
    // A set that also matched another screen is picked by hand the next time
    const byHand = { inGame: false, play: false };
    const findColors = async (s: TourScreen, set: "inGame" | "play", canBack: boolean): Promise<"next" | "back"> => {
        let shot = shots[s.state]!;
        const seeds = saved?.[set].length === 2 ? saved[set].map(c => c.at) : colorSeeds(parts)[set];
        const near = (p: Spot, d: number): Area => ({ x: p.x - d, y: p.y - d, w: 2 * d, h: 2 * d });
        const within = set === "inGame" ? [parts.INV_BTN, parts.ROLL_BTN] : [near(seeds[0], 2), near(seeds[1], 2)];
        const wants = set === "inGame" ? [WHITE, WHITE] : [PLAY_TEXT, BLACK];
        const search = () => seeds.map((seed, i) => byHand[set] ? null : findSteadyPixel(shot.frame, seed, within[i], wants[i]));
        let found: (PixelCheck | null)[] = search();
        // Not found on the picture: the screen was maybe still fading in, so look at the game again once before asking
        if (!byHand[set] && found.some(f => !f)) {
            await guard();
            shot = shots[s.state] = await capture();
            found = search();
        }
        // The player sees where the colors are and moves a mark that is off, like every other point
        let at = found.map((f, i) => f?.at ?? seeds[i]);
        let hint = byHand[set] ? "These colors also show on another screen, so they cannot tell the screens apart. Move both marks."
            : found.every(Boolean) ? null : "The setup did not find them by itself. Move each mark onto its spot.";
        for (; ;) {
            const x0 = Math.min(...at.map(p => p.x)), y0 = Math.min(...at.map(p => p.y));
            const avoid = { x: x0 - 3, y: y0 - 3, w: Math.max(...at.map(p => p.x)) - x0 + 6, h: Math.max(...at.map(p => p.y)) - y0 + 6 };
            const a = await show({
                kind: "check", screen: s.name, progress: progressOf(s), canBack, frame: shot.png,
                question: set === "play" ? "Are both marks on the Play button?" : "Are both marks in place?",
                hint: hint ? `${hint} ${STEADY}` : STEADY, example: COLOR_REFS[set], truth: null, guide: null, avoid,
                points: at.map((p, i) => ({ key: COLOR_KEYS[i], label: COLOR_LABELS[set][i], x: p.x, y: p.y })),
            });
            if (a.action === "stop") throw new TourStop("Stopped. Nothing was saved.");
            if (a.action === "back") return "back";
            if (a.action !== "yes") continue;
            const moves = a.moved ?? {};
            at = at.map((p, i) => moves[COLOR_KEYS[i]] ?? p);
            // A mark left on a color found by itself keeps it. A moved one is read again where it is.
            found = at.map((p, i) => found[i] && !moves[COLOR_KEYS[i]] && !byHand[set] ? found[i] : findSteadyPixel(shot.frame, p, near(p, 0.8), wants[i]));
            if (found.every(Boolean)) break;
            hint = "A mark is not on the right color, or its color changes around it.";
        }
        colors[set] = found;
        return "next";
    };

    let i = 0;
    let message = "";
    let preset: CustomPreset | null = null;
    // Back goes to the last step that shows a picture of a screen already seen
    const backFrom = (from: number) => {
        for (let j = from - 1; j >= 0; j--) if (steps[j].t === "part" || steps[j].t === "check") return j;
        return from;
    };
    try {
        while (i < steps.length) {
            await guard();
            const step = steps[i];
            const canBack = backFrom(i) !== i;
            if (step.t === "wait") {
                i = await waitFor(step.s, canBack) === "back" ? backFrom(i) : i + 1;
            } else if (step.t === "part") {
                const t = PART_TEXT[step.part];
                const a = await show({ kind: "part", screen: step.s.name, progress: progressOf(step.s), canBack, frame: shots[step.s.state]!.png, title: t.title, hint: t.hint, example: PART_REFS[step.part], box: parts[step.part], preview: partPreview(step.part) });
                if (a.action === "stop") throw new TourStop("Stopped. Nothing was saved.");
                if (a.action === "back") { i = backFrom(i); continue; }
                if (a.action !== "yes") continue;
                if (a.box) {
                    parts[step.part] = a.box;
                    for (const k of PART_POINTS[step.part]) delete moved[k];
                }
                i++;
            } else if (step.t === "check") {
                const bar = step.keys.includes("BUFF_BAR");
                const all = finalPoints(parts, moved);
                const one = all[step.keys[0]] as Area | Spot;
                // The card keeps clear of the point and a little around it
                const avoid = bar ? all.BUFF_BAR as Area : "w" in one ? { x: one.x - 1, y: one.y - 1, w: one.w + 2, h: one.h + 2 } : { x: one.x - 3, y: one.y - 3, w: 6, h: 6 };
                const nth = step.s.checks.indexOf(step.keys[0]) + 1;
                const a = await show({
                    kind: "check", screen: step.s.name, progress: bar ? progressOf(step.s) : `${progressOf(step.s)} · point ${nth} of ${step.s.checks.length}`, canBack, frame: shots[step.s.state]!.png,
                    question: bar ? "Does the box cover the whole open bar, and much more to the left?" : `Is the ${POINT_LABELS[step.keys[0]]} in place?`,
                    hint: bar ? "Make the box much wider than the bar you see now, on purpose. The bar grows to the left as you stack more buffs, and only buffs inside the box are read." : POINT_INFO[step.keys[0]].use + ".",
                    example: POINT_REFS[step.keys[0]],
                    points: pointsOf(step.keys), truth: truth && Object.fromEntries(step.keys.map(k => [k, truth[k]])),
                    guide: bar ? { x: (all.AUTO_ROLL_AREA as Area).x, note: BAR_NOTE } : null, avoid,
                });
                if (a.action === "stop") throw new TourStop("Stopped. Nothing was saved.");
                if (a.action === "back") { i = backFrom(i); continue; }
                if (a.action !== "yes") continue;
                Object.assign(moved, a.moved ?? {});
                i++;
            } else if (step.t === "colors") {
                i = await findColors(step.s, step.set, true) === "back" ? backFrom(i) : i + 1;
            } else if (step.t === "saveColors") {
                await guard();
                const own = AutomationStore.get().customPresets.find(p => p.id === target.id);
                if (!own) throw new TourStop("That preset is gone. Nothing was saved.");
                const base = own.enterGame ?? saved ?? { play: [], inGame: [] };
                AutomationStore.savePresetPoints(own.id, own.spots, { ...base, [step.set]: colors[step.set] as PixelCheck[] });
                preset = AutomationStore.get().customPresets.find(p => p.id === own.id) ?? null;
                message = `Saved the ${step.set === "play" ? "Play" : "game"} colors in ${own.name}.`;
                i++;
            } else {
                const spots = finalPoints(parts, moved);
                const frames = Object.fromEntries(Object.entries(shots).map(([k, v]) => [k, v.frame])) as Partial<Record<State, Frame>>;
                const enterGame = { play: colors.play as PixelCheck[], inGame: colors.inGame as PixelCheck[] };
                const problems = falseMatches(enterGame, frames);
                // Send a set that matched another screen back to be picked by hand, once per set
                const bad = (["inGame", "play"] as const).find(set => !byHand[set] && falseMatches(set === "play" ? { play: enterGame.play, inGame: [] } : { play: [], inGame: enterGame.inGame }, frames).length);
                if (bad) {
                    byHand[bad] = true;
                    // Right here, on the picture already taken, so no screen has to be opened again
                    await findColors(SCREENS.find(x => x.state === (bad === "play" ? "menu" : "inGame"))!, bad, false);
                    continue;
                }
                const a = await show({ kind: "end", screen: "Done", progress: `${screens} of ${screens}`, canBack: true, title: "Save the preset", body: `Every point for your ${monitor.w}x${monitor.h} monitor is set. Save to keep them in this preset.`, name: target.name, warnings: saveWarnings(target.id), problems });
                if (a.action === "stop") throw new TourStop("Stopped. Nothing was saved.");
                if (a.action === "back") { i = backFrom(i); continue; }
                if (a.action !== "save") continue;
                await guard();
                const own = AutomationStore.get().customPresets.find(p => p.id === target.id);
                // The preset was deleted while the setup ran: keep the work as a new one
                const id = own ? target.id : AutomationStore.createBlankPreset(size, monitor);
                AutomationStore.savePresetPoints(id, spots, enterGame, { client: size, monitor });
                AutomationStore.renamePreset(id, a.name);
                preset = AutomationStore.get().customPresets.find(p => p.id === id) ?? null;
                message = `Saved ${preset?.name ?? target.name} for your ${monitor.w}x${monitor.h} monitor.${preset?.inUse ? "" : " Select it in the list to use it."}`;
                i++;
            }
        }
    } catch (err) {
        if (err instanceof TourStop) message = err.reason;
        else if (isStop(err)) message = `The setup stopped: ${err.stop}. Nothing was saved.`;
        else {
            logger.error("The guided setup failed", err);
            message = `The setup failed: ${String(err)}. Nothing was saved.`;
        }
    } finally {
        await Native.overlayTourEnd();
    }
    return { message, preset, size };
}

// What saving replaces, said before it happens
// Only what saving loses is a warning
function saveWarnings(targetId: string): string[] {
    const own = AutomationStore.get().customPresets.find(p => p.id === targetId);
    return own?.setUp ? [`Replaces every point saved in ${own.name}.`] : [];
}
