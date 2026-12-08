/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Logger } from "../logger";
import { settings } from "../settings";
import { AutomationStore, EnterGame } from "../stores/AutomationStore";
import { Native } from "../utils";
import { createAutoPlayStore } from "./AutoPlayState";
import { disarmDisengage, PURCHASE_OPEN, USER_BACK, USER_MOVED } from "./automation/disengage";
import { readEnterGame, seesPixels } from "./automation/enterGame";
import { hasEnterGame, resolveEnterGame } from "./automation/enterPixels";
import { call, isStop } from "./automation/helper";
import { NO_PRESET } from "./automation/layout";
import { reportPurchase } from "./automation/purchase";
import { redactUserPaths } from "./paths";

const logger = new Logger("SolRadar.WinAutoPlay");

export const windowsAutoPlay = createAutoPlayStore();

/** Max time to wait for Roblox's log to show the connection before giving up. */
const CONNECT_TIMEOUT_MS = 60_000;
const CONNECT_POLL_MS = 2_000;
/** Clicks that never reached a focused Roblox window in a row before it gives up. */
const MAX_UNFOCUSED = 3;
// The look at the game, how long Play may stay unseen before blind clicks start, and the whole wait
const CHECK_MS = 700;
const AFTER_CLICK_MS = 2_000;
const PLAY_SEEN_BY_MS = 25_000;
const ENTER_TOTAL_MS = 60_000;
const BLIND_CLICKS = 3;
const BLIND_GAP_MS = 3_000;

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

/**
 * After a snipe launches Roblox on this PC: waits for the log to show a connection, maximizes the window,
 * then clicks the Play button for a while. Stopped by a new snipe, Stop or Force kill.
 * When it ends by itself it stops watching the user, unless `routineFollows`: a routine run still needs the watch.
 */
export async function startWindowsAutoPlay({ launchedAt, uri, say, routineFollows = false }: { launchedAt: number; uri: string; say: Say; routineFollows?: boolean; }): Promise<void> {
    const s = settings.store;
    if (!s.inputAutomationEnabled || !s.winAutoPlay) return;

    const mine = windowsAutoPlay.begin("Waiting for Roblox to connect");
    const current = () => windowsAutoPlay.isCurrent(mine);
    const finish = (reason: string) => {
        stopWindowsAutoPlay(reason);
        if (!routineFollows) void disarmDisengage();
    };
    let robloxPid: number | undefined;
    const fail = (reason: string) => {
        say.logWarn(`Windows auto play stopped: ${reason}`);
        if (reason === PURCHASE_OPEN) void reportPurchase(robloxPid);
        windowsAutoPlay.update({ entered: false });
        finish(reason);
    };

    if (!await waitForConnected(launchedAt, current)) {
        if (current()) fail("Roblox never connected");
        return;
    }
    say.logInfo("Roblox connected, preparing the Play click.");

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
    const saved = AutomationStore.enterGame();
    const enter = resolveEnterGame(saved, size);
    if (enter) return enterTheGame({ pid, enter, say, current, fail, finish });
    // Pixels picked at another size would not match, and blind clicks could land anywhere
    if (hasEnterGame(saved)) return fail(NO_PRESET);
    if (!s.winPlayX && !s.winPlayY) return fail("the Play button position is not set");

    windowsAutoPlay.update({ note: `Waiting ${s.winPlayDelayMs}ms for the title screen` });
    await sleep(s.winPlayDelayMs);
    if (!current()) return;

    const end = Date.now() + s.winPlayDurationMs;
    let unfocused = 0;
    windowsAutoPlay.update({ status: "tapping", note: `Clicking (${s.winPlayX}%, ${s.winPlayY}%)` });

    while (Date.now() < end) {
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

    say.logInfo(`Windows auto play done after ${windowsAutoPlay.get().taps} clicks.`);
    finish("duration reached");
}

// Looks at the window with pixels only, and clicks Play when the title screen shows. The only clicks are
// the Play click after a look that matched Play, and a blind click after a look that matched neither.
// Each click follows a fresh look that did not match the game, and the first look that does ends it.
async function enterTheGame({ pid, enter, say, current, fail, finish }: {
    pid: number; enter: EnterGame; say: Say; current: () => boolean; fail: (reason: string) => void; finish: (reason: string) => void;
}): Promise<void> {
    const { at } = enter.play[0];
    let unfocused = 0;

    const clickPlay = async (): Promise<boolean> => {
        const res = await call<{ clicked?: boolean; x?: number; y?: number; }>({ op: "click", pid, fx: at.x, fy: at.y });
        if (!current()) return false;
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
        const endsAt = startedAt + ENTER_TOTAL_MS;
        let playSeen = false;
        let blind = 0;
        let lastBlindAt = 0;
        windowsAutoPlay.update({ note: "Looking for the Play button" });

        while (Date.now() < endsAt) {
            // A look only copies the screen, so it never moves the cursor or takes the focus
            const look = await call<{ visible?: boolean; }>({ op: "snapshot", pid, look: true });
            if (!current()) return;

            if (look.visible) {
                const reads = await readEnterGame(call, enter);
                if (!current()) return;

                if (seesPixels(reads.inGame, enter.inGame)) {
                    say.logInfo(`In the game after ${windowsAutoPlay.get().taps} clicks.`);
                    windowsAutoPlay.update({ entered: true, enteredAt: Date.now() });
                    return finish("In the game");
                }

                if (seesPixels(reads.play, enter.play)) {
                    if (!playSeen) say.logInfo("Saw the Play button.");
                    playSeen = true;
                    windowsAutoPlay.update({ note: "Clicking Play" });
                    if (!await clickPlay()) return;
                    say.logInfo(`Clicked Play (${windowsAutoPlay.get().taps}).`);
                    await sleep(AFTER_CLICK_MS);
                    if (!current()) return;
                    windowsAutoPlay.update({ note: "Waiting for the game" });
                    continue;
                }

                const now = Date.now();
                if (!playSeen && now - startedAt >= PLAY_SEEN_BY_MS && blind < BLIND_CLICKS && now - lastBlindAt >= BLIND_GAP_MS) {
                    blind++;
                    lastBlindAt = now;
                    windowsAutoPlay.update({ note: `Never saw Play, blind click ${blind} of ${BLIND_CLICKS}` });
                    if (!await clickPlay()) return;
                    say.logInfo(`Never saw the Play button, blind click ${blind} of ${BLIND_CLICKS}.`);
                }
            } else {
                windowsAutoPlay.update({ note: "Roblox is hidden or covered, waiting" });
            }

            await sleep(CHECK_MS);
            if (!current()) return;
        }
    } catch (err) {
        if (!current()) return;
        return fail(isStop(err) ? err.stop : `could not look at the game: ${(err as Error).message}`);
    }

    say.logWarn("Gave up: the game never showed.");
    fail("Could not see the game start");
}
