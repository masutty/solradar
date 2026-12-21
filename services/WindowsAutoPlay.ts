/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Logger } from "../logger";
import type { Snipe } from "../models/Snipe";
import { settings } from "../settings";
import { AutomationStore, EnterGame, Spot } from "../stores/AutomationStore";
import { Native } from "../utils";
import { clicks } from "./automation/cards";
import { disarmDisengage, graceLeft, PURCHASE_OPEN, USER_BACK, USER_MOVED } from "./automation/disengage";
import { readEnterGame, seesGame, seesPixels, seesRoll } from "./automation/enterGame";
import { enterDecision } from "./automation/enterPixels";
import { BLIND_CLICKS, type GameState, playMove } from "./automation/gameLog";
import { type GameWatch, watchGame } from "./automation/gameWatch";
import { call, isStop } from "./automation/helper";
import { reportPurchase } from "./automation/purchase";
import { frameShot, reportBlindPlay, reportPlayed, reportPlayFailed, sentence, wantsPicture } from "./automation/report";
import { createAutoPlayStore } from "./AutoPlayState";
import { redactUserPaths } from "./paths";

const logger = new Logger("SolRadar.WinAutoPlay");

export const windowsAutoPlay = createAutoPlayStore();

/** Max time to wait for Roblox's log to show the connection before giving up. */
const CONNECT_TIMEOUT_MS = 60_000;
const CONNECT_POLL_MS = 2_000;
/** Clicks that never reached a focused Roblox window in a row before it gives up. */
const MAX_UNFOCUSED = 3;
const CHECK_MS = 700;
const FRONT_EVERY_MS = 5_000;
const GAVE_UP = "Could not see the game start";
const LOST = "Roblox lost the connection to the server";
// Where Play is in every window size, for a window no preset fits
const PLAY_SPOT: Spot = { x: 11.72, y: 92.67 };
const LOG_SAYS = { loading: "the game is loading", menu: "on the Play menu", game: "in the game", unsure: "in the game or on the menu", left: "the connection ended", silent: "nothing about the game" };

// What the looks at the game saw, so a failure can say it
interface Seen {
    at: { x: number; y: number; };
    /** The width of the last frame. */
    width: number;
    /** Whether the last look found Roblox in plain sight, and whether any did. */
    visible: boolean;
    everVisible: boolean;
    /** The program that covered it last, when Windows tells. */
    coveredBy?: string;
    /** No window at all was there, as on a locked PC. */
    noWindow?: boolean;
    playSeen: boolean;
    log: GameState | null;
    /** The color read at the Play spot and the one it should be, when they differ. */
    saw?: string;
    want?: string;
}

function whyPlayFailed(reason: string, seen: Seen | null, taps: number): { why: string; fix?: string; } {
    if (reason !== GAVE_UP || !seen) return { why: sentence(reason) };
    if (seen.log === "loading") return { why: "The game did not finish loading." };
    if (!seen.everVisible && seen.noWindow) return { why: "Roblox was not on the screen the whole time, so nothing was clicked.", fix: "keep the PC unlocked and the monitor on" };
    if (!seen.everVisible) return { why: `${seen.coveredBy ?? "Something"} covered Roblox the whole time, so nothing was clicked.`, fix: `close ${seen.coveredBy ?? "what stays on top of the game"}, or move it off the game` };
    if (seen.log === "menu" && taps) return { why: `The game stayed on the Play menu after ${clicks(taps)}.`, fix: "check the Play button in the guided setup" };
    if (seen.playSeen) return { why: `Clicked Play ${taps} time${taps === 1 ? "" : "s"}, but the game never showed.` };
    return { why: `The Play button was not found${taps ? `, and ${clicks(taps)} did not get into the game` : ""}.`, fix: "run the guided setup again" };
}

export type Say = { logInfo(m: string): void; logWarn(m: string): void; };

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

export function stopWindowsAutoPlay(reason: string): void {
    const { taps } = windowsAutoPlay.get();
    if (windowsAutoPlay.end(reason)) logger.info(`Stopped after ${taps} clicks: ${reason}`);
}

/** The part of a join link that tells servers apart: a share code, a private server link code, or the place. */
function linkToken(uri: string): string | null {
    return uri.match(/[?&](?:linkCode|code)=([^&]+)/)?.[1] ?? uri.match(/placeId=(\d+)/)?.[1] ?? null;
}

