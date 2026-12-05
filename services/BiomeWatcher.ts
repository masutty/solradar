/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { showNotification } from "./heldNotifications";

import { Snipe } from "../models/Snipe";
import { settings } from "../settings";
import { resolveIcon } from "../stores/IconStore";
import { JoinLockStore } from "../stores/JoinLockStore";
import { SnipeStore } from "../stores/SnipeStore";
import { expectedBiomes, formatBiomes, hasBiomeCheck } from "../stores/TriggerStore";
import { formatElapsedTime, Native } from "../utils";
import { scheduleCancelableAction } from "./ActionExecutor";
import { disarmWhenIdle, startRoutineRun, stopRoutineRun } from "./automation/AutomationRunner";
import { BiomeDetector } from "./BiomeDetector";
import { forwardSnipe } from "./ForwardingService";
import { linkWaitMs } from "./JoinTimeline";
import { stopLeaveWatch } from "./LeaveWatcher";

let _unsubscribeBiomeDetection: (() => void) | null = null;
let _closeBiomeEndWatch: ((reason: string) => void) | null = null;
let _biomeEndSnipeId: number | null = null;

export const isWatchingBiomeEnd = (snipeId: number) => _biomeEndSnipeId === snipeId;

export function cancelBiomeDetection(): void {
    _unsubscribeBiomeDetection?.();
    _unsubscribeBiomeDetection = null;
    _closeBiomeEndWatch?.("cancelled");
}

// A lock that lasts until the biome ends has no timer, so whoever stops watching must release it
function releaseOpenEndedLock(snipe: Snipe, reason: string): void {
    if (!JoinLockStore.isOpenEndedFor(snipe.id, "biomeEnd")) return;
    JoinLockStore.release();
    snipe.logInfo(`Released the join lock (${reason}).`);
}

function _watchForBiomeEnd(snipe: Snipe, activeBiome: string): void {
    _closeBiomeEndWatch?.("superseded by a new snipe");

    const biomeStartedAt = performance.now();
    snipe.logInfo(`Watching for biome "${activeBiome}" to end.`);

    const unsubscribeAll = () => {
        unsubChange();
        unsubClear();
        unsubReset();
        if (_closeBiomeEndWatch === close) {
            _closeBiomeEndWatch = null;
            _biomeEndSnipeId = null;
        }
    };

    // closes the watch without the end action, since the end was never observed
    const close = (reason: string) => {
        unsubscribeAll();
        stopRoutineRun(reason);
        snipe.logInfo(`Stopped watching biome "${activeBiome}" (${reason}). End not observed.`);
        releaseOpenEndedLock(snipe, reason);
    };
    _closeBiomeEndWatch = close;
    _biomeEndSnipeId = snipe.id;

    const finish = (reason: string, to?: string) => {
        const duration = Math.round(performance.now() - biomeStartedAt);
        const formattedDuration = formatElapsedTime(duration);
        snipe.setBiomeDuration(duration);
        snipe.logInfo(`Biome ended (${reason}) - duration: ${formattedDuration}${to ? ` (now "${to?.toUpperCase()}")` : ""}.`);
        releaseOpenEndedLock(snipe, reason);
        unsubscribeAll();
        stopRoutineRun("biome ended");
        if (settings.store.onBiomeEnd !== "nothing") stopLeaveWatch("plugin action");
        scheduleCancelableAction({
            action: settings.store.onBiomeEnd,
            timeoutMs: settings.store.biomeEndActionTimeout ?? 10_000,
            title: `${snipe.trigger.name} biome ended`,
            iconUrl: snipe.trigger.iconUrl,
        });
    };

    const unsubChange = BiomeDetector.on("biomeChanged", ({ from, to }) => {
        if (from?.toUpperCase() !== activeBiome) {
            snipe.logDebug(`Biome changed "${from?.toUpperCase()}" → "${to?.toUpperCase()}" - not "${activeBiome}", skipping.`);
            return;
        }
        finish("biome changed", to);
    });

    const unsubClear = BiomeDetector.on("biomeCleared", ({ from, reason }) => {
        if (from.toUpperCase() !== activeBiome) return;
        finish(reason === "idle" ? "log went quiet" : "disconnected");
    });

    const unsubReset = BiomeDetector.on("sessionReset", ({ from }) => {
        if (from.toUpperCase() !== activeBiome) return;
        close("game session ended");
    });
}

