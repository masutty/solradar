/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import type { WinInputCommand } from "../../native";
import { settings } from "../../settings";
import { AutomationStore } from "../../stores/AutomationStore";
import { Logger } from "../../logger";
import { Native } from "../../utils";
import { resolveEnterGame } from "./enterPixels";
import { LAYOUT_POINTS, presetFor, resolveLayout } from "./layout";
import { sizeMismatch } from "./match";
import { buildScene, layoutFromEdit, SceneInput, seenOf } from "./overlayScene";
import { routineRun } from "./RoutineRunState";

const logger = new Logger("SolRadar:Overlay");

const TICK_MS = 400;
const CLICK_MS = 2500;
// A wait reads its place again and again, so its box stays while it waits and goes soon after
const TARGET_MS = 1500;
const FIND_PID_MS = 5000;

let timer: ReturnType<typeof setInterval> | null = null;
let busy = false;
let shown = false;
let lastDrawn = "";
let pid: number | null = null;
let lastFind = 0;
let target: (NonNullable<SceneInput["target"]> & { at: number; }) | null = null;
let click: (NonNullable<SceneInput["click"]> & { at: number; }) | null = null;
let lastProblem = "";
let editing = false;

// Each problem once, so a missing Discord restart or a refused window shows in the log without flooding it
function report(problem: string) {
    if (problem === lastProblem) return;
    lastProblem = problem;
    logger.warn(problem);
}

/** Notes a command the input helper ran, so the overlay can show what it looked at or clicked. */
export function overlayNote(cmd: WinInputCommand, res: any): void {
    if ("pid" in cmd) pid = cmd.pid;
    if (!settings.store.winOverlay) return;
    const seen = seenOf(cmd, res, routineRun.get().step);
    if (!seen) return;
    if ("target" in seen) target = { ...seen.target, at: Date.now() };
    else click = { ...seen.click, at: Date.now() };
}

async function hide() {
    lastDrawn = "";
    if (!shown) return;
    shown = false;
    await Native.overlayHide();
}

async function robloxPid(): Promise<number | null> {
    if (pid !== null || Date.now() - lastFind < FIND_PID_MS) return pid;
    lastFind = Date.now();
    const found = await Native.findRobloxProcesses();
    pid = found.ok && found.processes.length ? found.processes[0].pid : null;
    return pid;
}

const clock = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}`;

async function tick() {
    if (editing) return;
    const s = settings.store;
    const run = routineRun.get();
    const running = run.status === "running";
    if (!running) target = null;
    // Asking must never start the helper: a helper that starts while a run begins would drop that run's commands
    if (!s.winOverlay || (!running && !s.winOverlayAlways) || !await Native.inputHelperRunning()) return hide();

    const id = await robloxPid();
    if (id === null) return hide();
    const info = await Native.overlayInfo(id);
    if (info.noHelper) return hide();
    if (!info.ok || !info.found) {
        pid = null;
        return hide();
    }
    // Only over the game itself, so it never floats over another app
    if (info.minimized || !info.foreground || info.w <= 0 || info.h <= 0) return hide();

    const size = { w: info.w, h: info.h };
    const layout = resolveLayout(AutomationStore.layout(), size);
    if (click && Date.now() - click.at > CLICK_MS) click = null;
    if (target && Date.now() - target.at > TARGET_MS) target = null;
    const status = running
        ? { state: "running" as const, title: `${run.routineName}${run.round ? ` · round ${run.round}` : ""}`, step: run.step, meta: run.startedAt ? clock(Date.now() - run.startedAt) : "" }
        : {
            state: "idle" as const, title: "No run", step: `Roblox ${size.w}x${size.h}`,
            meta: layout.source === "preset" ? `Points from preset ${layout.preset}` : layout.source === "user" ? "Your points" : "No points for this size",
        };
    const scene = buildScene({
        layers: { points: s.winOverlayPoints, target: s.winOverlayTarget, clicks: s.winOverlayClicks, enter: s.winOverlayEnter, status: s.winOverlayStatus },
        running,
        layout: layout.source === "none" ? null : layout,
        enter: resolveEnterGame(AutomationStore.enterGame(), size),
        target: target && { x: target.x, y: target.y, w: target.w, h: target.h, title: target.title, read: target.read },
        click: click && { x: click.x, y: click.y, label: click.label },
        status,
    });

    const key = JSON.stringify([info.x, info.y, info.w, info.h, scene]);
    if (key === lastDrawn && shown) return;
    lastDrawn = key;
    const blocked = await Native.overlayShow({ x: info.x, y: info.y, w: info.w, h: info.h }, scene);
    if (blocked) {
        lastDrawn = "";
        return report(blocked);
    }
    shown = true;
}

/**
 * Shows every layout point over the Roblox window to drag and resize, until Save or Cancel. Looks only, it never clicks the game.
 * Returns what happened, for the page to show.
 */
export async function editPointsOnScreen(): Promise<string> {
    if (routineRun.get().status === "running") return "A routine is running. Edit the points when it is done.";
    const found = await Native.findRobloxProcesses();
    if (!found.ok || !found.processes.length) return "Roblox is not running.";
    const info = await Native.winInput({ op: "info", pid: found.processes[0].pid });
    if (!info.ok || !info.found) return "Could not find the Roblox window.";
    if (info.minimized) return "Roblox is minimized. Restore it first.";

    const size = { w: info.w, h: info.h };
    AutomationStore.noteSize(size);
    const { spots, missing } = resolveLayout(AutomationStore.layout(), size);
    const preset = presetFor(size)?.spots ?? null;
    const guessed = Object.fromEntries(missing.map(k => [k, spots[k]]));
    const points = Object.entries(spots).map(([key, p]) => ({ key, label: LAYOUT_POINTS[key as keyof typeof LAYOUT_POINTS].label, guessed: key in guessed, ...p }));

    editing = true;
    await hide();
    try {
        const res = await Native.overlayEdit({ x: info.x, y: info.y, w: info.w, h: info.h }, { pid: found.processes[0].pid, points, preset, size: `${size.w}x${size.h}` });
        if (res.action === "blocked") return res.reason;
        if (res.action === "cancel") return "Closed without saving.";
        const next = layoutFromEdit(res.points as any, preset, size, guessed);
        const current = AutomationStore.layout();
        const otherSize = !!current && Object.keys(current.spots).length > 0 && sizeMismatch(current.pickedAt, size);
        if (!next) {
            if (current && !otherSize) AutomationStore.resetLayout();
            return missing.length ? "Nothing was moved, so nothing was saved." : `Saved. Every point matches the preset for ${size.w}x${size.h}.`;
        }
        AutomationStore.saveLayout(next);
        const cleared = otherSize ? ` Your points for ${current!.pickedAt.w}x${current!.pickedAt.h} were cleared.` : "";
        const left = resolveLayout(next, size).missing.length;
        return `Saved your points for ${size.w}x${size.h}.${cleared}${left ? ` ${left} points are still not picked.` : ""}`;
    } finally {
        editing = false;
        lastDrawn = "";
    }
}

export function startOverlay(): void {
    // A reload keeps the window of the last session, still on top
    void Native.overlayClose().catch(e => report(`The overlay needs Discord restarted: ${e}`));
    timer ??= setInterval(() => {
        if (busy) return;
        busy = true;
        tick().catch(e => report(`The overlay failed: ${e}`)).finally(() => { busy = false; });
    }, TICK_MS);
}

export function stopOverlay(): void {
    if (timer) clearInterval(timer);
    timer = null;
    shown = false;
    void Native.overlayClose();
}
