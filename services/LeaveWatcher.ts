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
import { BiomeDetector } from "./BiomeDetector";

const logger = new Logger("SolRadar.LeaveWatcher");

let _stopWatch: (() => void) | null = null;

export function stopLeaveWatch(reason: string): void {
    if (!_stopWatch) return;
    logger.debug(`Leave watch stopped (${reason}).`);
    _stopWatch();
}

function releaseLeaveLock(snipe: Snipe, why: string): void {
    if (!JoinLockStore.isOpenEndedFor(snipe.trigger.name, "leave")) return;
    JoinLockStore.release();
    snipe.logInfo(`Released the join lock (${why}).`);
}

export function startLeaveWatch(snipe: Snipe, launchedAt: number): void {
    _stopWatch?.();

    if (!settings.store.detectorEnabled || !settings.store.detectorAccounts.trim()) return;

    const extraMs = snipe.link.type === "external" ? snipe.link.extraSec * 1000 : 0;
    const armTimeoutMs = (settings.store.detectorTimeoutMs ?? 30_000) + extraMs;

    let active = true;
    // Armed once the game session of this join writes its first RPC line
    let armed = false;
    let connected: number | undefined;
    let held: number | undefined;
    let pollTimer: ReturnType<typeof setTimeout> | undefined;

    const stop = () => {
        active = false;
        clearTimeout(pollTimer);
        clearTimeout(armTimer);
        unsubRpc();
        unsubCleared();
        unsubReset();
        if (_stopWatch === stop) _stopWatch = null;
    };
    _stopWatch = stop;

    const arm = () => {
        armed = true;
        snipe.logDebug("Watching for you to leave the game.");
    };

    const onLeave = (why: string) => {
        if (!armed) return;
        stop();
        snipe.logInfo(`You left the game (${why}).`);
        releaseLeaveLock(snipe, "you left the game");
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
        return res?.ok ? res.stages.connected : undefined;
    };

    // The old server's lines must not arm the watch, so an RPC counts only once it came after the connection
    const unsubRpc = BiomeDetector.on("rpcSeen", ({ at }) => {
        if (!active || armed) return;
        if (connected !== undefined && at >= connected) arm();
        else held = at;
    });
    const unsubCleared = BiomeDetector.on("biomeCleared", ({ reason }) => onLeave(reason === "idle" ? "log went quiet" : "disconnected"));
    const unsubReset = BiomeDetector.on("sessionReset", () => onLeave("new Roblox session"));

    const poll = async () => {
        const at = await readConnected();
        if (!active || armed) return;
        if (at === undefined) {
            pollTimer = setTimeout(poll, 1_000);
            return;
        }
        connected = at;
        if (held !== undefined && held >= at) arm();
    };
    pollTimer = setTimeout(poll, 1_000);

    const armTimer = setTimeout(() => {
        if (!active || armed) return;
        stop();
        snipe.logDebug(`Leave watch never armed after ${armTimeoutMs / 1000}s, giving up.`);
        if (JoinLockStore.isOpenEndedFor(snipe.trigger.name, "leave")) {
            JoinLockStore.release();
            snipe.logWarn("Released the join lock: the game never showed up in the Roblox log.");
        }
    }, armTimeoutMs);
}