function safeDecode(s: string): string {
    try { return decodeURIComponent(s); } catch { return s; }
}

/** Waits until Roblox's own log says this launch connected to a server. */
async function waitForConnected(launchedAt: number, isCurrent: () => boolean): Promise<boolean> {
    const deadline = Date.now() + CONNECT_TIMEOUT_MS;
    while (Date.now() < deadline) {
        if (!isCurrent()) return false;
        const res = await Native.getRobloxJoinTimeline(launchedAt, 30_000);
        if (res.ok && res.stages.connected !== undefined) return true;
        await sleep(CONNECT_POLL_MS);
    }
    return false;
}

/**
 * Finds the Roblox process that has a window, newest first. A process whose command line carries
 * the link is preferred. That only happens in a fresh launch: a Roblox that was already open
 * hands the link to a short-lived helper and keeps its own command line.
 */
export async function findRobloxWindow(uri: string, say: Say): Promise<number | null> {
    const found = await Native.findRobloxProcesses();
    if (!found.ok) {
        say.logWarn(`Could not list Roblox processes: ${found.error}`);
        return null;
    }

    const token = linkToken(uri);
    const matches = (commandLine: string) => !!token && (commandLine.includes(token) || safeDecode(commandLine).includes(token));
    const candidates = [...found.processes].sort((a, b) => Number(matches(b.commandLine)) - Number(matches(a.commandLine)) || b.startedAt - a.startedAt);

    for (const proc of candidates) {
        const info = await Native.winInput({ op: "info", pid: proc.pid });
        if (!info.ok || !info.found) continue;

        say.logInfo(matches(proc.commandLine)
            ? `Roblox ${proc.pid} was started with this link.`
            : `Roblox ${proc.pid} was already open (command line: ${redactUserPaths(proc.commandLine).slice(0, 120)}), so the connected line in its log is the proof.`);
        return proc.pid;
    }

    say.logWarn("No Roblox window found.");
    return null;
}

// Ends the Play run once the game was seen, with a picture of the frame that showed it
async function inTheGame({ pid, width, startedAt, say, current, finish, snipe }: {
    pid: number; width: number; startedAt: number; say: Say; current: () => boolean; finish: (reason: string) => void; snipe?: Snipe;
}): Promise<void> {
    const { taps } = windowsAutoPlay.get();
    const tookMs = Date.now() - startedAt;
    say.logInfo(`In the game after ${taps} clicks.`);
    if (snipe) {
        const shot = width && wantsPicture("playWorked") ? await frameShot(pid, width) : {};
        if (!current()) return;
        reportPlayed(snipe, taps, tookMs, shot.jpg);
    }
    windowsAutoPlay.update({ entered: true, enteredAt: Date.now() });
    finish("In the game");
}

/** The width of the frame that shows the Roll button, or null. A look that fails is no proof either way, so it never throws. */
async function lookForRoll(pid: number): Promise<number | null> {
    try {
        const look = await call<{ visible?: boolean; w: number; }>({ op: "snapshot", pid, look: true });
        return look.visible && await seesRoll(call) ? look.w : null;
    } catch (err) {
        logger.debug(`Could not look for the Roll button: ${isStop(err) ? err.stop : (err as Error).message}`);
        return null;
    }
}

/**
 * After a snipe launches Roblox on this PC: waits for the log to show a connection, maximizes the window,
 * then clicks the Play button for a while. Stopped by a new snipe, Stop or Force kill.
 * When it ends by itself it stops watching the user, unless `routine` names the one that follows: its run still needs the watch.
 * With a `snipe`, the user is told how it went.
 */
