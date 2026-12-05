/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// `enabled` is only saved on custom sites, and missing means on
export interface ExternalSite { host: string; extraSec: number; enabled?: boolean; }

export interface ExternalSitesConfig {
    builtin: Partial<Record<"sst" | "xe33", { enabled?: boolean; extraSec?: number; }>>;
    custom: ExternalSite[];
}

export const BUILTIN_SITES: readonly { id: "sst" | "xe33"; name: string; host: string; }[] = [
    { id: "sst", name: "Sol's Stat Tracker", host: "join-guard.solsstattracker.com" },
    { id: "xe33", name: "xe33hunt", host: "xe33hunt.com" }
];

export const DEFAULT_EXTRA_SEC = 30, MAX_EXTRA_SEC = 300;

const hostPattern = (host: string) => `https?://(?:www\\.)?${host.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`;

// Takes a pasted domain or URL and returns the lowercase host without www.
export function normalizeHost(input: string): string | null {
    const host = input.trim().toLowerCase()
        .replace(/^https?:\/\//, "")
        .split(/[/?#]/)[0]
        .replace(/^www\./, "");

    if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host)) return null;
    // Roblox links have their own handling
    if (host === "roblox.com" || host.endsWith(".roblox.com")) return null;
    return host;
}

// Saved hosts end up in a regex and in adb, so anything not already normalized is ignored
const validCustom = ({ custom }: ExternalSitesConfig) => custom.filter(s => normalizeHost(s.host) === s.host);

export const clampExtraSec = (sec = DEFAULT_EXTRA_SEC) =>
    Number.isFinite(sec) ? Math.min(Math.max(sec, 0), MAX_EXTRA_SEC) : DEFAULT_EXTRA_SEC;

export function enabledSites(config: ExternalSitesConfig): ExternalSite[] {
    const { builtin } = config;
    return [
        ...BUILTIN_SITES
            .filter(({ id }) => builtin[id]?.enabled ?? true)
            .map(({ id, host }) => ({ host, extraSec: builtin[id]?.extraSec })),
        ...validCustom(config).filter(s => s.enabled !== false)
    ].map(({ host, extraSec }) => ({ host, extraSec: clampExtraSec(extraSec) }));
}

// Plain entries to save, with one site changed. Store proxies can't be saved
export function copySites(sites: ExternalSite[], host?: string, change?: Partial<ExternalSite>): ExternalSite[] {
    return sites.map(s => ({ host: s.host, extraSec: s.extraSec, enabled: s.enabled !== false, ...(s.host === host ? change : undefined) }));
}

// Every known host, enabled or not.
export function allHosts(config: ExternalSitesConfig): string[] {
    return [...BUILTIN_SITES, ...validCustom(config)].map(s => s.host);
}

// Returns the earliest link to one of the sites. `code` is the path without the leading slash.
export function matchExternalLink(text: string, sites: ExternalSite[]) {
    let best: { index: number; link: string; code: string; host: string; extraSec: number; } | null = null;

    for (const { host, extraSec } of sites) {
        // The narrow path charset matters: the URL reaches the adb device shell inside single quotes
        const match = new RegExp(`${hostPattern(host)}/([a-z0-9_-][a-z0-9_/-]*)`, "i").exec(text);
        if (match && (!best || match.index < best.index))
            best = { index: match.index, link: match[0], code: match[1], host, extraSec };
    }

    return best;
}

// Removes every URL of these hosts, query included.
export function stripExternalLinks(text: string, hosts: string[]): string {
    // The lookahead keeps look-alikes such as host.evil.net or host@evil.net
    return hosts.reduce((result, host) => result.replace(new RegExp(`${hostPattern(host)}(?![\\w.:@-])\\S*`, "gi"), " "), text);
}

export function isExternalUri(uri: string | undefined): boolean {
    return /^https?:/i.test(uri ?? "");
}