export function startBiomeDetection(snipe: Snipe, external?: { extraMs: number; launchedAt: number; }): void {
    _unsubscribeBiomeDetection?.();
    _closeBiomeEndWatch?.("superseded by a new snipe");

    if (!hasBiomeCheck(snipe.trigger.type)) {
        return;
    }
    if (!snipe.trigger.biome?.detectionEnabled) {
        snipe.markAsBiomeNotVerified();
        snipe.logInfo("Biome detection disabled for this trigger.");
        return;
    }
    if (!settings.store.detectorEnabled) {
        snipe.markAsBiomeNotVerified();
        snipe.logWarn("Biome detector is globally disabled.");
        return;
    }

    const expected = expectedBiomes(snipe.trigger);
    const expectedText = formatBiomes(expected);
    const startDelayMs = settings.store.joinMode === "safe" ? 6_000 : 0;
    const timeoutMs = (settings.store.detectorTimeoutMs ?? 30_000) + startDelayMs + (external?.extraMs ?? 0);
    const t0 = performance.now();

    snipe.logInfo(`Awaiting biome - expecting "${expectedText}"${startDelayMs > 0 ? ` (delay: ${startDelayMs}ms)` : ""}.`);

    let detecting = true;
    // In unsafe mode the old server stays open during the challenge, so its biomes must not count
    let gate = settings.store.joinMode !== "safe" ? external : undefined;
    let held: { to: string; elapsed: number; at: number; } | undefined;
    let pollTimer: ReturnType<typeof setTimeout> | undefined;

    const handleResult = (to: string, elapsed: number) => {
        const detected = to.toUpperCase();
        detecting = false;
        _unsubscribeBiomeDetection = null;

        if (expected.includes(detected)) {
            snipe.markAsBiomeReal();
            snipe.logInfo(`Biome confirmed - "${detected}" matched in ${elapsed}ms.`);
            _watchForBiomeEnd(snipe, detected);
            startRoutineRun(snipe);
            const metrics = SnipeStore.getById(snipe.id)?.metrics;
            const joinMs = metrics && metrics.timeToJoinMs - (linkWaitMs(metrics) ?? 0);
            showNotification({
                title: `✅ SoRa :: ${snipe.trigger.name}: biome confirmed`,
                body: [
                    // An external join's time ends when the browser opens
                    joinMs != null && `${external ? "Reaction time" : "Join took"} ${formatElapsedTime(joinMs)}`,
                    `Detection took ${formatElapsedTime(elapsed)}`,
                ].filter(Boolean).join(" · "),
                icon: resolveIcon(snipe.trigger.iconUrl),
            });
            if (snipe.trigger.forwarding.onDetection.enabled) {
                snipe.logInfo("Forwarding on detection...");
                forwardSnipe(snipe, "detection").catch(err => {
                    snipe.logError(`Forward on detection failed: ${(err as Error).message}`);
                });
            }
        } else {
            snipe.markAsBiomeBait();
            disarmWhenIdle();
            snipe.logWarn(`Biome bait - got "${detected}" instead of "${expectedText}" (${elapsed}ms).`);
            unsubChange();
            if (JoinLockStore.isLocked) {
                snipe.logWarn("Releasing join lock due to fake biome");
                JoinLockStore.release();
            }

            if (settings.store.onBiomeFalse !== "nothing") {
                snipe.logWarn("Sending cancelable notification");
                stopLeaveWatch("plugin action");
                scheduleCancelableAction({
                    action: settings.store.onBiomeFalse,
                    timeoutMs: settings.store.biomeFalseActionTimeout ?? 10_000,
                    title: `${snipe.trigger.name}: fake biome`,
                    description: `Got "${detected}" instead of "${expectedText}"`,
                    iconUrl: snipe.trigger.iconUrl,
                });
            } else {
                showNotification({
                    title: `❌ SoRa :: ${snipe.trigger.name}: fake biome`,
                    body: `Got "${detected}" instead of "${expectedText}" (${elapsed}ms)`,
                    icon: resolveIcon(snipe.trigger.iconUrl),
                });
            }
        }
    };

    const unsubChange = BiomeDetector.on("biomeChanged", ({ to }) => {
        if (!detecting) return;
        if (startDelayMs > 0 && performance.now() - t0 < startDelayMs) return;

        const elapsed = Math.round(performance.now() - t0);
        // Held until the poll knows whether it came after the connection
        if (gate) held = { to, elapsed, at: Date.now() };
        else handleResult(to, elapsed);
    });

    // A failed read counts as not connected
    const readConnected = async (launchedAt: number) => {
        const res = await Native.getRobloxJoinTimeline(launchedAt, timeoutMs).catch(() => null);
        return res?.ok ? res.stages.connected : undefined;
    };

    if (gate) {
        const { launchedAt } = gate;
        snipe.logInfo("Waiting for Roblox to connect to the new server.");

        const poll = async () => {
            const connected = await readConnected(launchedAt);
            // The timeout clears the gate and takes over
            if (!detecting || !gate) return;

            if (connected === undefined) {
                pollTimer = setTimeout(poll, 1_000);
                return;
            }

            gate = undefined;
            snipe.logDebug("Roblox connected to the new server.");
            if (held && held.at >= connected) handleResult(held.to, held.elapsed);
        };
        pollTimer = setTimeout(poll, 1_000);
    }

    const timeOut = () => {
        detecting = false;
        _unsubscribeBiomeDetection = null;
        snipe.markAsBiomeTimeout();
        disarmWhenIdle();
        snipe.logWarn(`Biome detection timed out after ${timeoutMs / 1000}s.`);
        if (JoinLockStore.isLocked) JoinLockStore.release();
        if (settings.store.onBiomeTimeout !== "nothing") {
            stopLeaveWatch("plugin action");
            scheduleCancelableAction({
                action: settings.store.onBiomeTimeout,
                timeoutMs: settings.store.biomeTimeoutActionTimeout ?? 10_000,
                title: `${snipe.trigger.name} - detection timed out`,
                iconUrl: snipe.trigger.iconUrl,
            });
        } else {
            showNotification({
                title: `⌛ SoRa :: Timeout - ${snipe.trigger.name}`,
                body: "Biome detection timed out.",
                icon: resolveIcon(snipe.trigger.iconUrl),
            });
        }
    };

    const timer = setTimeout(async () => {
        if (!detecting) return;
        const pending = gate;
        gate = undefined;
        clearTimeout(pollTimer);
        unsubChange();

        // A held biome may belong to a connection the poll hasn't seen yet
        if (pending && held) {
            const connected = await readConnected(pending.launchedAt);
            // Cancelled or superseded during the read
            if (!detecting) return;
            if (connected !== undefined && held.at >= connected) return handleResult(held.to, held.elapsed);
        }
        timeOut();
    }, timeoutMs);

    _unsubscribeBiomeDetection = () => {
        snipe.logWarn("Biome detection cancelled... another snipe probably happened");
        detecting = false;
        clearTimeout(timer);
        clearTimeout(pollTimer);
        unsubChange();
        releaseOpenEndedLock(snipe, "detection cancelled");
    };
}
