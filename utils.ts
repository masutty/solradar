/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { classNameFactory } from "@utils/css";
import { PluginNative } from "@utils/types";
import { AuthenticationStore, showToast as defaultShowToast } from "@webpack/common";

import { Logger } from "./logger";
import type { ChannelInfo } from "./native";
import { showNotification } from "./services/heldNotifications";
import { createWebhookQueue } from "./services/webhookQueue";
import { MACRO_PRESETS, settings } from "./settings";
import { refreshChannel } from "./stores/ChannelStore";
import { ChangelogEntry, ChangelogVersion, VersionManifest } from "./types";
import versionManifest from "./version.json";
export const cl = classNameFactory("vc-sora-");

export const Native = VencordNative.pluginHelpers.SolRadar as PluginNative<typeof import("./native")>;
const logger = new Logger("SolRadar");

const LOCAL_VERSION = versionManifest as VersionManifest;
export const PLUGIN_VERSION: string = LOCAL_VERSION.currentVersion;
export const PLUGIN_CHANGELOG: ChangelogVersion[] = LOCAL_VERSION.changelog;

/** Splits "123, 456,789" into Set("123", "456", "789"), dropping empty items. */
export function parseCsv(csv?: string): Set<string> {
    if (typeof csv !== "string" && csv !== undefined) throw new TypeError("Expected a string or undefined as the first argument");
    if (!csv?.trim()) return new Set();
    return new Set(csv.split(",").map(s => s.trim()).filter(Boolean));
}

export interface KillTargets {
    matchBy: "name" | "title";
    values: Set<string>;
}

/** What to kill for the selected macro: the preset's target, or the user's own when set to Custom. */
export function getEffectiveKillTargets(): KillTargets {
    const preset = MACRO_PRESETS[settings.store.macroType];
    if (preset) return { matchBy: preset.matchBy, values: parseCsv(preset.matchValue) };
    return {
        matchBy: settings.store.killMatchBy === "title" ? "title" : "name",
        values: parseCsv(settings.store.killProcessNames),
    };
}

const webhooks = createWebhookQueue({
    request: async req => {
        if (!Native.postWebhook) throw new Error("Fully restart Discord (quit from the tray) to send webhooks");
        return await Native.postWebhook(req);
    },
});

/** Sends or edits a webhook message through the queue that respects Discord's rate limits. Throws a `WebhookError` when it gave up. */
export const sendWebhook = webhooks.send;

/** Formats ms as "2h 3m 4s". With alwaysIncludeMs, leftover ms are kept too ("1s 500ms"). */
export function formatElapsedTime(ms: number, { alwaysIncludeMs = false }: { alwaysIncludeMs?: boolean; } = {}): string {
    ms = Math.floor(ms);
    if (ms < 1000 && !alwaysIncludeMs) {
        return `${ms}ms`;
    }

    const totalSeconds = Math.floor(ms / 1000);
    const remainingMs = ms % 1000;

    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;

    const parts: string[] = [];

    if (hours) parts.push(`${hours}h`);
    if (minutes) parts.push(`${minutes}m`);
    if (seconds || parts.length === 0) parts.push(`${seconds}s`);

    if (alwaysIncludeMs) {
        parts.push(`${remainingMs}ms`);
    }

    return parts.join(" ");
}

export function isDeveloper(): boolean {
    const id = AuthenticationStore.getId();
    const SORA_DEVELOPERS = [
        "188851299255713792",
    ];
    return (SORA_DEVELOPERS.includes(id));
}

/** Discord ids of the testers: gloomy, auric. They see the Tester tab. */
const TESTER_IDS = ["320502924830834689", "1454842493328953559"];

export function isTester(): boolean {
    return isDeveloper() || TESTER_IDS.includes(AuthenticationStore.getId());
}


// Placeholder: always returns an empty string for now
export function whoAmI(): string {
    return "";
}

export function playAudio(dataUri: string, volume: number = 100): void {
    try {
        const audio = new Audio(dataUri);
        audio.volume = Math.max(0, Math.min(1, volume / 100));
        audio.play().catch(err => console.error("[SoRa] Failed to play audio:", err));
    } catch (err) {
        logger.error("Something went wrong while playing audio:", err);

    }
}

// Never let a failing toast break the caller
export function showToast(...args: Parameters<typeof defaultShowToast>): void {
    try {
        defaultShowToast(...args);
    } catch (e) {
        logger.error("Failed to show toast", {
            error: e,
            args
        });
    }
}

/** Collects every `url` in a Discord message component tree (action rows, buttons and so on). */
const TEXT_DISPLAY = 10; // ComponentType.TEXT_DISPLAY

/**
 * Text and button links inside message components, walking containers, sections and rows.
 * A section's button sits in `accessory`, not in `components`.
 */
export function extractComponentContent(components: any[]): { texts: string[]; urls: string[]; } {
    const texts: string[] = [];
    const urls: string[] = [];

    const walk = (list: any[]) => {
        for (const component of list) {
            if (!component) continue;
            if (component.type === TEXT_DISPLAY && typeof component.content === "string") texts.push(component.content);
            if (typeof component.url === "string") urls.push(component.url);
            if (component.accessory) walk([component.accessory]);
            if (component.components?.length) walk(component.components);
        }
    };
    walk(components);

    return { texts, urls };
}

export const redact = (min = 6, max = 14) =>
    "█".repeat(Math.floor(Math.random() * (max - min + 1)) + min);