export async function startWindowsAutoPlay({ launchedAt, uri, say, snipe, routine }: { launchedAt: number; uri: string; say: Say; snipe?: Snipe; routine?: string; }): Promise<void> {
    const s = settings.store;
    // Input automation on means the player wants Play clicked after a snipe
    if (!s.inputAutomationEnabled) return;

    const mine = windowsAutoPlay.begin("Waiting for Roblox to connect");
    const current = () => windowsAutoPlay.isCurrent(mine);
    const finish = (reason: string) => {
        stopWindowsAutoPlay(reason);
        if (!routine) void disarmDisengage();
    };
    let robloxPid: number | undefined = undefined;
    let seen: Seen | null = null;
    const fail = (reason: string) => {
        say.logWarn(`Windows auto play stopped: ${reason}`);
        if (reason === PURCHASE_OPEN) void reportPurchase(robloxPid, snipe?.trigger.name);
        // A user at the PC sees it for themselves
        else if (snipe && reason !== USER_BACK && reason !== USER_MOVED) {
            const { taps } = windowsAutoPlay.get();
            void reportPlayFailed({ snipe, routine, pid: robloxPid, clicks: taps, at: seen?.at, frameWidth: seen?.visible ? seen.width : undefined, saw: seen?.saw, want: seen?.want, ...whyPlayFailed(reason, seen, taps) })
                .catch(err => logger.warn(`Could not report it: ${(err as Error).message}`));
        }
        windowsAutoPlay.update({ entered: false });
        finish(reason);
    };

    if (!await waitForConnected(launchedAt, current)) {
        if (current()) fail("Roblox never connected");
        return;
    }
    say.logInfo("Roblox connected, preparing the Play click.");

    await sleep(graceLeft());
    if (!current()) return;
    windowsAutoPlay.update({ note: "Looking for the Roblox window" });
    const pid = await findRobloxWindow(uri, say);
    if (!current()) return;
    if (pid === null) return fail("no Roblox window");
    robloxPid = pid;

    // From here on, a cursor that is not where we left it means the user is at the PC
    await Native.winInput({ op: "info", pid });
    if (!current()) return;

    if (s.winMaximize) {
        windowsAutoPlay.update({ note: "Maximizing the Roblox window" });
        const res = await Native.winInput({ op: "maximize", pid });
        if (!current()) return;
        if (res.purchase) return fail(PURCHASE_OPEN);
        if (res.userMoved) return fail(USER_MOVED);
        if (res.userBack) return fail(USER_BACK);
        if (!res.ok) say.logWarn(`Maximize failed: ${res.error}`);
        else if (!res.maximized) say.logWarn("Roblox is still not maximized. Clicking anyway, the position may be off.");
        else say.logInfo(res.changed ? "Maximized the Roblox window." : "Roblox was already maximized.");
    }

    await AutomationStore.load();
    if (!current()) return;
    let size: { w: number; h: number; };
    try {
        size = await call<{ w: number; h: number; }>({ op: "info", pid });
    } catch (err) {
        if (!current()) return;
        return fail(isStop(err) ? err.stop : `could not read the window size: ${(err as Error).message}`);
    }
    if (!current()) return;
    AutomationStore.noteSize(size);
    const decision = enterDecision(AutomationStore.enterGame(), size);
    const watch = await watchGame(pid);
    if (!current()) return;
    const enter = decision !== "blind" && "set" in decision ? decision.set : null;
    // The log tells the menu from the game, so then Play needs no preset
    if (enter || await watch.read() !== null) {
        if (!current()) return;
        const own = decision === "blind" && (s.winPlayX || s.winPlayY) ? { x: s.winPlayX, y: s.winPlayY } : PLAY_SPOT;
        return enterTheGame({ pid, at: enter?.play[0].at ?? own, enter, watch, say, current, fail, finish, snipe, onSeen: s => { seen = s; } });
    }
    if (!current()) return;
    if (decision !== "blind") return fail("block" in decision ? AutomationStore.presetReason(decision.block, size) : GAVE_UP);
    if (!s.winPlayX && !s.winPlayY) return fail("the Play button position is not set");

    const startedAt = Date.now();
    windowsAutoPlay.update({ note: `Waiting ${s.winPlayDelayMs}ms for the title screen` });
    await sleep(s.winPlayDelayMs);
    if (!current()) return;

    const end = Date.now() + s.winPlayDurationMs;
    let unfocused = 0;
    windowsAutoPlay.update({ status: "tapping", note: `Clicking (${s.winPlayX}%, ${s.winPlayY}%)` });

    // A click inside the game would press whatever is there, so each one follows a look that did not find the Roll button
    for (; ;) {
        const width = await lookForRoll(pid);
        if (!current()) return;
        if (width !== null) return inTheGame({ pid, width, startedAt, say, current, finish, snipe });
        if (Date.now() >= end) break;

        const res = await Native.winInput({ op: "click", pid, fx: s.winPlayX, fy: s.winPlayY });
        if (!current()) return;
        if (res.purchase) return fail(PURCHASE_OPEN);
        if (res.userMoved) return fail(USER_MOVED);
        if (res.userBack) return fail(USER_BACK);
        if (!res.ok) return fail(`click failed: ${res.error}`);

        if (res.clicked) {
            unfocused = 0;
            const taps = windowsAutoPlay.get().taps + 1;
            windowsAutoPlay.update({ taps, lastTapAt: Date.now() });
            logger.debug(`Play click ${taps} sent at ${res.x}, ${res.y}`);
        } else if (++unfocused >= MAX_UNFOCUSED) {
            return fail("Roblox would not come to the front (is the PC locked?), so nothing was clicked");
        } else {
            say.logWarn("Roblox did not come to the front, skipped a click.");
        }

        await sleep(s.winPlayIntervalMs);
        if (!current()) return;
    }

    say.logInfo(`Windows auto play done after ${windowsAutoPlay.get().taps} clicks, the Roll button was never read.`);
    if (snipe) reportBlindPlay(snipe, windowsAutoPlay.get().taps);
    finish("duration reached");
}

