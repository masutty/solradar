/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Logger } from "../logger";
import { Snipe } from "../models/Snipe";
import { settings } from "../settings";
import { JoinLockStore } from "../stores/JoinLockStore";
import { Native } from "../utils";
import { scheduleCancelableAction } from "./ActionExecutor";
import { stopRoutineRun } from "./automation/AutomationRunner";
import { BiomeDetector } from "./BiomeDetector";
import { isWatchingBiomeEnd } from "./BiomeWatcher";

const logger = new Logger("SolRadar.LeaveWatcher");

let _current: { snipe: Snipe; stop: () => void; } | null = null;

// The leave that would have released the lock is no longer coming, so the caller's stop must release it
export function stopLeaveWatch(reason: string): void {
    if (!_current) return;
    const { snipe, stop } = _current;
    logger.debug(`Leave watch stopped (${reason}).`);
    stop();
    releaseLeaveLock(snipe, reason);
}

const baseName = (p: string) => p.split(/[\\/]/).pop();

function releaseLeaveLock(snipe: Snipe, why: string): void {
    if (!JoinLockStore.isOpenEndedFor(snipe.id, "leave")) return;
    JoinLockStore.release();
    snipe.logInfo(`Released the join lock (${why}).`);
}

export function startLeaveWatch(snipe: Snipe, launchedAt: number): void {
    stopLeaveWatch("superseded by a new snipe");

    if (!settings.store.detectorEnabled || !settings.store.detectorAccounts.trim()) return;

    const extraMs = snipe.link.type === "external" ? snipe.link.extraSec * 1000 : 0;
    const startDelayMs = settings.store.joinMode === "safe" ? 6_000 : 0;
    const armTimeoutMs = (settings.store.detectorTimeoutMs ?? 30_000) + startDelayMs + extraMs;

    let active = true;
    // Armed once the game session of this join writes its first RPC line
    let armed = false;
    let connected: { at: number; file: string; } | undefined;
    // RPC lines seen before the connection is known, one per account log
    const held = new Map<string, { at: number; username: string; }>();
    // The account whose log armed the watch: only its leave counts
    let account: string | undefined;
    let pollTimer: ReturnType<typeof setTimeout> | undefined;

    const stop = () => {
        active = false;
        clearTimeout(pollTimer);
        clearTimeout(armTimer);
        unsubRpc();
        unsubCleared();
        unsubReset();
        if (_current?.stop === stop) _current = null;
    };
    _current = { snipe, stop };

    const arm = (username: string) => {
        armed = true;
        account = username;
        snipe.logDebug(`Watching for "${username}" to leave the game.`);
    };

    const onLeave = (username: string, why: string, disconnect = false) => {
        if (!armed || username !== account) return;
        stop();
        snipe.logInfo(`You left the game (${why}).`);
        stopRoutineRun("you left the game");
        releaseLeaveLock(snipe, "you left the game");
        // When the biome end action handles this same disconnect, the leave action stays quiet
        if (disconnect && isWatchingBiomeEnd(snipe.id) && settings.store.onBiomeEnd !== "nothing") return;
        if (settings.store.onGameLeave !== "nothing") {
            scheduleCancelableAction({
                action: settings.store.onGameLeave,
                timeoutMs: settings.store.gameLeaveActionTimeout ?? 10_000,
                title: `${snipe.trigger.name}: you left the game`,
                iconUrl: snipe.trigger.iconUrl,
            });
        }
    };

    // A failed read counts as not connected
    const readConnected = async () => {
        const res = await Native.getRobloxJoinTimeline(launchedAt, armTimeoutMs).catch(() => null);
        return res?.ok && res.stages.connected !== undefined ? { at: res.stages.connected, file: res.file } : undefined;
    };

    // The old server's lines must not arm the watch, so an RPC counts only once it came after the connection
    const unsubRpc = BiomeDetector.on("rpcSeen", ({ username, at, logPath }) => {
        if (!active || armed) return;
        // Only the log of the Roblox that joined counts, so another account in a game cannot arm it
        if (!connected) held.set(baseName(logPath)!, { at, username });
        else if (at >= connected.at && baseName(logPath) === connected.file) arm(username);
    });
    const unsubCleared = BiomeDetector.on("biomeCleared", ({ username, reason }) => onLeave(username, reason === "idle" ? "log went quiet" : "disconnected", true));
    const unsubReset = BiomeDetector.on("sessionReset", ({ username }) => onLeave(username, "new Roblox session"));

    const poll = async () => {
        const at = await readConnected();
        if (!active || armed) return;
        if (at === undefined) {
            pollTimer = setTimeout(poll, 1_000);
            return;
        }
        connected = at;
        const early = held.get(at.file);
        if (early && early.at >= at.at) arm(early.username);
    };
    pollTimer = setTimeout(poll, 1_000);

    const armTimer = setTimeout(() => {
        if (!active || armed) return;
        stop();
        snipe.logDebug(`Leave watch never armed after ${armTimeoutMs / 1000}s, giving up.`);
        if (JoinLockStore.isOpenEndedFor(snipe.id, "leave")) {
            JoinLockStore.release();
            snipe.logWarn("Released the join lock: the game never showed up in the Roblox log.");
        }
    }, armTimeoutMs);
}