// --- Versioning ---
export function getCurrentVersion(): string {
    return LOCAL_VERSION.currentVersion;
}

export function getCurrentChangelog(): ChangelogVersion[] {
    return LOCAL_VERSION.changelog;
}

export async function getLatestPublishedManifest(): Promise<VersionManifest | null> {
    const VERSION_URL = "https://raw.githubusercontent.com/masutty/solradar/main/version.json";

    const controller = new AbortController();

    const timeout = setTimeout(() => {
        controller.abort();
    }, 5000);

    try {
        const response = await fetch(VERSION_URL, {
            signal: controller.signal,
            cache: "no-store"
        });

        if (!response.ok) {
            return null;
        }

        return await response.json() as VersionManifest;
    } catch {
        return null;
    } finally {
        clearTimeout(timeout);
    }
}

/**
 * Parses a version string into comparable parts.
 *
 * Examples: 1.2.3, 1.2.3-beta, 0.0.0-dev
 */
function parseVersion(version: string) {
    const [numeric, suffix = ""] = version.split("-", 2);

    return {
        numbers: numeric.split(".").map(v => Number(v) || 0),
        suffix
    };
}

/** Whether `latest` is newer than `current`. */
export function isVersionNewer(
    current: string,
    latest: string
): boolean {
    const a = parseVersion(current);
    const b = parseVersion(latest);

    const length = Math.max(
        a.numbers.length,
        b.numbers.length
    );

    for (let i = 0; i < length; i++) {
        const currentPart = a.numbers[i] ?? 0;
        const latestPart = b.numbers[i] ?? 0;

        if (latestPart > currentPart) return true;
        if (latestPart < currentPart) return false;
    }

    if (a.suffix && !b.suffix) return true;
    if (!a.suffix && b.suffix) return false;

    return b.suffix > a.suffix;
}

export function getLatestKnownVersion(): string | null {
    return settings.store.lastKnownPublishedVersion ?? null;
}

export function getLatestKnownChangelog(): ChangelogEntry[] {
    try {
        return JSON.parse(
            settings.store.lastKnownPublishedChangelog || "[]"
        ) as ChangelogEntry[];
    } catch {
        return [];
    }
}

export function hasNewVersionAvailable(): boolean {
    const latestVersion = getLatestKnownVersion();

    if (!latestVersion) {
        return false;
    }

    return isVersionNewer(
        getCurrentVersion(),
        latestVersion
    );
}

export function getCurrentVersionEntries(): ChangelogEntry[] {
    return (
        LOCAL_VERSION.changelog.find(
            x => x.version === LOCAL_VERSION.currentVersion
        )?.entries ?? []
    );
}

/** Whether this install has something to update to: a release on main, new commits on dev, nothing elsewhere. */
export function hasUpdate(channel: ChannelInfo | null): boolean {
    if (channel?.channel === "custom") return false;
    if (channel?.channel === "dev") return channel.behind > 0;
    return hasNewVersionAvailable();
}

async function checkDevCommits(): Promise<boolean> {
    const info = await refreshChannel(true);
    if (!info?.fetched) return false;

    settings.store.lastVersionCheck = Date.now();
    if (info.behind > 0) {
        showNotification({
            title: "SoRa :: Update Available!",
            body: `${info.behind} new ${info.behind === 1 ? "commit" : "commits"} on dev`
        });
    }
    return true;
}

/** Looks for an update on this install's channel. Returns false if the update server could not be reached. */
export async function checkForUpdates(): Promise<boolean> {
    const channel = await refreshChannel();
    if (channel?.channel === "custom") return true;
    if (channel?.channel === "dev") return checkDevCommits();

    const manifest = await getLatestPublishedManifest();

    if (!manifest) {
        logger.debug("Failed to fetch latest version.");
        return false;
    }

    const latestRelease = manifest.changelog.find(
        release => release.version === manifest.currentVersion
    );

    logger.debug(`Latest version: ${manifest.currentVersion}`);
    logger.debug(`Current version: ${getCurrentVersion()}`);

    settings.store.lastKnownPublishedVersion = manifest.currentVersion;
    settings.store.lastKnownPublishedChangelog = JSON.stringify(latestRelease?.entries ?? []);
    settings.store.lastVersionCheck = Date.now();

    if (!isVersionNewer(getCurrentVersion(), manifest.currentVersion)) {
        logger.debug("Plugin is already up to date.");
        return true;
    }

    logger.warn(
        `A new version of SolRadar is available: ${manifest.currentVersion} (current: ${getCurrentVersion()})`
    );

    showNotification({
        title: "SoRa :: Update Available!",
        body: `A new version of SolRadar is available: ${manifest.currentVersion} (current: ${getCurrentVersion()})`
    });
    return true;
}

export async function ensureDailyVersionCheck(): Promise<void> {
    // Reads the branch even without a check, so the update badge knows the channel
    await refreshChannel();

    if (!settings.store.shouldCheckForUpdates) {
        logger.debug("Update checks are disabled.");
        return;
    }

    const UPDATE_CHECK_DELAY = 24 * 60 * 60 * 1000;
    const lastCheck = settings.store.lastVersionCheck ?? 0;

    if (Date.now() - lastCheck < UPDATE_CHECK_DELAY) return;

    logger.debug("Checking for updates...");
    await checkForUpdates();
}