/**
 * Clicks Play on the game menu that shows now, the same way a snipe does, for a routine test. Returns why it did not get into the
 * game, or null. Keeps watching the user, because the test goes on. Ends early when `alive` says the test is over.
 */
export async function clickPlayNow({ pid, enter, say, alive }: { pid: number; enter: EnterGame; say: Say; alive: () => boolean; }): Promise<{ reason: string; text: string; } | null> {
    const mine = windowsAutoPlay.begin("Looking for the Play button");
    let seen: Seen | null = null;
    let failed: { reason: string; text: string; } | null = null;
    const fail = (reason: string) => {
        const { why, fix } = whyPlayFailed(reason, seen, windowsAutoPlay.get().taps);
        failed = { reason, text: `Could not click Play. ${why}${fix ? ` Fix: ${fix}.` : ""}` };
        windowsAutoPlay.update({ entered: false });
        stopWindowsAutoPlay(reason);
    };
    const watch = await watchGame(pid);
    await enterTheGame({ pid, at: enter.play[0].at, enter, watch, say, current: () => windowsAutoPlay.isCurrent(mine) && alive(), fail, finish: stopWindowsAutoPlay, onSeen: s => { seen = s; } });
    if (windowsAutoPlay.isCurrent(mine)) stopWindowsAutoPlay("the test ended");
    return failed;
}

