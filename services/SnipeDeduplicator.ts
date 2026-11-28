/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Snipe } from "../models/Snipe";
import { settings } from "../settings";
import { SnipableLink } from "../types";
import { formatElapsedTime } from "../utils";
import { hasBypass } from "./scope";

/** A link seen again within this window counts as a repeat. */
const DEDUPE_WINDOW_MS = 10 * 60 * 1000;

const lastSeenLink = new Map<string, { link: string; timestamp: number; }>();

// An external code is only the path, which two sites can share
const linkKey = (link: SnipableLink) => link.type === "external" ? link.link : link.code;

export function isDuplicateLink(snipe: Snipe): boolean {
    const now = Date.now();
    const key = snipe.trigger.name;
    const last = lastSeenLink.get(key);

    const isDuplicate = !!(last && last.link === linkKey(snipe.link) && now - last.timestamp < DEDUPE_WINDOW_MS);

    if (!isDuplicate) return false;

    if (!settings.store.deduplicateLinks || hasBypass(snipe.trigger, "bypassLinkDeduplication")) {
        snipe.logInfo(`Duplicate link detected (from ${formatElapsedTime(now - last!.timestamp)} ago), but deduplication is bypassed. Executing anyways.`);
        return false;
    }

    snipe.logInfo(`Duplicate link detected (from ${formatElapsedTime(now - last!.timestamp)} ago). This snipe will be ignored`);
    snipe.markAsIgnored();

    return true;
}

/** How long ago this trigger last saw the same link, if it still counts as a repeat. Changes nothing. */
export function lastSeenAgo(triggerName: string, link: SnipableLink): number | null {
    const last = lastSeenLink.get(triggerName);
    if (!last || last.link !== linkKey(link)) return null;
    const ago = Date.now() - last.timestamp;
    return ago < DEDUPE_WINDOW_MS ? ago : null;
}

export function markAsSeen(snipe: Snipe): void {
    lastSeenLink.set(snipe.trigger.name, {
        link: linkKey(snipe.link),
        timestamp: Date.now(),
    });
}