// Looks at the log and the window, and clicks Play when the menu shows. Each click follows a fresh look that did not find the game,
// and the first look that does ends it. Without `enter` there are no pixels to go by, only the log and the Roll button.
async function enterTheGame({ pid, at, enter, watch, say, current, fail, finish, snipe, onSeen }: {
    pid: number; at: Spot; enter: EnterGame | null; watch: GameWatch; say: Say; current: () => boolean; fail: (reason: string) => void; finish: (reason: string) => void;
    snipe?: Snipe; onSeen: (seen: Seen) => void;
}): Promise<void> {
    const seen: Seen = { at, width: 0, visible: false, everVisible: false, playSeen: false, log: null };
    onSeen(seen);
    let unfocused = 0;
    let lastClickAt = -Infinity;
    let menuClicks = 0;
    let frontAt = -Infinity;
    let blindClicks = 0;

    const clickPlay = async (): Promise<boolean> => {
        const res = await call<{ clicked?: boolean; x?: number; y?: number; }>({ op: "click", pid, fx: at.x, fy: at.y });
        if (!current()) return false;
        lastClickAt = Date.now();
        if (res.clicked) {
            unfocused = 0;
            windowsAutoPlay.update({ status: "tapping", taps: windowsAutoPlay.get().taps + 1, lastTapAt: Date.now() });
            return true;
        }
        if (++unfocused >= MAX_UNFOCUSED) {
            fail("Roblox would not come to the front (is the PC locked?), so nothing was clicked");
            return false;
        }
        say.logWarn("Roblox did not come to the front, skipped a click.");
        return true;
    };

    try {
        const startedAt = Date.now();
        windowsAutoPlay.update({ note: "Looking for the Play button" });

        for (; ;) {
            const log = await watch.read();
            if (!current()) return;
            if (log !== seen.log) say.logInfo(`Roblox log: ${LOG_SAYS[log ?? "silent"]}`);
            seen.log = log;

            // A look only copies the screen, so it never moves the cursor or takes the focus
            const look = await call<{ visible?: boolean; w: number; coveredBy?: string | null; noWindow?: boolean; }>({ op: "snapshot", pid, look: true });
            if (!current()) return;
            seen.visible = !!look.visible;
            if (!look.visible) {
                const by = look.coveredBy ?? undefined;
                if (seen.coveredBy !== by || seen.noWindow === undefined) say.logWarn(look.noWindow ? "Roblox is not on the screen. Is the PC locked?" : `${by ?? "Something"} covers Roblox.`);
                Object.assign(seen, { coveredBy: by, noWindow: !!look.noWindow });
                // A Roblox that was open behind another window stays there until something brings it up
                if (log !== "game" && Date.now() - frontAt >= FRONT_EVERY_MS) {
                    frontAt = Date.now();
                    await call({ op: "focus", pid });
                    if (!current()) return;
                }
            }
            let game = false;
            let play = false;

            if (look.visible) {
                Object.assign(seen, { width: look.w, everVisible: true });
                if (enter) {
                    const reads = await readEnterGame(call, enter);
                    if (!current()) return;
                    const off = !seesPixels(reads.play.slice(0, 1), enter.play.slice(0, 1));
                    Object.assign(seen, { saw: off ? reads.play[0] : undefined, want: off ? enter.play[0].rgb : undefined });
                    game = await seesGame(call, reads, enter);
                    if (!current()) return;
                    play = seesPixels(reads.play, enter.play);
                }
                // The Roll button needs no preset and no colors
                if (!game && (log === "game" || !play)) {
                    game = await seesRoll(call);
                    if (!current()) return;
                }
            }
            if (play && !seen.playSeen) {
                say.logInfo("Saw the Play button.");
                seen.playSeen = true;
            }

            const now = Date.now();
            const move = playMove({
                log, logForMs: now - watch.since(), waitedMs: now - startedAt, sinceClickMs: now - lastClickAt,
                visible: seen.visible, seesGame: game, seesPlay: play, playSeen: seen.playSeen, menuClicks, blindClicks,
            });
            switch (move) {
                case "inGame":
                    return await inTheGame({ pid, width: seen.visible ? seen.width : 0, startedAt, say, current, finish, snipe });
                case "left":
                    return fail(LOST);
                case "giveUp":
                    say.logWarn("Gave up: the game never showed.");
                    return fail(GAVE_UP);
                case "click":
                    windowsAutoPlay.update({ note: "Clicking Play" });
                    if (!await clickPlay()) return;
                    say.logInfo(`Clicked Play (${windowsAutoPlay.get().taps}).`);
                    break;
                case "menuClick":
                    menuClicks++;
                    windowsAutoPlay.update({ note: "On the Play menu, clicking the Play spot" });
                    if (!await clickPlay()) return;
                    say.logInfo(`On the Play menu, clicked the Play spot (${windowsAutoPlay.get().taps}).`);
                    break;
                case "blindClick":
                    blindClicks++;
                    windowsAutoPlay.update({ note: `Never saw Play, blind click ${blindClicks} of ${BLIND_CLICKS}` });
                    if (!await clickPlay()) return;
                    say.logInfo(`Never saw the Play button, blind click ${blindClicks} of ${BLIND_CLICKS}.`);
                    break;
                default:
                    if (!seen.visible) windowsAutoPlay.update({ note: "Roblox is hidden or covered, waiting" });
                    else windowsAutoPlay.update({ note: log === "loading" ? "Waiting for the game to load" : lastClickAt > 0 ? "Waiting for the game" : "Looking for the Play button" });
            }

            await sleep(CHECK_MS);
            if (!current()) return;
        }
    } catch (err) {
        if (!current()) return;
        fail(isStop(err) ? err.stop : `could not look at the game: ${(err as Error).message}`);
    }
}
