/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/*
 * This file contains logic derived from or inspired by the project cresqnt-sys/MultiScope.
 * Portions of the biome detection logic may include translations, adaptations,
 * reinterpretations, or reimplementations of the original Python implementation.
 *
 * Original commit hash: 94f1f06114a3e7cbff64e5fd0bf31ced99b0af79 (AGPL-3.0-or-later)
 * Source File referenced: 94f1f06114a3e7cbff64e5fd0bf31ced99b0af79/detection.py
 *
 * This derivative work is distributed under the terms of the
 * GNU Affero General Public License version 3 (AGPL-3.0).
 */

import { CspPolicies, ImageSrc } from "@main/csp";
import { DATA_DIR } from "@main/utils/constants";
import { Logger } from "@utils/Logger";
import { ChildProcessWithoutNullStreams, exec as execCb, execFile as execFileCb, spawn } from "child_process";
import { createHash } from "crypto";
import { app, BrowserWindow, dialog, IpcMainInvokeEvent, screen, shell } from "electron";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { promisify } from "util";

import { type TourAction, tourPage, type TourRead, type TourRect, type TourStep } from "./services/automation/guide/tourPage";
import type { OverlayScene } from "./services/automation/overlayScene";
import { isExternalUri } from "./services/externalLinks";
import { isRobloxPlayerExe, redactUserPath } from "./services/paths";
import { buildRecoveryScript } from "./services/recoveryScript";
import type { WebhookRequest, WebhookResult } from "./services/webhookQueue";

// The pictures in the credits
CspPolicies["avatars.githubusercontent.com"] = ImageSrc;

const logger = new Logger("SolRadar.Native");

const exec = promisify(execCb);
const execFile = promisify(execFileCb);

// --- Public types ---

export type ProcessInfo = {
    pid: number;
    name: string;
    path: string;
};

export type RawShareLink =
    | { ok: true; status: number; statusText: string; headers: Record<string, string>; body: string; updatedToken: string | null; }
    | { ok: false; status: number; error: string; };

export type ResolvedShareLink =
    | { ok: true; placeId: string; serverId: string; ownerId: string; isValid: boolean; updatedToken: string | null; }
    | { ok: false; status: number; error: string; };

/** A Roblox log file. Defined here to avoid a circular import with BiomeDetector. */
export interface LogEntry {
    path: string;
    account: string | null;
    lastModified: number;
}


// --- Webhooks ---

const WEBHOOK_TIMEOUT_MS = 30_000;

/** Posts or edits one webhook message. Never throws for an answer from Discord: the renderer needs the status and the wait time, which an error would lose on its way. */
export async function postWebhook(_: IpcMainInvokeEvent, req: WebhookRequest): Promise<WebhookResult> {
    const url = new URL(req.url);
    if (req.method === "PATCH") url.pathname = `${url.pathname.replace(/\/$/, "")}/messages/${encodeURIComponent(req.messageId ?? "")}`;
    // Makes Discord answer with the message, whose id an edit needs
    else url.searchParams.set("wait", "true");

    let body: string | FormData = req.body;
    if (req.file) {
        const [header, base64] = req.file.dataUrl.split(",");
        const type = /^data:([^;]+)/.exec(header)?.[1] ?? "image/webp";
        body = new FormData();
        body.append("payload_json", req.body);
        body.append("files[0]", new Blob([Buffer.from(base64, "base64")], { type }), req.file.name);
    }

    try {
        const res = await fetch(url, {
            method: req.method,
            headers: req.file ? undefined : { "Content-Type": "application/json" },
            body,
            signal: AbortSignal.timeout(WEBHOOK_TIMEOUT_MS),
        });
        const raw = await res.text();
        let data: any = null;
        try { data = JSON.parse(raw); } catch { }

        const seconds = (v: unknown) => v === null || v === undefined || !Number.isFinite(Number(v)) ? undefined : Math.ceil(Number(v) * 1000);
        const remaining = res.headers.get("x-ratelimit-remaining");
        return {
            ok: res.ok,
            status: res.status,
            id: res.ok && typeof data?.id === "string" ? data.id : undefined,
            code: typeof data?.code === "number" ? data.code : undefined,
            error: res.ok ? undefined : raw.slice(0, 500),
            retryAfterMs: res.status === 429 ? seconds(data?.retry_after) ?? seconds(res.headers.get("retry-after")) : undefined,
            remaining: remaining === null ? undefined : Number(remaining),
            resetAfterMs: seconds(res.headers.get("x-ratelimit-reset-after")),
        };
    } catch (err: any) {
        return { ok: false, status: 0, error: err.message };
    }
}

const SHARE_MAX_BYTES = 1_000_000;
const SHARE_HOSTS = new Set(["cdn.discordapp.com", "media.discordapp.net"]);

export async function fetchAttachmentText(_: IpcMainInvokeEvent, url: string): Promise<string> {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" || !SHARE_HOSTS.has(parsed.hostname)) throw new Error("Blocked attachment host");

    const res = await fetch(parsed, { redirect: "error" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    if (Number(res.headers.get("content-length")) > SHARE_MAX_BYTES) throw new Error("Attachment too large");

    const body = Buffer.from(await res.arrayBuffer());
    if (body.length > SHARE_MAX_BYTES) throw new Error("Attachment too large");
    return body.toString("utf8");
}

// --- Roblox: open URI ---

export type LaunchMethod = "direct" | "shell";
export type OpenUriResult = { method: LaunchMethod; fallbackReason?: string; exe?: string; };

/** The program Windows runs for a scheme, and where that came from. */
export interface LaunchHandler {
    scheme: string;
    exe: string;
    args: string[];
    /** The command line as stored in the registry */
    command: string;
    /** Registry key the command was read from */
    key: string;
    /** Set when the user picked an app for this scheme in Windows ("Open with" / Default apps) */
    userChoice?: string;
    /** Set when this scheme had no command and another Roblox scheme's handler is used */
    borrowedFrom?: string;
}

export interface LaunchHandlerReport {
    scheme: string;
    handler: LaunchHandler | null;
    /** Every registry key looked at, in order, with what was found */
    tried: { key: string; result: string; }[];
}

// The protocol handler per scheme. The exe path changes on every Roblox update,
// so it is dropped when the exe is gone or a spawn fails.
const handlerCache = new Map<string, LaunchHandler>();
const DIRECT_SCHEMES = new Set(["roblox", "roblox-player"]);

/** Splits a Windows command line into arguments, keeping quoted parts together. */
function splitCommandLine(cmd: string): string[] {
    const out: string[] = [];
    const re = /"([^"]*)"|(\S+)/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(cmd))) out.push(m[1] ?? m[2]);
    return out;
}

async function regValue(key: string, name?: string): Promise<string | null> {
    try {
        const { stdout } = await execFile("reg", ["query", key, ...(name ? ["/v", name] : ["/ve"])], { windowsHide: true, timeout: 3000 });
        // Line looks like: "    (Default)    REG_SZ    "C:\...\RobloxPlayerBeta.exe" %1" (label is localized)
        return stdout.match(/REG_(?:EXPAND_)?SZ\s+(.+?)\s*$/m)?.[1] ?? null;
    } catch {
        return null;
    }
}

/**
 * Finds the program Windows opens a scheme with, the way the shell does:
 * the user's choice (UserChoice ProgId) first, then the per-user and machine-wide classes.
 * "roblox" falls back to "roblox-player": some installs register only that one, with the same exe.
 */
async function resolveHandler(scheme: string, tried: LaunchHandlerReport["tried"] = []): Promise<LaunchHandler | null> {
    const choiceKey = `HKCU\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\${scheme}\\UserChoice`;
    const userChoice = await regValue(choiceKey, "ProgId") ?? undefined;
    tried.push({ key: choiceKey, result: userChoice ? `ProgId ${userChoice}` : "none" });

    const progId = userChoice ?? scheme;
    for (const root of ["HKCU", "HKLM"]) {
        const key = `${root}\\Software\\Classes\\${progId}\\shell\\open\\command`;
        const command = await regValue(key);
        if (!command) { tried.push({ key, result: "missing" }); continue; }
        const expanded = command.replace(/%([^%\d][^%]*)%/g, (all, name) => process.env[name] ?? all);
        const [exe, ...args] = splitCommandLine(expanded);
        if (!exe || !fs.existsSync(exe)) { tried.push({ key, result: `exe not found: ${exe ?? "(empty)"}` }); continue; }
        tried.push({ key, result: `ok: ${exe}` });
        return { scheme, exe, args, command, key, userChoice };
    }

    if (scheme === "roblox") {
        const other = await resolveHandler("roblox-player", tried);
        if (other) return { ...other, scheme, borrowedFrom: "roblox-player" };
    }
    return null;
}

async function getHandler(scheme: string): Promise<LaunchHandler | null> {
    const cached = handlerCache.get(scheme);
    if (cached && fs.existsSync(cached.exe)) return cached;
    handlerCache.delete(scheme);
    const fresh = await resolveHandler(scheme);
    if (fresh) handlerCache.set(scheme, fresh);
    return fresh;
}

/** Reads the Roblox protocol handler ahead of time, so the first snipe does not pay for it. */
export async function warmLaunchHandler(_: IpcMainInvokeEvent): Promise<string | null> {
    if (process.platform !== "win32") return null;
    const handler = await getHandler("roblox");
    await getHandler("roblox-player");
    return handler?.exe ?? null;
}

/** Reads the handlers again, without the cache, and says where each one came from. For debugging. */
export async function describeLaunchHandlers(_: IpcMainInvokeEvent): Promise<LaunchHandlerReport[]> {
    if (process.platform !== "win32") return [];
    const out: LaunchHandlerReport[] = [];
    for (const scheme of DIRECT_SCHEMES) {
        const tried: LaunchHandlerReport["tried"] = [];
        out.push({ scheme, handler: await resolveHandler(scheme, tried), tried });
    }
    return out;
}

/** The program shown in Settings: the one Windows uses, or a file the user picked. */
export interface LaunchProgram {
    source: "windows" | "custom";
    exe: string | null;
    /** The path with the Windows user folder replaced, for showing on screen */
    display: string | null;
    found: boolean;
    /** The exe is not Roblox's own player (another launcher) */
    otherLauncher: boolean;
}

/** What Direct launch runs: customExe when set, otherwise the program Windows opens Roblox links with. */
export async function getLaunchProgram(_: IpcMainInvokeEvent, customExe?: string): Promise<LaunchProgram> {
    const exe = customExe || (process.platform === "win32" ? (await resolveHandler("roblox"))?.exe : undefined) || null;
    const found = !!exe && fs.existsSync(exe);
    return {
        source: customExe ? "custom" : "windows",
        exe,
        display: exe && redactUserPath(exe),
        found,
        otherLauncher: found && !isRobloxPlayerExe(exe!),
    };
}

/** Opens Windows' file picker for an exe. Resolves with the path, or null when cancelled. */
export async function pickLaunchExe(event: IpcMainInvokeEvent, startIn?: string): Promise<string | null> {
    const win = BrowserWindow.fromWebContents(event.sender);
    const options: Electron.OpenDialogOptions = {
        title: "Choose the Roblox program",
        defaultPath: startIn,
        properties: ["openFile"],
        filters: [{ name: "Programs", extensions: ["exe"] }],
    };
    const res = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
    return res.canceled ? null : res.filePaths[0] ?? null;
}

/** Starts an exe detached, without cmd.exe. Resolves as soon as the process exists. */
function spawnDetached(exe: string, args: string[], hide = false): Promise<void> {
    return new Promise((resolve, reject) => {
        // No windowsHide by default: for a GUI app it would start the Roblox window hidden
        const child = spawn(exe, args, { detached: true, stdio: "ignore", cwd: path.dirname(exe), windowsHide: hide });
        child.once("spawn", () => { child.unref(); resolve(); });
        child.once("error", reject);
    });
}

/**
 * Starts the protocol handler exe directly, without cmd.exe and without ShellExecute.
 * Resolves with the exe as soon as the process exists. The child is detached so it outlives Discord.
 */
async function spawnHandler(uri: string): Promise<string> {
    const scheme = uri.slice(0, uri.indexOf(":")).toLowerCase();
    const handler = await getHandler(scheme);
    if (!handler) throw new Error(`No handler found for ${scheme}:`);

    const { exe, args: rest } = handler;
    let usedUri = false;
    const args = rest.map(a => {
        if (!a.includes("%1")) return a;
        usedUri = true;
        return a.replace("%1", uri);
    });
    if (!usedUri) args.push(uri);

    try {
        await spawnDetached(exe, args);
    } catch (err) {
        handlerCache.delete(scheme);
        throw err;
    }
    // Re-read the registry off the hot path: after an update the old exe can linger
    setTimeout(() => {
        resolveHandler(scheme).then(h => { if (h) handlerCache.set(scheme, h); }).catch(() => { });
    }, 10_000);
    return exe;
}

/**
 * Opens a `roblox://` or `roblox-player:` deeplink, or an external http(s) link. Windows only.
 * "direct" starts customExe, or the registered handler exe, itself; "shell" uses `start ""` (cmd.exe + ShellExecute).
 * http(s) links always open in the browser through Electron, with no shell command. "direct" falls back to the shell on failure.
 */
export async function openUri(_: IpcMainInvokeEvent, uri: string, method: LaunchMethod = "shell", customExe?: string): Promise<OpenUriResult> {
    if (process.platform !== "win32") {
        throw new Error("openUri only works on Windows.");
    }
    if (!uri || typeof uri !== "string") {
        throw new Error("Invalid argument: uri must be a non-empty string.");
    }
    if (isExternalUri(uri)) {
        await shell.openExternal(uri);
        return { method: "shell" };
    }

    let fallbackReason: string | undefined;
    const scheme = uri.slice(0, Math.max(0, uri.indexOf(":"))).toLowerCase();
    if (method === "direct") {
        if (DIRECT_SCHEMES.has(scheme)) {
            try {
                if (customExe) {
                    if (!fs.existsSync(customExe)) throw new Error("the file picked in Settings doesn't exist");
                    await spawnDetached(customExe, [uri]);
                    return { method: "direct", exe: customExe };
                }
                return { method: "direct", exe: await spawnHandler(uri) };
            } catch (err) {
                fallbackReason = (err as Error).message;
                logger.warn(`Direct launch failed, using the shell: ${fallbackReason}`);
            }
        } else {
            fallbackReason = `scheme "${scheme}" is not a Roblox deeplink`;
        }
    }

    try {
        // The URI goes into a shell command, so only pass URIs built by the plugin.
        await exec(`start "" "${uri}"`);
        return { method: "shell", fallbackReason };
    } catch (error) {
        throw new Error(`Failed to open URI "${uri}": ${(error as Error).message}`);
    }
}

// --- Roblox: join timeline from the logs ---

export type RobloxStageName =
    | "processStart" | "helperStart" | "deeplink" | "linkResolved" | "dmReady" | "serverAssigned" | "connected" | "snapshot";

export type RobloxJoinTimeline = {
    ok: true;
    file: string;
    /** warm: an open Roblox took the link (homepage). cold: a new Roblox started. */
    mode: "warm" | "cold";
    /** Time the helper Roblox process spent before handing the link over (warm only). */
    forwarderMs: number | null;
    stages: Partial<Record<RobloxStageName, number>>;
    /** HTTP requests that took 1s or more between the link and the connection. */
    slowHttp: { at: number; ms: number; url: string; }[];
} | { ok: false; error: string; };

const STAGE_PATTERNS: [RobloxStageName, RegExp][] = [
    ["linkResolved", /\[FLog::SingleSurfaceApp\] launchUGCGame: /],
    ["dmReady", /UgcExperienceController: join: initialized dm/],
    ["serverAssigned", /\[FLog::Output\] ! Joining game/],
    ["connected", /Connection accepted from/],
    ["snapshot", /Join snapshot timer/],
];
const TS_RE = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z)/;
const lineTime = (line: string) => {
    const m = line.match(TS_RE);
    return m ? Date.parse(m[1]) : NaN;
};

/**
 * The short-lived helper Roblox that only passes the link to an open Roblox.
 * `start` is when its own clock started (its first log line minus the elapsed time on that line).
 * Anything between the launch and `start` happens before Roblox's code logs anything.
 */
function parseHelper(content: string, birthtimeMs: number): { start: number; sent: number; } | null {
    if (!content.includes("NoReload Detector: Deeplinking NoReload")) return null;
    const lines = content.split(/\r?\n/);
    const first = lines.find(l => TS_RE.test(l));
    const sentLine = lines.find(l => l.includes("NoReload Detector: Deeplinking NoReload"));
    if (!first || !sentLine || !(birthtimeMs > 0)) return null;
    const offset = birthtimeMs - lineTime(first);
    const elapsed = Number(first.split(",")[1]);
    if (!Number.isFinite(elapsed)) return null;
    return { start: Math.round(birthtimeMs - elapsed * 1000), sent: Math.round(lineTime(sentLine) + offset) };
}

/**
 * Roblox writes its log times as "process start, cut to the whole second, plus elapsed time",
 * so a whole log can be off by up to a second. The file is created when the first line is
 * written, so `birthtimeMs - first line time` gives that log's offset (checked: it matches
 * `mtime - last line time` within ~10ms).
 */
function parseTimeline(file: string, content: string, launchedAt: number, windowMs: number, birthtimeMs: number): RobloxJoinTimeline | null {
    // The short-lived helper process that only hands the link to an open Roblox
    if (content.includes("NoReload Detector: Deeplinking NoReload") || content.includes("NoReload Detector: App NoReload")) return null;

    const lines = content.split(/\r?\n/);
    const rawFirst = lines.map(lineTime).find(t => !Number.isNaN(t));
    if (rawFirst === undefined) return null;
    const offset = birthtimeMs > 0 && Math.abs(birthtimeMs - rawFirst) < 2_000 ? Math.round(birthtimeMs - rawFirst) : 0;
    const at = (line: string) => lineTime(line) + offset;
    const firstTs = rawFirst + offset;

    let start = -1;
    let mode: "warm" | "cold" = "warm";
    let forwarderMs: number | null = null;
    const stages: Partial<Record<RobloxStageName, number>> = {};

    // Cold: the log itself was started by this launch
    if (firstTs >= launchedAt - 300 && firstTs <= launchedAt + windowMs) {
        mode = "cold";
        stages.processStart = firstTs;
        start = 0;
    } else {
        for (let i = 0; i < lines.length; i++) {
            const l = lines[i];
            if (!l.includes("App NoReload receiving deeplink")) continue;
            const t = at(l);
            if (t < launchedAt - 300 || t > launchedAt + windowMs) continue;
            stages.deeplink = t;
            const adj = lines[i - 1]?.match(/remote warm start adjustment: (\d+)/);
            if (adj) forwarderMs = Number(adj[1]);
            start = i + 1;
            break;
        }
    }
    if (start < 0) return null;

    const slowHttp: { at: number; ms: number; url: string; }[] = [];
    // Stop at the next deeplink: a later join belongs to another snipe
    for (let i = start; i < lines.length; i++) {
        const l = lines[i];
        if (i > start && l.includes("App NoReload receiving deeplink")) break;
        for (const [name, re] of STAGE_PATTERNS) {
            if (stages[name] === undefined && re.test(l)) stages[name] = at(l);
        }
        const http = l.match(/HttpResponse\(.*?time:([\d.]+)ms.*?url:\{ "([^"]+)"/);
        if (http && Number(http[1]) >= 1000) slowHttp.push({ at: at(l), ms: Number(http[1]), url: http[2] });
        if (stages.snapshot !== undefined) break;
    }

    return { ok: true, file: path.basename(file), mode, forwarderMs, stages, slowHttp };
}

/**
 * Finds what Roblox logged after a launch at `launchedAt` (epoch ms): when it got the link,
 * resolved it, got a server and connected. Reads the logs written since then.
 */
export async function getRobloxJoinTimeline(_: IpcMainInvokeEvent, launchedAt: number, windowMs = 15_000): Promise<RobloxJoinTimeline> {
    try {
        const names = await fs.promises.readdir(ROBLOX_LOGS_DIR);
        const files: { file: string; mtime: number; birth: number; }[] = [];
        for (const n of names) {
            if (!/_Player_.*_last\.log$/.test(n) || n.includes("CrashHandler")) continue;
            const full = path.join(ROBLOX_LOGS_DIR, n);
            try {
                const st = await fs.promises.stat(full);
                if (st.mtimeMs >= launchedAt) files.push({ file: full, mtime: st.mtimeMs, birth: st.birthtimeMs });
            } catch { }
        }
        // Oldest first: the log that took the link was written before later ones
        files.sort((a, b) => a.mtime - b.mtime);
        const helpers: { start: number; sent: number; }[] = [];
        let result: RobloxJoinTimeline | null = null;
        for (const { file, birth } of files) {
            const content = await fs.promises.readFile(file, "utf8");
            const helper = parseHelper(content, birth);
            if (helper) { helpers.push(helper); continue; }
            result ??= parseTimeline(file, content, launchedAt, windowMs, birth);
        }
        if (result?.ok && result.stages.deeplink !== undefined) {
            // The helper that sent this link: its send time matches the receive time
            const got = result.stages.deeplink;
            const helper = helpers
                .filter(h => Math.abs(h.sent - got) < 150)
                .sort((a, b) => Math.abs(a.sent - got) - Math.abs(b.sent - got))[0];
            if (helper) result.stages.helperStart = helper.start;
        }
        if (result) return result;
        return { ok: false, error: "No Roblox log has this launch. Logs may have been deleted, or Roblox did not get the link." };
    } catch (err) {
        return { ok: false, error: (err as Error).message };
    }
}


// --- Roblox: resolve share link ---

const RESOLVE_URL = "https://apis.roblox.com/sharelinks/v1/resolve-link";

/**
 * Sends the two requests Roblox needs to resolve a share code: the first only fetches a CSRF token
 * (it always answers 403), the second resolves the link. `resolveRes` is null when no CSRF token came back.
 */
async function requestShareLink(token: string, shareCode: string) {
    const headers = (csrf?: string) => ({
        "Cookie": `.ROBLOSECURITY=${token}`,
        "Content-Type": "application/json",
        ...(csrf ? { "X-CSRF-TOKEN": csrf } : {}),
    });

    function extractUpdatedToken(response: Response): string | null {
        const setCookies = response.headers.getSetCookie?.() ??
            [response.headers.get("set-cookie")].filter(Boolean) as string[];

        for (const cookie of setCookies) {
            const match = cookie.match(/\.ROBLOSECURITY=([^;]+)/);
            if (match && match[1] !== token) return match[1];
        }
        return null;
    }

    const csrfRes = await fetch(RESOLVE_URL, { method: "POST", headers: headers() });
    const csrf = csrfRes.headers.get("x-csrf-token");
    if (!csrf) return { csrfRes, resolveRes: null, updatedToken: null };

    const resolveRes = await fetch(RESOLVE_URL, {
        method: "POST",
        headers: headers(csrf),
        body: JSON.stringify({ linkId: shareCode, linkType: "Server" }),
    });
    return { csrfRes, resolveRes, updatedToken: extractUpdatedToken(resolveRes) ?? extractUpdatedToken(csrfRes) };
}

/** Resolves a Roblox share code to its placeId and serverId. */
export async function resolveShareLink(
    _: IpcMainInvokeEvent,
    token: string,
    shareCode: string
): Promise<ResolvedShareLink> {
    try {
        const { csrfRes, resolveRes, updatedToken } = await requestShareLink(token, shareCode);
        if (!resolveRes) {
            return { ok: false, status: csrfRes.status, error: "CSRF token not returned by server." };
        }

        if (!resolveRes.ok) {
            return { ok: false, status: resolveRes.status, error: `Resolve request failed with HTTP ${resolveRes.status}.` };
        }

        const data = await resolveRes.json().catch(() => null);
        if (!data || typeof data !== "object") {
            return { ok: false, status: resolveRes.status, error: "Invalid JSON in resolve response." };
        }

        // The field location changed between Roblox API versions, so try both
        const placeId: string | undefined =
            data?.privateServerInviteData?.placeId?.toString() ??
            data?.placeId?.toString();
        logger.debug(`[${shareCode}] Place ID: ${placeId}`);

        const serverId: string | undefined =
            data?.privateServerInviteData?.instanceId ??
            data?.instanceId ??
            data?.privateServerInviteData?.privateServerId;
        logger.debug(`[${shareCode}] Server ID: ${serverId}`);

        const ownerId: string | undefined = data?.privateServerInviteData?.ownerUserId?.toString();
        logger.debug(`[${shareCode}] Owner ID: ${ownerId}`);

        const isValid: boolean | undefined = data?.privateServerInviteData?.status === "Valid";
        logger.debug(`[${shareCode}] Valid: ${isValid}`);

        if (!placeId || !serverId || !ownerId || !isValid) {
            return { ok: false, status: resolveRes.status, error: `placeId: ${placeId}, serverId: ${serverId}, ownerId: ${ownerId}, isValid: ${isValid} | Unexpected response shape: ${JSON.stringify(data)}` };
        }

        return { ok: true, placeId, serverId, ownerId, isValid, updatedToken };

    } catch (error) {
        return { ok: false, status: -1, error: (error as Error).message };
    }
}

/** The untouched answer to the resolve request, for the debug window. Cookie values are hidden, except a rotated token, which the caller saves. */
export async function resolveShareLinkRaw(
    _: IpcMainInvokeEvent,
    token: string,
    shareCode: string
): Promise<RawShareLink> {
    try {
        const { csrfRes, resolveRes, updatedToken } = await requestShareLink(token, shareCode);
        if (!resolveRes) return { ok: false, status: csrfRes.status, error: "CSRF token not returned by server." };

        const headers: Record<string, string> = {};
        resolveRes.headers.forEach((value, key) => {
            headers[key] = key === "set-cookie" ? value.replace(/(\.ROBLOSECURITY=)[^;]+/g, "$1<hidden>") : value;
        });
        return { ok: true, status: resolveRes.status, statusText: resolveRes.statusText, headers, body: await resolveRes.text(), updatedToken };
    } catch (error) {
        return { ok: false, status: -1, error: (error as Error).message };
    }
}

// --- Processes ---

type ProcessLookupTarget =
    | { type: "tasklist"; processName: string; }
    | { type: "wmic"; processName: string; }
    | { type: "windowtitle"; windowTitle: string; };

export async function getProcess(
    _: IpcMainInvokeEvent,
    target: ProcessLookupTarget
): Promise<ProcessInfo[]> {
    if (process.platform !== "win32") {
        throw new Error("getProcess only works on Windows.");
    }

    if (target.type === "windowtitle") {
        const { windowTitle } = target;
        if (!windowTitle || typeof windowTitle !== "string") {
            throw new Error("Invalid argument: windowTitle must be a non-empty string.");
        }
        // Match by window title for script macros (e.g. AutoHotkey) that share one interpreter process.
        const { stdout } = await exec(
            `tasklist /FI "WINDOWTITLE eq ${windowTitle}" /FO CSV /NH`
        );
        return stdout.trim().split(/\r?\n/).filter(Boolean).map(line => {
            const [name, pid] = line.split(/","/).map(s => s.replace(/"/g, "").trim());
            return { pid: Number(pid), name, path: "" };
        });
    }

    const { type, processName } = target;
    if (!processName || typeof processName !== "string") {
        throw new Error("Invalid argument: processName must be a non-empty string.");
    }

    if (type === "tasklist") {
        const { stdout } = await exec(
            `tasklist /FI "IMAGENAME eq ${processName}" /FO CSV /NH`
        );
        return stdout.trim().split(/\r?\n/).filter(Boolean).map(line => {
            const [name, pid] = line.split(/","/).map(s => s.replace(/"/g, "").trim());
            return { pid: Number(pid), name, path: "" };
        });
    }

    if (type === "wmic") {
        const { stdout } = await exec(
            `wmic process where "name='${processName}'" get ProcessId,ExecutablePath /FORMAT:CSV`
        );
        return stdout.trim().split(/\r?\n/).slice(2).flatMap(line => {
            if (!line.trim()) return [];
            const parts = line.split(",");
            const pid = Number(parts[2]);
            if (!pid) return [];
            return [{ pid, name: processName, path: parts[1] ?? "" }];
        });
    }

    throw new Error(`Unknown process lookup type: ${type}`);
}

export async function killProcess(
    _: IpcMainInvokeEvent,
    target: { pid: number; } | { pname: string; } | { windowTitle: string; }
): Promise<{ ok: boolean; error?: string; }> {
    if (process.platform !== "win32") return { ok: false, error: "Windows only." };

    const command = "pid" in target
        ? `taskkill /PID ${target.pid} /F`
        : "pname" in target
            ? `taskkill /IM "${target.pname}" /F`
            // /FI alone selects and kills every process matching the filter
            : `taskkill /FI "WINDOWTITLE eq ${target.windowTitle}" /F`;

    try {
        await exec(command);
        return { ok: true };
    } catch (err) {
        return { ok: false, error: (err as Error).message };
    }
}

export async function gracefullyKillProcess(
    _: IpcMainInvokeEvent,
    target: { pid: number } | { pname: string },
    timeoutMs: number = 3000
): Promise<void> {
    if (process.platform !== "win32") return;

    const softCommand = "pid" in target
        ? `taskkill /PID ${target.pid}`
        : `taskkill /IM "${target.pname}"`;

    const hardCommand = "pid" in target
        ? `taskkill /PID ${target.pid} /F`
        : `taskkill /IM "${target.pname}" /F`;

    try {
        await exec(softCommand);
    } catch {
        return; // already gone
    }

    await new Promise(resolve => setTimeout(resolve, timeoutMs));

    // Force-kill if it is still alive
    try {
        const checkCommand = "pid" in target
            ? `tasklist /FI "PID eq ${target.pid}" /NH`
            : `tasklist /FI "IMAGENAME eq ${(target as { pname: string }).pname}" /NH`;

        const { stdout } = await exec(checkCommand);
        const isAlive = stdout.trim().length > 0 && !stdout.includes("No tasks");

        if (isAlive) {
            await exec(hardCommand).catch(() => { });
        }
    } catch { } // tasklist fails when the process is already gone
}

export async function closeRobloxOnEmulator(
    _: IpcMainInvokeEvent,
    adbPath: string,
    deviceSerial: string,
    packageName: string = "com.roblox.client"
): Promise<{ ok: boolean; error?: string }> {
    if (process.platform !== "win32") {
        return { ok: false, error: "Windows only." };
    }

    if (!adbPath || !fs.existsSync(adbPath)) {
        return { ok: false, error: `adb.exe not found at: ${adbPath}` };
    }

    try {
        // These values come from settings and go straight into a shell command
        await exec(`"${adbPath}" -s ${deviceSerial} shell am force-stop ${packageName}`);
        return { ok: true };
    } catch (err: any) {
        return { ok: false, error: err.message };
    }
}

export async function emulatorOpenUri(
    _: IpcMainInvokeEvent,
    adbPath: string,
    deviceSerial: string,
    uri: string
): Promise<{ ok: boolean; error?: string }> {
    if (process.platform !== "win32") {
        return { ok: false, error: "Windows only." };
    }

    if (!adbPath || !fs.existsSync(adbPath)) {
        return { ok: false, error: `adb.exe not found at: ${adbPath}` };
    }

    try {
        // The URI runs in the device shell, so only pass URIs built by the plugin
        const proc = spawn(adbPath, [
            "-s", deviceSerial,
            "shell",
            "am", "start",
            "-a", "android.intent.action.VIEW",
            "-d", `'${uri}'`,
            "com.roblox.client"
        ], {
            shell: false
        });

        return await new Promise(resolve => {
            proc.on("exit", code => {
                if (code === 0) resolve({ ok: true });
                else resolve({ ok: false, error: `Exit code ${code}` });
            });

            proc.on("error", err => {
                resolve({ ok: false, error: err.message });
            });
        });

    } catch (err: any) {
        return { ok: false, error: err.message };
    }
}

export async function emulatorTap(
    _: IpcMainInvokeEvent,
    adbPath: string,
    deviceSerial: string,
    x: number,
    y: number
): Promise<{ ok: boolean; error?: string }> {
    if (process.platform !== "win32") {
        return { ok: false, error: "Windows only." };
    }

    if (!adbPath || !fs.existsSync(adbPath)) {
        return { ok: false, error: `adb.exe not found at: ${adbPath}` };
    }

    try {
        await execFile(adbPath, ["-s", deviceSerial, "shell", "input", "tap", String(Math.round(x)), String(Math.round(y))], { timeout: 10000 });
        return { ok: true };
    } catch (err: any) {
        return { ok: false, error: err.message };
    }
}

let cancelCapture: (() => void) | null = null;

/** Stops a running captureEmulatorTap, which then answers with an error. */
export async function cancelEmulatorCapture(): Promise<void> {
    cancelCapture?.();
}

/** Waits for one click on the emulator and returns where it was released. The raw coordinates match the screen when it is not rotated. */
export async function captureEmulatorTap(
    _: IpcMainInvokeEvent,
    adbPath: string,
    deviceSerial: string,
    timeoutMs = 30000
): Promise<{ ok: true; x: number; y: number; } | { ok: false; error: string; }> {
    if (process.platform !== "win32") {
        return { ok: false, error: "Windows only." };
    }

    if (!adbPath || !fs.existsSync(adbPath)) {
        return { ok: false, error: `adb.exe not found at: ${adbPath}` };
    }

    // -tt forces a terminal: without it getevent buffers its output in 4 KB blocks and a single click never shows up
    cancelCapture?.();
    const proc = spawn(adbPath, ["-s", deviceSerial, "shell", "-tt", "getevent", "-l"], { shell: false });

    return await new Promise(resolve => {
        let x: number | null = null;
        let y: number | null = null;
        let buffer = "";
        let done = false;

        const finish = (result: { ok: true; x: number; y: number; } | { ok: false; error: string; }) => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            cancelCapture = null;
            proc.kill();
            resolve(result);
        };

        cancelCapture = () => finish({ ok: false, error: "Cancelled." });

        const timer = setTimeout(() => finish({ ok: false, error: "No tap detected in time." }), timeoutMs);

        proc.stdout.on("data", (chunk: Buffer) => {
            buffer += chunk.toString();
            const lines = buffer.split(/\r?\n/);
            buffer = lines.pop() ?? "";

            for (const line of lines) {
                // LDPlayer sends the mouse as REL_X/REL_Y holding absolute screen positions; real touch devices use ABS_MT_POSITION
                const m = line.match(/(ABS_MT_POSITION_[XY]|REL_[XY]|BTN_TOUCH|BTN_MOUSE)\s+(\S+)/);
                if (!m) continue;

                if (m[1].endsWith("_X")) x = parseInt(m[2], 16);
                else if (m[1].endsWith("_Y")) y = parseInt(m[2], 16);
                else if (m[2] === "UP" && x !== null && y !== null) finish({ ok: true, x, y });
            }
        });

        proc.on("error", err => finish({ ok: false, error: err.message }));
        proc.on("exit", code => finish({ ok: false, error: `getevent exited with code ${code}` }));
    });
}

/** Last resort: drops any capture, stops the window input helper, the adb server and every adb.exe, so nothing keeps clicking. */
export async function forceKillAdb(
    _: IpcMainInvokeEvent,
    adbPath: string
): Promise<{ ok: boolean; error?: string }> {
    if (process.platform !== "win32") {
        return { ok: false, error: "Windows only." };
    }

    cancelCapture?.();
    stopInputHost("Force killed.");

    if (adbPath && fs.existsSync(adbPath)) {
        await execFile(adbPath, ["kill-server"], { timeout: 5000 }).catch(() => { });
    }

    try {
        await exec("taskkill /F /T /IM adb.exe");
    } catch (err: any) {
        // taskkill exits with 128 when there is no adb.exe left, which is what we want
        if (err.code !== 128) return { ok: false, error: err.message };
    }
    return { ok: true };
}

// --- Roblox on this PC: window input ---

const encodePs = (script: string) => Buffer.from(script, "utf16le").toString("base64");

export type RobloxProcess = { pid: number; commandLine: string; startedAt: number; };

/** Every RobloxPlayerBeta.exe with the command line it was started with. */
export async function findRobloxProcesses(): Promise<{ ok: true; processes: RobloxProcess[]; } | { ok: false; error: string; }> {
    if (process.platform !== "win32") return { ok: false, error: "Windows only." };

    const script = "Get-CimInstance Win32_Process -Filter \"Name='RobloxPlayerBeta.exe'\" | ForEach-Object { [pscustomobject]@{ pid = $_.ProcessId; commandLine = $_.CommandLine; startedAt = ([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds() } } | ConvertTo-Json -Compress";
    try {
        const { stdout } = await execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", encodePs(script)], { timeout: 15000 });
        const text = stdout.trim();
        if (!text) return { ok: true, processes: [] };
        const parsed = JSON.parse(text);
        const list: RobloxProcess[] = (Array.isArray(parsed) ? parsed : [parsed]).map(p => ({ pid: p.pid, commandLine: p.commandLine ?? "", startedAt: p.startedAt }));
        return { ok: true, processes: list };
    } catch (err: any) {
        return { ok: false, error: err.message };
    }
}

/** A rectangle in percent of the Roblox client area. */
export type Area = { x: number; y: number; w: number; h: number; };
/** A point in percent of the Roblox client area. */
export type Spot = { x: number; y: number; };
/** Equal cells in a row: the first cell starts at `first` and each next one is `pitchX` further (negative goes left). */
export type Grid = { first: Spot; pitchX: number; cells: number; };

/** How an area is prepared before OCR: `invert` makes light text dark, `stretch` also spreads the area's own brightness range. */
export type OcrVariant = { prep: "none" | "invert" | "stretch"; scale: number; };

export type WinInputCommand =
    | { op: "reset" | "disarm" | "idleInfo"; }
    // Real input does not count for `graceMs`
    | { op: "arm"; graceMs?: number; }
    // byUser: the player started this themselves (the guided setup), so a mouse they moved earlier does not refuse it
    | { op: "info" | "focus" | "maximize"; pid: number; runId?: number; byUser?: true; }
    | { op: "click"; pid: number; fx: number; fy: number; runId?: number; byUser?: true; }
    | { op: "capture"; pid: number; timeoutMs: number; }
    | { op: "key"; pid: number; vk: number; runId?: number; }
    | { op: "type"; pid: number; text: string; clear: boolean; enter: boolean; runId?: number; }
    // `look`: only looks, so it is allowed while you use the PC. Never with `park`.
    | { op: "snapshot"; pid: number; save?: boolean; park?: Spot; look?: true; runId?: number; }
    | { op: "pixel"; at: Spot; runId?: number; }
    // `scale` resizes the picture first, 1 when unset. Returns the loaded size.
    | { op: "loadTemplate"; templateId: string; png: string; scale?: number; runId?: number; }
    | { op: "findImage"; templateId: string; area: Area; grid?: Grid; runId?: number; }
    | { op: "frameDiff"; area: Area; since: number; bright?: boolean; runId?: number; }
    | { op: "keepFrame"; runId?: number; }
    | { op: "readText"; areas: Area[]; variants: OcrVariant[]; runId?: number; }
    // Encodes the frame of the last snapshot, scaled to width `w`, as a JPEG. Only reads memory.
    | { op: "frameJpeg"; w: number; q: number; runId?: number; }
    // The whole monitor Roblox is on, scaled to width `w`, as a JPEG. Only looks, and keeps the last snapshot.
    | { op: "screenJpeg"; pid: number; w: number; q: number; runId?: number; }
    | { op: "ocrStatus"; }
    // Makes the overlay window take every click, for edit mode. Only touches that window.
    | { op: "overlayCatch"; hwnd: string; }
    // Looks for a Roblox purchase window without latching. For the check button.
    | { op: "purchaseCheck"; pid: number; runId?: number; };

let inputHost: ChildProcessWithoutNullStreams | null = null;
let hostReady: Promise<void> | null = null;
let hostWaiter: { resolve: (line: string) => void; reject: (err: Error) => void; } | null = null;
let hostQueue: Promise<unknown> = Promise.resolve();
// The run whose commands may reach the helper, 0 for none. Set outside hostQueue so a stop also covers commands already queued.
let currentRunId = 0;

export async function setAutomationRun(_: IpcMainInvokeEvent, runId: number): Promise<void> {
    currentRunId = runId;
}

/** Stops the PowerShell that sends the clicks, so nothing keeps clicking. Whatever waits on it fails with `reason`. */
function stopInputHost(reason: string) {
    inputHost?.kill();
    inputHost = null;
    hostReady = null;
    hostWaiter?.reject(new Error(reason));
    hostWaiter = null;
}

// The script is far over the 32767 character command line limit, so it runs from a file. The BOM makes PowerShell 5.1 read it as UTF-8.
function writeInputHostScript(): string {
    const hash = createHash("sha1").update(INPUT_HOST_SCRIPT).digest("hex").slice(0, 10);
    const file = path.join(os.tmpdir(), `solsradar-input-host-${hash}.ps1`);
    if (!fs.existsSync(file)) {
        // Renamed into place, so a half-written file is never reused
        const partial = `${file}.${process.pid}.tmp`;
        fs.writeFileSync(partial, "\uFEFF" + INPUT_HOST_SCRIPT, "utf8");
        fs.renameSync(partial, file);
    }
    return file;
}

function ensureInputHost(): Promise<void> {
    if (hostReady) return hostReady;

    // A new helper starts unarmed, so the run that was going must not reach it
    currentRunId = 0;
    const host = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", writeInputHostScript()], { shell: false });
    inputHost = host;

    hostReady = new Promise<void>((resolve, reject) => {
        let buffer = "";
        let stderr = "";
        host.stderr.on("data", (d: Buffer) => { stderr += d.toString(); });
        // A character can be split across two chunks, so the stream decodes them
        host.stdout.setEncoding("utf8");
        host.stdout.on("data", (chunk: string) => {
            buffer += chunk;
            const lines = buffer.split(/\r?\n/);
            buffer = lines.pop() ?? "";
            for (const line of lines) {
                if (line === "ready") resolve();
                else if (line.trim()) hostWaiter?.resolve(line);
            }
        });
        host.on("exit", () => {
            if (inputHost === host) stopInputHost("The input helper stopped.");
            reject(new Error(stderr.trim().slice(0, 300) || "The input helper stopped."));
        });
        host.on("error", err => reject(err));
    });
    hostReady.catch(() => { });
    return hostReady;
}

/** Looks at, focuses, maximizes or clicks the Roblox window of a process, or waits for the user to click it. Runs one at a time. */
export async function winInput(_: IpcMainInvokeEvent, cmd: WinInputCommand): Promise<any> {
    return queueInput(cmd, false);
}

// These never touch the game, so they may run while the points are edited on screen
const LOOK_ONLY_OPS = new Set<WinInputCommand["op"]>(["info", "idleInfo", "ocrStatus", "purchaseCheck", "overlayCatch"]);
// Ops that take no picture of the screen, so they may run while the editor shows in screenshots
const NO_PICTURE_OPS = new Set<WinInputCommand["op"]>(["info", "idleInfo", "ocrStatus", "overlayCatch"]);

// With `onlyIfRunning`, answers not found instead of starting the helper. Checked in the queue, so a helper that stops meanwhile is not restarted.
async function queueInput(cmd: WinInputCommand, onlyIfRunning: boolean): Promise<any> {
    if (process.platform !== "win32") return { ok: false, error: "Windows only." };

    const run = async () => {
        // Nothing to turn off when no helper runs, and disarming must not start one
        if (cmd.op === "disarm" && !inputHost) return JSON.stringify({ ok: true });
        if (onlyIfRunning && !inputHost) return JSON.stringify({ ok: true, found: false, noHelper: true });
        if (!LOOK_ONLY_OPS.has(cmd.op) || (overlayShots && !NO_PICTURE_OPS.has(cmd.op))) endOverlayEdit();
        if (!tourMayRun(cmd)) endOverlayTour();
        await ensureInputHost();
        const runId = "runId" in cmd ? cmd.runId : undefined;
        if (runId !== undefined && runId !== currentRunId) {
            logger.debug(`Dropped ${cmd.op} of run ${runId}, the current run is ${currentRunId}`);
            return JSON.stringify({ ok: true, stale: true });
        }
        logger.debug(`Sending ${cmd.op}${runId !== undefined ? ` of run ${runId}` : ""}`);
        const timeoutMs = cmd.op === "capture" ? cmd.timeoutMs + 5000 : 20000;
        return await new Promise<string>((resolve, reject) => {
            const timer = setTimeout(() => stopInputHost("The input helper took too long."), timeoutMs);
            hostWaiter = {
                resolve: line => { clearTimeout(timer); hostWaiter = null; resolve(line); },
                reject: err => { clearTimeout(timer); reject(err); },
            };
            inputHost!.stdin.write(JSON.stringify(cmd) + "\n");
        });
    };

    const next = hostQueue.then(run, run);
    hostQueue = next.catch(() => { });
    try {
        return JSON.parse(await next as string);
    } catch (err: any) {
        return { ok: false, error: err.message };
    }
}

/** Whether the input helper process exists. Looking never starts it. */
export async function inputHelperRunning(): Promise<boolean> {
    return inputHost !== null;
}

export async function stopWinInput(): Promise<void> {
    stopInputHost("Cancelled.");
}

/** Reads the Roblox window of a process for the overlay. Never starts the input helper. */
export async function overlayInfo(_: IpcMainInvokeEvent, pid: number): Promise<any> {
    return queueInput({ op: "info", pid }, true);
}

// --- Overlay ---

// Draws the scene in percent of the window, which covers the Roblox client area. Text goes in with textContent only.
const OVERLAY_HTML = `<!doctype html><html><head><meta charset="utf-8"><style>
html,body{margin:0;width:100%;height:100%;overflow:hidden;background:transparent;font:600 11px Segoe UI,system-ui,sans-serif}
.a{position:absolute;box-sizing:border-box}.t{position:absolute;white-space:nowrap;background:rgba(0,0,0,.72);padding:1px 5px;border-radius:3px}
@keyframes ping{from{transform:scale(.4);opacity:1}to{transform:scale(1.6);opacity:0}}
</style></head><body><div id="r"></div><script>
const C={p:"#5eead4",e:"#a78bfa",t:"#fbbf24",c:"#f472b6"};
function el(css,text,color){const d=document.createElement("div");d.className=text===undefined?"a":"t";d.style.cssText=css;if(text!==undefined){d.textContent=text;d.style.color=color;}return d;}
function at(x,y){return "left:"+x+"%;top:"+y+"%;";}
window.draw=function(s){const r=document.getElementById("r");r.replaceChildren();
for(const p of s.points){if(p.w!==undefined){r.append(el(at(p.x,p.y)+"width:"+p.w+"%;height:"+p.h+"%;border:1.5px dashed "+C.p+";border-radius:3px"));r.append(el(at(p.x,p.y)+"transform:translateY(-100%)",p.label,C.p));}
else{r.append(el(at(p.x,p.y)+"width:10px;height:10px;margin:-5px;border:2px solid "+C.p+";border-radius:50%"));r.append(el("left:calc("+p.x+"% + 8px);top:calc("+p.y+"% - 8px)",p.label,C.p));}}
for(const p of s.pixels){r.append(el(at(p.x,p.y)+"width:16px;height:16px;margin:-8px;border:2px solid "+C.e+";border-radius:50%"));const l=el("left:calc("+p.x+"% + 12px);top:calc("+p.y+"% - 8px)",p.label,C.e);const w=document.createElement("span");w.style.cssText="display:inline-block;width:9px;height:9px;margin-left:5px;border-radius:2px;background:"+p.rgb;l.append(w);r.append(l);}
const g=s.target;if(g){const pt=g.w===0;r.append(el(pt?at(g.x,g.y)+"width:16px;height:16px;margin:-8px;border:2.5px solid "+C.t+";border-radius:50%":at(g.x,g.y)+"width:"+g.w+"%;height:"+g.h+"%;border:2.5px solid "+C.t+";border-radius:4px"));
const b=el("left:"+g.x+"%;top:calc("+(g.y+g.h)+"% + 10px);display:flex;flex-direction:column;gap:2px;border:1px solid "+C.t+";border-radius:6px;padding:4px 8px","",C.t);b.textContent="";
const h=document.createElement("span");h.textContent=g.name||g.title;b.append(h);if(g.name){const d=document.createElement("span");d.textContent=g.title;d.style.cssText="color:#e5e7eb;font-weight:500";b.append(d);}const v=document.createElement("span");v.textContent=g.read;v.style.cssText="color:#9ca3af;font:500 11px Consolas,monospace";b.append(v);r.append(b);}
const k=s.click;if(k){r.append(el(at(k.x,k.y)+"width:32px;height:32px;margin:-16px;border:3px solid "+C.c+";border-radius:50%;animation:ping 1.1s cubic-bezier(.2,0,0,1) 3"));r.append(el(at(k.x,k.y)+"width:12px;height:12px;margin:-6px;border:2px solid "+C.c+";border-radius:50%"));r.append(el("left:calc("+k.x+"% + 14px);top:calc("+k.y+"% + 8px)",k.name?k.name+" \u00b7 "+k.label:k.label,C.c));}
const st=s.status;if(st){const b=el("right:1.2%;top:2%;display:flex;flex-direction:column;gap:3px;padding:8px 10px;border-radius:8px;min-width:200px","","#f2f3f5");b.textContent="";
const t=document.createElement("span");t.textContent=(st.state==="running"?"● ":"○ ")+st.title;t.style.cssText="font-size:12px;color:"+(st.state==="running"?"#34d399":"#9ca3af");
const a=document.createElement("span");a.textContent=st.step;a.style.cssText="color:#d1d5db;font-weight:500";const m=document.createElement("span");m.textContent=st.meta;m.style.cssText="color:#9ca3af;font:500 11px Consolas,monospace";b.append(t,a,m);r.append(b);}};
let finish=null;
window.cancelEdit=function(){if(finish)finish({action:"cancel"});};
window.edit=function(d){document.getElementById("r").replaceChildren();return new Promise(res=>{
const F="Segoe UI,system-ui,sans-serif";
const mk=(tag,css,text)=>{const e=document.createElement(tag);if(css)e.style.cssText=css;if(text!==undefined)e.textContent=text;return e;};
const E=mk("div","position:absolute;inset:0;background:rgba(0,0,0,.18);outline:2px solid rgba(88,101,242,.85);outline-offset:-2px");document.body.append(E);
const W=d.px.w,H=d.px.h;
const orig={};for(const p of d.points)orig[p.key]={...p};let pts=d.points.map(p=>({...p}));
let drag=null,sel=d.single||(d.points[0]&&d.points[0].key),all=false,toastT=0,nudgeT=0,nudged=false;
const r2=n=>Math.round(n*100)/100;const sx=v=>r2(Math.round(v/100*W)*100/W),sy=v=>r2(Math.round(v/100*H)*100/H);const same=(a,b)=>a.x===b.x&&a.y===b.y&&a.w===b.w&&a.h===b.h;
const colOf=p=>p.key===sel&&!all?"#fbbf24":!same(p,orig[p.key])?"#7c8cff":p.guessed?"#f87171":"#5eead4";
const pct=e=>({x:e.clientX/innerWidth*100,y:e.clientY/innerHeight*100});
const bar=mk("div","position:absolute;left:50%;top:2%;transform:translateX(-50%);background:#1e1f22;border-radius:10px;padding:8px;display:flex;align-items:center;gap:8px;box-shadow:0 0 0 1px rgba(255,255,255,.12),0 8px 24px rgba(0,0,0,.5);z-index:10;font:600 13px "+F);
const info=mk("div","display:flex;flex-direction:column;gap:1px;width:260px;padding:0 6px");const one="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;";const t1=mk("span",one+"color:#f2f3f5"),t2=mk("span",one+"font:500 12px "+F);info.append(t1,t2);
const btn=(label,primary,fn)=>{const b=mk("button","border:0;border-radius:6px;padding:6px 12px;min-height:32px;cursor:pointer;display:flex;align-items:center;gap:6px;font:600 13px "+F+";"+(primary?"background:#5865f2;color:#fff":"background:#2b2d31;color:#dbdee1"),label);b.onclick=fn;return b;};
const toast=mk("div","position:absolute;left:50%;bottom:4%;transform:translateX(-50%);background:#1e1f22;color:#f2f3f5;border-radius:8px;padding:8px 14px;font:500 13px "+F+";box-shadow:0 0 0 1px rgba(255,255,255,.12);display:none;z-index:12");
const say=m=>{toast.textContent=m;toast.style.display="block";clearTimeout(toastT);toastT=setTimeout(()=>toast.style.display="none",2500);};
const img=new Image();let imgOk=false;if(d.shot){img.onload=()=>{imgOk=true;};img.src="data:image/png;base64,"+d.shot;}
const lp=mk("div","position:absolute;display:none;flex-direction:column;align-items:center;gap:4px;pointer-events:none;z-index:11");
const cv=document.createElement("canvas");cv.width=168;cv.height=168;cv.style.cssText="width:168px;height:168px;border-radius:50%;box-shadow:0 0 0 2px #fff,0 0 0 4px rgba(0,0,0,.6),0 8px 24px rgba(0,0,0,.5);background:#111";
const lt=mk("div","background:rgba(0,0,0,.85);color:#f2f3f5;font:500 11px Consolas,monospace;padding:4px 8px;border-radius:5px;white-space:nowrap");lp.append(cv,lt);
const hex=v=>v.toString(16).padStart(2,"0");
function loupe(){const cur=pts.find(p=>p.key===sel);if(!cur||!(drag||nudged)){lp.style.display="none";return;}
const sz=drag&&drag.kind==="size";const ax=sz?cur.x+cur.w:cur.x,ay=sz?cur.y+cur.h:cur.y;const px=Math.round(ax/100*W),py=Math.round(ay/100*H);
const g=cv.getContext("2d");g.imageSmoothingEnabled=false;g.fillStyle="#111";g.fillRect(0,0,168,168);let rgb="";
if(imgOk){g.drawImage(img,px-10,py-10,21,21,0,0,168,168);try{const c=g.getImageData(84,84,1,1).data;rgb=" #"+hex(c[0])+hex(c[1])+hex(c[2]);}catch{}
g.strokeStyle="rgba(0,0,0,.25)";g.lineWidth=1;for(let i=8;i<168;i+=8){g.beginPath();g.moveTo(i+.5,0);g.lineTo(i+.5,168);g.moveTo(0,i+.5);g.lineTo(168,i+.5);g.stroke();}}
else{g.fillStyle="#9ca3af";g.font="500 11px "+F;g.textAlign="center";g.fillText("No picture of the game",84,88);}
g.strokeStyle="rgba(255,80,80,.9)";g.beginPath();g.moveTo(84.5,0);g.lineTo(84.5,78);g.moveTo(84.5,90);g.lineTo(84.5,168);g.moveTo(0,84.5);g.lineTo(78,84.5);g.moveTo(90,84.5);g.lineTo(168,84.5);g.stroke();
g.strokeStyle="#fff";g.lineWidth=1.5;g.strokeRect(79.5,79.5,9,9);
lt.textContent=px+", "+py+" px  "+r2(ax)+"%, "+r2(ay)+"%"+rgb;
const lx=ax/100*innerWidth,ly=ay/100*innerHeight;lp.style.left=(lx+(ax>70?-200:30))+"px";lp.style.top=(ly+(ay>60?-230:30))+"px";lp.style.display="flex";}
const layer=mk("div","position:absolute;inset:0");E.append(layer);
const shut=()=>{menu.style.display="none";more.style.display="none";};
const grab=(p,i,kind)=>e=>{e.preventDefault();e.stopPropagation();sel=p.key;shut();const c=pct(e);drag=kind==="move"?{i,kind,dx:c.x-p.x,dy:c.y-p.y}:{i,kind};draw();};
const CHEV='<svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6" stroke="currentColor" stroke-width="2.5" fill="none" stroke-linecap="round"/></svg>';
function draw(){layer.replaceChildren();let changed=0;const spots=[];
pts.forEach((p,i)=>{const moved=!same(p,orig[p.key]);if(moved)changed++;if(!all&&p.key!==sel)return;const col=colOf(p),isSel=p.key===sel&&!all;
const lab=mk("span","position:absolute;white-space:nowrap;background:rgba(0,0,0,.75);padding:1px 6px;border-radius:3px;font:600 10.5px "+F+";pointer-events:none;color:"+col,p.guessed&&!moved?p.label+" (not picked, guessed)":p.label);
if(p.w!==undefined){const b=mk("div","position:absolute;box-sizing:border-box;left:"+p.x+"%;top:"+p.y+"%;width:"+p.w+"%;height:"+p.h+"%;border:2px "+(moved||isSel?"solid":"dashed")+" "+col+";border-radius:3px;pointer-events:none;background:"+(moved?"rgba(124,140,255,.10)":"transparent"));
for(const s of ["left:-6px;right:-6px;top:-6px;height:10px","left:-6px;right:-6px;bottom:-6px;height:10px","left:-6px;top:-6px;bottom:-6px;width:10px","right:-6px;top:-6px;bottom:-6px;width:10px"]){const s2=mk("div","position:absolute;cursor:grab;pointer-events:auto;"+s);s2.onpointerdown=grab(p,i,"move");b.append(s2);}
lab.style.left="-2px";lab.style.bottom="100%";lab.style.marginBottom="3px";b.append(lab);
const h=mk("div","position:absolute;right:-8px;bottom:-8px;width:12px;height:12px;border-radius:3px;cursor:nwse-resize;pointer-events:auto;box-shadow:0 0 0 2px rgba(0,0,0,.6);background:"+col);h.onpointerdown=grab(p,i,"size");b.append(h);layer.append(b);}
else{const b=mk("div","position:absolute;left:"+p.x+"%;top:"+p.y+"%;width:20px;height:20px;margin:-10px;box-sizing:border-box;border-radius:50%;cursor:grab;border:2.5px solid "+col+(isSel?";box-shadow:0 0 0 3px rgba(251,191,36,.35)":""));b.onpointerdown=grab(p,i,"move");
const dot=mk("div","position:absolute;left:"+p.x+"%;top:"+p.y+"%;width:2px;height:2px;margin:-1px;pointer-events:none;background:"+col);
lab.style.left="calc("+p.x+"% + 13px)";lab.style.top="calc("+p.y+"% - 10px)";spots.push(b,dot,lab);}});
layer.append(...spots);
const cur=pts.find(p=>p.key===sel),i=pts.indexOf(cur);
nameL.textContent=all||!cur?"All points":cur.label;nameR.innerHTML="";nameR.append(all||!cur?String(pts.length):(i+1)+" of "+pts.length);nameR.insertAdjacentHTML("beforeend",CHEV);
t1.textContent=all||!cur?"Every point of the preset":cur.use||cur.label;
t2.textContent=changed?changed+" changed, not saved":all||!cur?"Drag any point, or pull the corner of a box":cur.w===undefined?"Drag it. Arrows move 1 px, Shift 10 px":"Drag it, or pull the corner";t2.style.color=changed?"#f0b232":"#949ba4";
loupe();}
const close=out=>{finish=null;clearTimeout(nudgeT);removeEventListener("keydown",key);removeEventListener("pointermove",mv);removeEventListener("pointerup",upf);E.remove();bar.remove();toast.remove();lp.remove();res(out);};
finish=close;
const key=e=>{if(e.target&&e.target.tagName==="INPUT"){if(e.key==="Escape")shut();return;}if(e.key==="Escape"){if(menu.style.display!=="none"||more.style.display!=="none"){shut();return;}close({action:"cancel"});return;}
const n=e.shiftKey?10:1;const m={ArrowLeft:[-n,0],ArrowRight:[n,0],ArrowUp:[0,-n],ArrowDown:[0,n]}[e.key];const p=pts.find(q=>q.key===sel);if(!m||!p)return;e.preventDefault();
p.x=sx(Math.max(0,Math.min(100-(p.w||0),(Math.round(p.x/100*W)+m[0])*100/W)));p.y=sy(Math.max(0,Math.min(100-(p.h||0),(Math.round(p.y/100*H)+m[1])*100/H)));
nudged=true;clearTimeout(nudgeT);nudgeT=setTimeout(()=>{nudged=false;loupe();},1200);draw();};
addEventListener("keydown",key);
const mv=e=>{if(!drag)return;const c=pct(e);const p=pts[drag.i];
if(drag.kind==="move"){p.x=sx(Math.max(0,Math.min(100-(p.w||0),c.x-drag.dx)));p.y=sy(Math.max(0,Math.min(100-(p.h||0),c.y-drag.dy)));}
else{p.w=sx(Math.max(0.5,Math.min(100-p.x,c.x-p.x)));p.h=sy(Math.max(0.5,Math.min(100-p.y,c.y-p.y)));}draw();};
const upf=()=>{if(drag){drag=null;loupe();}};addEventListener("pointermove",mv);addEventListener("pointerup",upf);
// Like a Discord menu: the search stays on top and only the list scrolls, with no scroll bar
if(!document.getElementById("pm-css")){const mcss=mk("style");mcss.id="pm-css";mcss.textContent=".pm-list::-webkit-scrollbar{display:none}.pm-q::placeholder{color:#87898c}.pm-item:hover{background:rgba(255,255,255,.06)!important}";document.head.append(mcss);}
const pop="position:absolute;top:calc(100% + 8px);box-sizing:border-box;background:#111214;border-radius:8px;display:none;flex-direction:column;z-index:11;box-shadow:0 0 0 1px rgba(255,255,255,.06),0 8px 24px rgba(0,0,0,.5)";
const menu=mk("div",pop+";left:48px;width:290px;max-height:min(470px,80vh);padding:8px");
const qbox=mk("label","display:flex;align-items:center;gap:8px;flex:none;height:32px;padding:0 8px;border-radius:6px;background:#1e1f22;box-shadow:inset 0 0 0 1px rgba(255,255,255,.06);color:#949ba4;cursor:text");
qbox.innerHTML='<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5" stroke="currentColor" stroke-width="2" fill="none"/><path d="M16 16l4.5 4.5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
const sq=mk("input","flex:1;min-width:0;height:100%;border:0;padding:0;background:transparent;color:#dbdee1;outline:none;font:500 14px "+F);sq.className="pm-q";sq.placeholder="Search points";qbox.append(sq);
const items=mk("div","display:flex;flex-direction:column;gap:1px;margin-top:6px;min-height:0;overflow-y:auto;scrollbar-width:none");items.className="pm-list";menu.append(qbox,items);
const go=k=>{sel=k;all=false;shut();draw();};
const stepBy=n=>{const i=Math.max(0,pts.findIndex(p=>p.key===sel));go(pts[(i+n+pts.length)%pts.length].key);};
const item=(label,right,on,fn)=>{const b=mk("button","display:flex;justify-content:space-between;align-items:center;flex:none;text-align:left;border:0;border-radius:4px;padding:6px 8px;min-height:32px;cursor:pointer;font:500 14px "+F+";color:#dbdee1;background:"+(on?"#404249":"transparent"));b.className="pm-item";b.append(mk("span","",label));if(right)b.append(mk("span","font-size:12px;color:#949ba4",right));b.onclick=fn;return b;};
function fill(){items.replaceChildren();let g="";const f=sq.value.trim().toLowerCase();
if(!f)items.append(item("All points",String(pts.length),all,()=>{all=true;shut();draw();}),mk("div","height:1px;flex:none;margin:4px;background:rgba(255,255,255,.06)"));
for(const p of pts){if(f&&!p.label.toLowerCase().includes(f))continue;
if(p.group!==g){g=p.group;items.append(mk("div","padding:8px 8px 4px;font:700 11px "+F+";color:#949ba4;text-transform:uppercase",g));}
items.append(item(p.label,same(p,orig[p.key])?"":"moved",!all&&p.key===sel,()=>go(p.key)));}}
sq.oninput=fill;
const nameL=mk("span"),nameR=mk("span","display:flex;align-items:center;gap:6px;color:#949ba4;font-weight:500");
const nameBtn=btn("",false,()=>{const open=menu.style.display==="none";shut();if(open){menu.style.display="flex";sq.value="";fill();sq.focus();}});nameBtn.style.cssText+=";min-width:250px;justify-content:space-between";nameBtn.append(nameL,nameR);
const arrow=(label,n)=>{const b=btn(label,false,()=>stepBy(n));b.style.fontSize="18px";b.title=n<0?"Previous point":"Next point";return b;};
const more=mk("div",pop+";right:120px;width:240px;padding:6px");
const rest=item("Restore preset","",false,()=>{shut();if(!d.preset){say("No built-in preset for this monitor.");return;}pts=pts.map(p=>d.preset[p.key]?{...p,...d.preset[p.key]}:p);draw();say("Preset points back. Save to keep them.");});
rest.style.cssText+=";flex-direction:column;align-items:flex-start;gap:2px;width:100%";rest.append(mk("span","font-size:12px;color:#949ba4","Every point back to the built-in preset"));more.append(rest);
const moreBtn=btn("",false,()=>{const open=more.style.display==="none";shut();if(open)more.style.display="flex";});moreBtn.title="More";moreBtn.setAttribute("aria-label","More");
moreBtn.innerHTML='<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="2" fill="currentColor"/><circle cx="12" cy="12" r="2" fill="currentColor"/><circle cx="19" cy="12" r="2" fill="currentColor"/></svg>';
bar.append(arrow("‹",-1),nameBtn,arrow("›",1),info,moreBtn,btn("Cancel",false,()=>close({action:"cancel"})),btn("Save",true,()=>{const out={};for(const p of pts)out[p.key]=p.w===undefined?{x:p.x,y:p.y}:{x:p.x,y:p.y,w:p.w,h:p.h};close({action:"save",points:out});}),menu,more);
document.body.append(bar,lp,toast);
draw();
if(d.covered)say("Something covered Roblox when this opened, so the zoom may show it.");});};
</script></body></html>`;

let overlay: BrowserWindow | null = null;
let overlayLoaded: Promise<unknown> | null = null;
// Why the overlay may not show, or null once Windows confirmed it is left out of captures
let overlayBlocked: Promise<string | null> | null = null;

// WDA_EXCLUDEFROMCAPTURE. Anything else could let the routine read the overlay instead of the game.
async function captureExclusion(win: BrowserWindow): Promise<string | null> {
    const hwnd = win.getNativeWindowHandle().readBigUInt64LE(0).toString();
    const script = `Add-Type -Namespace O -Name A -MemberDefinition '[DllImport("user32.dll")] public static extern bool GetWindowDisplayAffinity(System.IntPtr h, out uint a);'; $a = 0; [void][O.A]::GetWindowDisplayAffinity([System.IntPtr]::new(${hwnd}), [ref]$a); $a`;
    try {
        const { stdout } = await execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { windowsHide: true, timeout: 15000 });
        const affinity = Number(stdout.trim());
        return affinity === 0x11 ? null : `Windows does not keep the overlay out of captures (affinity ${stdout.trim() || "unknown"}), so it stays hidden.`;
    } catch (e: any) {
        return `Could not check that the overlay stays out of captures: ${e?.message ?? e}`;
    }
}

function ensureOverlay(): BrowserWindow {
    if (overlay && !overlay.isDestroyed()) return overlay;
    const win = new BrowserWindow({
        show: false, frame: false, transparent: true, backgroundColor: "#00000000", focusable: false, skipTaskbar: true,
        resizable: false, movable: false, minimizable: false, maximizable: false, hasShadow: false, alwaysOnTop: true,
        webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: true },
    });
    win.setIgnoreMouseEvents(true);
    // Keeps it out of every screen capture, so the routine never reads it
    win.setContentProtection(true);
    win.setAlwaysOnTop(true, "screen-saver");
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", e => e.preventDefault());
    // The guided setup page says when the player drags its read box. Older Electron passes the text third, newer in the event.
    win.webContents.on("console-message", (...args: any[]) => {
        const text = typeof args[0]?.message === "string" ? args[0].message : args[2];
        if (text === "solradar-tour-drag:1") tourDrag(win, true);
        else if (text === "solradar-tour-drag:0") tourDrag(win, false);
    });
    // The guided setup page goes in as the text of its function, so it carries nothing from this file
    const html = OVERLAY_HTML.replace("</body>", `<script>(${tourPage.toString()})()</script></body>`);
    overlayLoaded = win.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(html)).catch(() => { });
    win.on("closed", () => { if (overlay === win) { overlay = null; overlayLoaded = null; overlayBlocked = null; } });
    overlayBlocked = captureExclusion(win);
    overlay = win;
    return win;
}

let overlayEditing = false;
// The editor shows in the player's screenshots, so they can share how a point sits. Only while editing:
// its zoom picture is taken before it shows, and anything the helper does first ends it.
let overlayShots = false;

function protectOverlay(win: BrowserWindow): void {
    if (!overlayShots) return;
    overlayShots = false;
    win.setContentProtection(true);
    overlayBlocked = captureExclusion(win);
}

// Before anything reaches the game the overlay goes back to letting clicks through, so a click never lands on it
function endOverlayEdit(): void {
    if (!overlayEditing || !overlay || overlay.isDestroyed()) return;
    overlayEditing = false;
    protectOverlay(overlay);
    overlay.setIgnoreMouseEvents(true);
    overlay.setFocusable(false);
    overlay.hide();
    overlay.webContents.executeJavaScript("window.cancelEdit()", false).catch(() => { });
}

export type OverlayEditPoint = { key: string; label: string; guessed: boolean; group?: string; use?: string; x: number; y: number; w?: number; h?: number; };
export type OverlayEditResult = { action: "save"; points: Record<string, { x: number; y: number; w?: number; h?: number; }>; } | { action: "cancel"; } | { action: "blocked"; reason: string; };

/** Lets the user drag and resize the points over the game. Ends with Save or Cancel, or by itself before the input helper does anything to the game. */
export async function overlayEdit(_: IpcMainInvokeEvent, rect: { x: number; y: number; w: number; h: number; }, data: { pid: number; points: OverlayEditPoint[]; preset: Record<string, { x: number; y: number; w?: number; h?: number; }> | null; size: string; single?: string; }): Promise<OverlayEditResult> {
    if (process.platform !== "win32") return { action: "blocked", reason: "Windows only." };
    if (overlayEditing) return { action: "blocked", reason: "The points are already being edited." };
    if (overlayTouring) return { action: "blocked", reason: "The guided setup is open." };
    if (overlay && !overlay.isDestroyed()) unshape(overlay);
    if (rect.w <= 0 || rect.h <= 0) return { action: "blocked", reason: "The Roblox window has no size." };
    const win = ensureOverlay();
    const blocked = await overlayBlocked;
    if (blocked) return { action: "blocked", reason: blocked };
    win.setBounds(screen.screenToDipRect(null, { x: rect.x, y: rect.y, width: rect.w, height: rect.h }));
    await overlayLoaded;
    if (win.isDestroyed()) return { action: "cancel" };
    // A look only, for the zoom. It copies the screen and never focuses Roblox or moves the cursor.
    const shot = await queueInput({ op: "snapshot", pid: data.pid, look: true, save: true }, true).catch(() => null);
    const page = { points: data.points, preset: data.preset, size: data.size, single: data.single, px: { w: rect.w, h: rect.h }, shot: shot?.ok && shot.png ? shot.png : null, covered: shot?.ok && shot.visible === false };

    overlayEditing = true;
    win.setIgnoreMouseEvents(false);
    win.setFocusable(true);
    // Electron keeps a transparent window layered, which lets clicks through to the game. Edit mode opens only once that is off.
    const hwnd = win.getNativeWindowHandle().readBigUInt64LE(0).toString();
    const catches = async () => {
        const res = await queueInput({ op: "overlayCatch", hwnd }, true);
        return res.ok && typeof res.exStyle === "number" && (res.exStyle & 0x80020) === 0;
    };
    if (!await catches()) {
        overlayEditing = false;
        win.setIgnoreMouseEvents(true);
        win.setFocusable(false);
        return { action: "blocked", reason: "Could not make the overlay take the clicks, so edit mode stays closed. Start a test once, then try again." };
    }
    win.show();
    win.focus();
    if (!await catches()) {
        endOverlayEdit();
        return { action: "blocked", reason: "The overlay stopped taking the clicks, so edit mode was closed." };
    }
    overlayShots = true;
    win.setContentProtection(false);
    try {
        return await win.webContents.executeJavaScript(`window.edit(${JSON.stringify(page)})`, true);
    } catch {
        return { action: "cancel" };
    } finally {
        if (!win.isDestroyed()) protectOverlay(win);
        if (overlayEditing) {
            overlayEditing = false;
            if (!win.isDestroyed()) {
                win.setIgnoreMouseEvents(true);
                win.setFocusable(false);
                win.hide();
            }
        }
    }
}

// --- Guided setup ---

let overlayTouring = false;
// Set by the runner at the start. Anything that touches the game clears it, and only a new start opens steps again.
let tourOpen = false;
// Each step call, so an older call that is still setting up its window stops when a newer one came
let tourSeq = 0;
// The window is clipped to the waiting card
let overlayShaped = false;
// The player drags the read box: the window keeps the whole screen until the drag ends
let tourDragging = false;

// Whole pixels that cover all of the rect: the far edge rounds up too, or a thin edge on a fraction of a pixel is cut off
function shapeRect(p: { x: number; y: number; w: number; h: number; }, zoom: number) {
    const x = Math.floor(p.x * zoom), y = Math.floor(p.y * zoom);
    return { x, y, width: Math.ceil((p.x + p.w) * zoom) - x, height: Math.ceil((p.y + p.h) * zoom) - y };
}

function unshape(win: BrowserWindow): void {
    tourDragging = false;
    if (!overlayShaped) return;
    overlayShaped = false;
    win.setShape([]);
}

// Only looks at the game, so the guided setup may stay open while it runs
function tourMayRun(cmd: WinInputCommand): boolean {
    if (LOOK_ONLY_OPS.has(cmd.op) || cmd.op === "readText" || cmd.op === "frameJpeg" || cmd.op === "screenJpeg") return true;
    return cmd.op === "snapshot" && !!cmd.look && !cmd.park;
}

// Anything that touches the game closes the guided setup first, so a click never lands on it
function endOverlayTour(): void {
    tourOpen = false;
    if (!overlay || overlay.isDestroyed()) return;
    if (!overlayTouring && !overlayShaped) return;
    overlayTouring = false;
    unshape(overlay);
    overlay.setIgnoreMouseEvents(true);
    overlay.setFocusable(false);
    overlay.hide();
    overlay.webContents.executeJavaScript("window.cancelTour()", false).catch(() => { });
}

export type TourResult = TourAction | { action: "blocked"; reason: string; };

/**
 * Shows one step of the guided setup over the Roblox client area and resolves with what the player did.
 * A waiting step takes clicks only on its card, so the player can use the game around it. Every other step takes every click.
 * A new step replaces the one still open, which then resolves as superseded.
 */
export async function overlayTour(_: IpcMainInvokeEvent, rect: { x: number; y: number; w: number; h: number; }, step: TourStep): Promise<TourResult> {
    if (process.platform !== "win32") return { action: "blocked", reason: "Windows only." };
    if (overlayEditing) return { action: "blocked", reason: "The points are being edited on screen." };
    if (!tourOpen) return { action: "blocked", reason: "Something else used the game, so the setup stopped. Nothing was saved." };
    if (rect.w <= 0 || rect.h <= 0) return { action: "blocked", reason: "The Roblox window has no size." };
    const win = ensureOverlay();
    // Always out of captures here: the setup reads the game through them
    protectOverlay(win);
    const blocked = await overlayBlocked;
    if (blocked) return { action: "blocked", reason: blocked };
    const dip = screen.screenToDipRect(null, { x: rect.x, y: rect.y, width: rect.w, height: rect.h });
    const b = win.getBounds();
    if (b.x !== dip.x || b.y !== dip.y || b.width !== dip.width || b.height !== dip.height) win.setBounds(dip);
    await overlayLoaded;
    if (win.isDestroyed()) return { action: "stop" };

    const seq = ++tourSeq;
    // A drag end that never came must not keep the next card on the whole screen
    tourDragging = false;
    // After every wait: a newer step owns the window, and a closed tour leaves it clean and passing clicks
    const gone = (): TourResult | null => {
        if (!tourOpen) {
            // Forces the full reset, even when an earlier end already ran while this call was waiting
            overlayTouring = true;
            endOverlayTour();
            return { action: "stop" };
        }
        return seq !== tourSeq ? { action: "superseded" } : null;
    };
    if (win.isDestroyed()) return { action: "stop" };
    overlayTouring = true;
    const hwnd = win.getNativeWindowHandle().readBigUInt64LE(0).toString();
    // The part of the window under the taskbar or off the screen, so the page keeps its card out of it
    const bounds = win.getBounds(), area = screen.getDisplayMatching(bounds).workArea;
    const inset = {
        top: Math.max(0, area.y - bounds.y), left: Math.max(0, area.x - bounds.x),
        bottom: Math.max(0, bounds.y + bounds.height - (area.y + area.height)), right: Math.max(0, bounds.x + bounds.width - (area.x + area.width)),
    };
    const result = win.webContents.executeJavaScript(`window.tour(${JSON.stringify({ ...step, inset })})`, true) as Promise<TourAction>;
    const catches = async () => {
        const res = await queueInput({ op: "overlayCatch", hwnd }, true);
        return res.ok && typeof res.exStyle === "number" && (res.exStyle & 0x80020) === 0;
    };
    if (step.kind === "wait") {
        // The card takes clicks without taking the focus from Roblox. Outside the card the window does not exist for the mouse.
        const card = await win.webContents.executeJavaScript("(r => r && { ...r, dpr: window.devicePixelRatio })(window.tourCardRect())", true).catch(() => null) as { x: number; y: number; w: number; h: number; dpr: number; } | null;
        const stale = gone();
        if (stale) return stale;
        // The page zoom from the page itself: this Electron has no getZoomFactor, and the zoomFactor property calls it
        const zoom = card && card.dpr > 0 ? card.dpr / screen.getDisplayMatching(win.getBounds()).scaleFactor : 1;
        win.setFocusable(false);
        if (card) {
            overlayShaped = true;
            win.setShape([shapeRect(card, zoom)]);
            win.setIgnoreMouseEvents(false);
            const caught = await catches();
            const late = gone();
            if (late) return late;
            if (!caught) win.setIgnoreMouseEvents(true);
        } else {
            unshape(win);
            win.setIgnoreMouseEvents(true);
        }
        if (!win.isVisible()) win.showInactive();
    } else {
        unshape(win);
        win.setIgnoreMouseEvents(false);
        win.setFocusable(true);
        const caught = await catches();
        const late = gone();
        if (late) return late;
        if (!caught) {
            endOverlayTour();
            return { action: "blocked", reason: "Could not make the overlay take the clicks, so the guided setup stopped." };
        }
        win.show();
        win.focus();
    }
    try {
        return await result;
    } catch {
        return { action: "stop" };
    }
}

type ShapeRect = { x: number; y: number; w: number; h: number; };

// Keeps only the parts the page names: the waiting card, and on the main menu the edges of the read box
async function shapeFromPage(win: BrowserWindow, js: string): Promise<TourRect | null> {
    const seq = tourSeq;
    const res = await win.webContents.executeJavaScript(`(o => o && { ...o, dpr: window.devicePixelRatio })(${js})`, true).catch(() => null) as { rects: ShapeRect[] | null; area?: TourRect | null; dpr: number; } | null;
    // A newer step may have taken the window while the page drew
    if (!res?.rects || win.isDestroyed() || !tourOpen || !overlayShaped || seq !== tourSeq) return null;
    if (tourDragging) return res.area ?? null;
    const zoom = res.dpr > 0 ? res.dpr / screen.getDisplayMatching(win.getBounds()).scaleFactor : 1;
    win.setShape(res.rects.map(p => shapeRect(p, zoom)));
    return res.area ?? null;
}

// While the player drags the read box the window takes the whole screen, so the box never leaves the part that shows. After the drag it keeps only its parts again.
function tourDrag(win: BrowserWindow, dragging: boolean): void {
    if (win.isDestroyed() || !tourOpen || !overlayShaped) return;
    tourDragging = dragging;
    if (!dragging) return void shapeFromPage(win, "{ rects: window.tourShape() }");
    const { width, height } = win.getBounds();
    win.setShape([{ x: 0, y: 0, width, height }]);
}

/** Shows on the open waiting card what the setup reads and where. Returns the area the player gave the read box on the main menu, else null. */
export async function overlayTourRead(_: IpcMainInvokeEvent, read: TourRead): Promise<TourRect | null> {
    const win = overlay;
    // During a drag the window covers the game, so that read saw Roblox covered: keep the last one shown
    if (!win || win.isDestroyed() || !tourOpen || !overlayShaped || tourDragging) return null;
    return await shapeFromPage(win, `window.tourRead(${JSON.stringify(read)})`);
}

/** Brings Discord back to the front, so the player sees how the guided setup ended. Windows may only flash it in the taskbar. */
export async function focusDiscord(event: IpcMainInvokeEvent): Promise<void> {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win || win.isDestroyed()) return;
    if (win.isMinimized()) win.restore();
    win.show();
    // Windows lets a background app take the front only this way
    win.setAlwaysOnTop(true);
    win.focus();
    win.setAlwaysOnTop(false);
}

/** Opens the guided setup for steps. Without it, or after anything touched the game, steps are refused. */
export async function overlayTourStart(): Promise<void> {
    tourOpen = true;
}

/** Closes the guided setup. */
export async function overlayTourEnd(): Promise<void> {
    endOverlayTour();
}

/** The size of the monitor under a point in physical pixels, to tell full screen from maximized. */
export async function monitorAt(_: IpcMainInvokeEvent, x: number, y: number): Promise<{ w: number; h: number; scale: number; /** The top edge on the desktop. */ top: number; }> {
    const d = screen.getDisplayNearestPoint(screen.screenToDipPoint({ x, y }));
    return { top: Math.round(screen.dipToScreenPoint({ x: d.bounds.x, y: d.bounds.y }).y), w: Math.round(d.bounds.width * d.scaleFactor), h: Math.round(d.bounds.height * d.scaleFactor), scale: Math.round(d.scaleFactor * 100) };
}

/** Whether the points are being edited on screen. */
export async function overlayIsEditing(): Promise<boolean> {
    return overlayEditing;
}

/** Shows the overlay over a client area in physical pixels, without focus, and draws the scene. Returns why it stays hidden, or null. */
export async function overlayShow(_: IpcMainInvokeEvent, rect: { x: number; y: number; w: number; h: number; }, scene: OverlayScene): Promise<string | null> {
    if (process.platform !== "win32") return "Windows only.";
    if (rect.w <= 0 || rect.h <= 0) return null;
    if (overlayEditing || overlayTouring) return null;
    const win = ensureOverlay();
    unshape(win);
    const blocked = await overlayBlocked;
    if (blocked) return blocked;
    const dip = screen.screenToDipRect(null, { x: rect.x, y: rect.y, width: rect.w, height: rect.h });
    const b = win.getBounds();
    if (b.x !== dip.x || b.y !== dip.y || b.width !== dip.width || b.height !== dip.height) win.setBounds(dip);
    await overlayLoaded;
    if (win.isDestroyed()) return null;
    await win.webContents.executeJavaScript(`window.draw(${JSON.stringify(scene)})`, false).catch(() => { });
    if (!win.isVisible()) win.showInactive();
    return null;
}

export async function overlayHide(): Promise<void> {
    if (overlayEditing || overlayTouring) return;
    if (overlay && !overlay.isDestroyed() && overlay.isVisible()) overlay.hide();
}

export async function overlayClose(): Promise<void> {
    overlayEditing = false;
    overlayTouring = false;
    overlayShaped = false;
    tourOpen = false;
    overlayShots = false;
    if (overlay && !overlay.isDestroyed()) overlay.destroy();
    overlay = null;
    overlayLoaded = null;
    overlayBlocked = null;
}

export async function listAdbDevices(
    _: IpcMainInvokeEvent,
    adbPath: string
): Promise<{ ok: true; output: string; } | { ok: false; error: string; }> {
    if (process.platform !== "win32") {
        return { ok: false, error: "Windows only." };
    }
    if (!adbPath || !fs.existsSync(adbPath)) {
        return { ok: false, error: `adb.exe not found at: ${adbPath}` };
    }
    try {
        const { stdout } = await exec(`"${adbPath}" devices`);
        return { ok: true, output: stdout.trim() };
    } catch (err: any) {
        return { ok: false, error: err.message };
    }
}

export async function killAdbServer(
    _: IpcMainInvokeEvent,
    adbPath: string
): Promise<{ ok: true; } | { ok: false; error: string; }> {
    if (process.platform !== "win32") {
        return { ok: false, error: "Windows only." };
    }
    if (!adbPath || !fs.existsSync(adbPath)) {
        return { ok: false, error: `adb.exe not found at: ${adbPath}` };
    }
    try {
        await exec(`"${adbPath}" kill-server`);
        return { ok: true };
    } catch (err: any) {
        return { ok: false, error: err.message };
    }
}

// --- Biome detection ---
// Used by BiomeDetector, but lives here because it needs Node's fs.

const ROBLOX_LOGS_DIR = path.join(os.homedir(), "AppData", "Local", "Roblox", "logs");
const LOG_TAIL_READ_BYTES = 2 * 1024 * 1024; // read on every tick
const LOG_HEAD_READ_BYTES = 1 * 1024 * 1024; // enough to find the userid/username
const LOG_MAX_AGE_S = 7_200; // older logs are ignored

/** Lists recent Roblox logs with the account (userid or username) found in each one. */
export function getRobloxLogs(_: IpcMainInvokeEvent, from: "username" | "userid"): LogEntry[] {
    const nowMs = Date.now();

    let entries: { file: string; mtime: number; }[] = [];

    try {
        entries = fs.readdirSync(ROBLOX_LOGS_DIR).flatMap(f => {
            const full = path.join(ROBLOX_LOGS_DIR, f);
            try {
                const stat = fs.statSync(full);
                if (!stat.isFile()) return [];
                const ageS = (nowMs - stat.mtime.getTime()) / 1000;
                if (ageS > LOG_MAX_AGE_S) return [];
                return [{ file: full, mtime: stat.mtime.getTime() }];
            } catch {
                return [];
            }
        });
    } catch (err) {
        console.error("[SolRadar.Native] Error listing Roblox logs:", err);
        return [];
    }

    entries.sort((a, b) => b.mtime - a.mtime);

    return entries.flatMap(({ file, mtime }) => {
        try {
            const account = from === "userid"
                ? _getUseridFromLog(file)
                : _getUsernameFromLog(file);
            return [{ path: file, account, lastModified: mtime }];
        } catch {
            return [];
        }
    });
}

function _getUsernameFromLog(logPath: string): string | null {
    try {
        const head = _readHead(logPath);
        return head.match(/Players\.([^.]+)\.PlayerGui/)?.[1] ?? null;
    } catch { return null; }
}

function _getUseridFromLog(logPath: string): string | null {
    try {
        const head = _readHead(logPath);
        return head.match(/GameJoinLoadTime[\s\S]*?userid:(\d+),/i)?.[1] ?? null;
    } catch { return null; }
}

function _readHead(logPath: string): string {
    const fd = fs.openSync(logPath, "r");
    const buffer = Buffer.alloc(LOG_HEAD_READ_BYTES);
    const read = fs.readSync(fd, buffer, 0, LOG_HEAD_READ_BYTES, 0);
    fs.closeSync(fd);
    return buffer.slice(0, read).toString("utf8");
}

/**
 * Reads the end of a log and returns:
 * - `rpcs`: BloxstrapRPC lines, oldest first
 * - `disconnects`: timestamps of Client:Disconnect lines
 * - `effectiveDisconnected`: true if the last disconnect happened after the last RPC
 */
export function getRelevantRpcsFromLogTail(
    _: IpcMainInvokeEvent,
    logPath: string,
): {
    rpcs: string[];
    disconnects: string[];
    effectiveDisconnected: boolean;
} {
    const empty = { rpcs: [], disconnects: [], effectiveDisconnected: false };
    if (!fs.existsSync(logPath)) return empty;

    try {
        const { size } = fs.statSync(logPath);
        const readFrom = Math.max(0, size - LOG_TAIL_READ_BYTES);
        const fd = fs.openSync(logPath, "r");
        const buffer = Buffer.alloc(LOG_TAIL_READ_BYTES);
        const bytesRead = fs.readSync(fd, buffer, 0, LOG_TAIL_READ_BYTES, readFrom);
        fs.closeSync(fd);
        const content = buffer.slice(0, bytesRead).toString("utf8");

        // Disconnects
        const disconnects: string[] = [];
        const disconnectRe = /(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z).*Client:Disconnect/g;
        let m: RegExpExecArray | null;
        while ((m = disconnectRe.exec(content))) disconnects.push(m[1]);
        const lastDisconnectMs = disconnects.length
            ? new Date(disconnects[disconnects.length - 1]).getTime()
            : undefined;

        // RPCs, searched backwards
        const rpcs: string[] = [];
        let searchFrom = content.length;
        while (true) {
            const idx = content.lastIndexOf("[BloxstrapRPC]", searchFrom);
            if (idx === -1) break;
            const lineStart = content.lastIndexOf("\n", idx) + 1;
            const lineEnd = content.indexOf("\n", idx);
            rpcs.unshift(content.substring(lineStart, lineEnd === -1 ? content.length : lineEnd));
            searchFrom = idx - 1;
        }

        let mostRecentRpcMs: number | undefined;
        if (rpcs.length) {
            const ts = rpcs[rpcs.length - 1].match(/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z)/);
            if (ts) mostRecentRpcMs = new Date(ts[1]).getTime();
        }

        const effectiveDisconnected = lastDisconnectMs !== undefined
            && (mostRecentRpcMs === undefined || mostRecentRpcMs <= lastDisconnectMs);

        return { rpcs, disconnects, effectiveDisconnected };
    } catch (err) {
        console.error(`[SolRadar.Native] Error reading log tail ${logPath}:`, err);
        return empty;
    }
}

// Windows keeps the log name of a game on the command line of its crash handler, a child of the game process.
// So this is the log of that window and no other, also with several accounts open.
/** The name of the log this Roblox process writes, or null. */
export async function findRobloxLog(_: IpcMainInvokeEvent, pid: number): Promise<string | null> {
    if (process.platform !== "win32" || !Number.isInteger(pid)) return null;
    const script = `(Get-CimInstance Win32_Process -Filter "Name='RobloxCrashHandler.exe' and ParentProcessId=${pid}").CommandLine`;
    try {
        const { stdout } = await execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", encodePs(script)], { timeout: 15000 });
        return stdout.match(/attachment_([\w.]+_Player_\w+_last\.log)/)?.[1] ?? null;
    } catch {
        return null;
    }
}

/** The lines of a Roblox log that tell the menu, the game and a lost connection, oldest first. Null when the log cannot be read. */
export async function readRobloxGameLines(_: IpcMainInvokeEvent, name: string): Promise<string[] | null> {
    if (!/^[\w.]+_Player_\w+_last\.log$/.test(name)) return null;
    let file: fs.promises.FileHandle | undefined;
    try {
        file = await fs.promises.open(path.join(ROBLOX_LOGS_DIR, name), "r");
        const { size } = await file.stat();
        const buffer = Buffer.alloc(Math.min(size, LOG_TAIL_READ_BYTES));
        const { bytesRead } = await file.read(buffer, 0, buffer.length, size - buffer.length);
        return buffer.toString("utf8", 0, bytesRead).split(/\r?\n/).filter(l => /\[BloxstrapRPC\]|! Joining game|Client:Disconnect/.test(l));
    } catch {
        return null;
    } finally {
        await file?.close();
    }
}

// --- Roblox API ---

/** Converts Roblox usernames to user IDs. Usernames that are not found map to null. */
export async function robloxUsernamesToUserIds(
    _: IpcMainInvokeEvent,
    usernames: string[]
): Promise<Record<string, number | null>> {
    const result: Record<string, number | null> = Object.fromEntries(usernames.map(n => [n, null]));
    if (!usernames.length) return result;

    try {
        const res = await fetch("https://users.roblox.com/v1/usernames/users", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ usernames, excludeBannedUsers: false }),
        });
        const data = await res.json().catch(() => ({ data: [] }));
        for (const entry of (data.data ?? [])) {
            if (entry?.requestedUsername) result[entry.requestedUsername] = entry.id ?? null;
        }
    } catch { }

    return result;
}

// --- Git ---

export type GitCommit = {
    hash: string;
    short: string;
    subject: string;
    body: string;
    author: string;
    /** Unix seconds. */
    date: number;
    /** Tags on this commit, like v1.4.3. */
    tags: string[];
};

export type GitInfo =
    | {
        ok: true;
        branch: string;
        head: string;
        /** Uncommitted changes in the plugin folder. */
        dirty: boolean;
        /** origin as owner/repo, like masutty/solradar. */
        remote: string;
        /** Commits on HEAD that origin doesn't have. null without an upstream. As of the last fetch. */
        ahead: number | null;
        /** Commits on origin that HEAD doesn't have, newest first. As of the last fetch. */
        missing: GitCommit[];
        commits: GitCommit[];
    }
    | { ok: false; error: string; };

const GIT_TIMEOUT_MS = 5000;
const FIELD = "%x1f";
const RECORD = "%x1e";
const FIELD_CHAR = String.fromCharCode(0x1f);
const RECORD_CHAR = String.fromCharCode(0x1e);

async function git(dir: string, args: string[], options: { timeout?: number; env?: NodeJS.ProcessEnv; } = {}): Promise<string> {
    const { stdout } = await execFile("git", ["-C", dir, ...args], { timeout: GIT_TIMEOUT_MS, windowsHide: true, maxBuffer: 8 * 1024 * 1024, ...options });
    return stdout;
}

// Natives run from <Vencord>/dist, and the plugin is cloned into <Vencord>/src/userplugins/<any folder name>
function findPluginRepo(): string | null {
    const root = path.join(__dirname, "..", "src", "userplugins");
    let names: string[];
    try { names = fs.readdirSync(root); } catch { return null; }
    for (const name of names) {
        const dir = path.join(root, name);
        try {
            if (!fs.existsSync(path.join(dir, ".git"))) continue;
            if (/name:\s*"SolRadar"/.test(fs.readFileSync(path.join(dir, "index.tsx"), "utf8"))) return dir;
        } catch { }
    }
    return null;
}

async function gitLog(dir: string, range: string[]): Promise<GitCommit[]> {
    const out = await git(dir, ["log", ...range, `--format=%H${FIELD}%h${FIELD}%s${FIELD}%b${FIELD}%an${FIELD}%ct${FIELD}%D${RECORD}`]);
    return out.split(RECORD_CHAR).map(r => r.trim()).filter(Boolean).map(r => {
        const [hash, short, subject, body, author, date, refs] = r.split(FIELD_CHAR);
        const tags = refs.split(",").map(x => x.trim()).filter(x => x.startsWith("tag: ")).map(x => x.slice(5));
        return { hash, short, subject, body: body.trim(), author, date: Number(date), tags };
    });
}

/** The plugin's own git state: the commit it runs on and the history around it. */
export async function getGitInfo(_: IpcMainInvokeEvent, limit = 30): Promise<GitInfo> {
    const dir = findPluginRepo();
    if (!dir) return { ok: false, error: "No git folder found for the plugin." };

    try {
        const [head, branch, status, remoteUrl, commits] = await Promise.all([
            git(dir, ["rev-parse", "HEAD"]),
            git(dir, ["rev-parse", "--abbrev-ref", "HEAD"]),
            git(dir, ["status", "--porcelain"]),
            git(dir, ["remote", "get-url", "origin"]).catch(() => ""),
            gitLog(dir, [`-n${limit}`]),
        ]);

        // No upstream (a local branch) throws here, which is fine
        let ahead: number | null = null;
        let missing: GitCommit[] = [];
        try {
            ahead = Number((await git(dir, ["rev-list", "--count", "@{u}..HEAD"])).trim());
            missing = await gitLog(dir, [`-n${limit}`, "HEAD..@{u}"]);
        } catch { }

        // Only owner/repo reaches the UI: no host aliases, no credentials
        const remote = remoteUrl.trim().replace(/\.git$/, "").split(/[/:]/).slice(-2).join("/");

        return { ok: true, head: head.trim(), branch: branch.trim(), dirty: status.trim().length > 0, remote, ahead, missing, commits };
    } catch (e) {
        logger.error("git failed:", e);
        return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
}

export type ChannelInfo = {
    /** main and a detached HEAD (a checked out tag) are releases. Any branch but main and dev is custom. */
    channel: "release" | "dev" | "custom";
    branch: string;
    /** Short hash of HEAD. */
    head: string;
    /** How many commits origin/dev has that HEAD doesn't, as of the last fetch. Always 0 outside dev. */
    behind: number;
    /** How many commits HEAD has that origin/dev doesn't. Always 0 outside dev. */
    ahead: number;
    /** Some files differ from HEAD. */
    dirty: boolean;
    /** The newest of the commits HEAD doesn't have. */
    missing: GitCommit[];
    /** False when a fetch was asked for and failed. */
    fetched: boolean;
};

const FETCH_TIMEOUT_MS = 20_000;

/** Which branch the plugin runs, and on dev what's new on origin. null without git. */
export async function getChannelInfo(_: IpcMainInvokeEvent, fetch = false): Promise<ChannelInfo | null> {
    const dir = findPluginRepo();
    if (!dir) return null;

    try {
        const [branch, head, status] = (await Promise.all([
            git(dir, ["rev-parse", "--abbrev-ref", "HEAD"]),
            git(dir, ["rev-parse", "--short", "HEAD"]),
            git(dir, ["status", "--porcelain"]),
        ])).map(out => out.trim());
        const channel = branch === "main" || branch === "HEAD" ? "release" : branch === "dev" ? "dev" : "custom";
        const info: ChannelInfo = { channel, branch, head, behind: 0, ahead: 0, dirty: status.length > 0, missing: [], fetched: true };
        if (channel !== "dev") return info;

        if (fetch) {
            try {
                // Names the tracking ref, so a single-branch clone updates it too. Never stops to ask for a password.
                await git(dir, ["fetch", "--quiet", "origin", "+refs/heads/dev:refs/remotes/origin/dev"], {
                    timeout: FETCH_TIMEOUT_MS,
                    env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never" },
                });
            } catch (e) {
                logger.warn("git fetch failed:", e);
                info.fetched = false;
            }
        }

        // Throws when origin/dev was never fetched, which counts as nothing new
        try {
            info.behind = Number((await git(dir, ["rev-list", "--count", "HEAD..origin/dev"])).trim());
            info.ahead = Number((await git(dir, ["rev-list", "--count", "origin/dev..HEAD"])).trim());
            info.missing = await gitLog(dir, ["-n5", "HEAD..origin/dev"]);
        } catch { }

        return info;
    } catch (e) {
        logger.error("git failed:", e);
        return null;
    }
}

// --- Data backup and recovery ---

const BACKUP_FILE_RE = /^solradar-backup-\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}\.json$/;
const BACKUP_KEEP = 10;
const BACKUP_MIN_AGE_MS = 6 * 60 * 60 * 1000;

// Discord stable only
const IDB_NAME = "https_discord.com_0.indexeddb";
const IDB_FOLDERS = [`${IDB_NAME}.leveldb`, `${IDB_NAME}.blob`];
const MAX_SNAPSHOT_INDEX = 100;
// The DataStore key of the triggers, as Chromium writes it in the DB manifest (UTF-16BE)
const TRIGGERS_KEY_UTF16BE = Buffer.from("SolsRadar_Triggers", "utf16le").swap16();

const backupsDir = () => path.join(DATA_DIR, "SolRadar", "backups");
const discordIdbDir = () => path.join(app.getPath("appData"), "discord", "IndexedDB");

function snapshotIdbDir(index: number): string {
    const dir = discordIdbDir();
    return `\\\\?\\GLOBALROOT\\Device\\HarddiskVolumeShadowCopy${index}\\${path.relative(path.parse(dir).root, dir)}`;
}

async function backupFiles(): Promise<string[]> {
    const names = await fs.promises.readdir(backupsDir()).catch(() => [] as string[]);
    return names.filter(n => BACKUP_FILE_RE.test(n)).sort();
}

/**
 * Saves a backup file and keeps the 10 newest. Skipped (false) when the newest one is under 6 hours old, unless `force`.
 * The renderer decides what to back up; the file is written to a temp name first, so it is never half written.
 */
export async function writeBackup(_: IpcMainInvokeEvent, json: string, force = false): Promise<boolean> {
    if (typeof json !== "string") throw new Error("Invalid argument: json must be a string.");
    const dir = backupsDir();
    await fs.promises.mkdir(dir, { recursive: true });

    const files = await backupFiles();
    if (!force && files.length) {
        const { mtimeMs } = await fs.promises.stat(path.join(dir, files[files.length - 1]));
        if (Date.now() - mtimeMs < BACKUP_MIN_AGE_MS) return false;
    }

    const d = new Date();
    const pad = (n: number) => String(n).padStart(2, "0");
    const name = `solradar-backup-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}.json`;
    const tmp = path.join(dir, `${name}.tmp`);
    await fs.promises.writeFile(tmp, json);
    await fs.promises.rename(tmp, path.join(dir, name));

    const all = [...new Set([...files, name])].sort();
    for (const old of all.slice(0, -BACKUP_KEEP)) await fs.promises.unlink(path.join(dir, old)).catch(() => { });
    return true;
}

/** The backup files, newest first, with their text. */
export async function readBackups(_: IpcMainInvokeEvent): Promise<{ file: string; text: string; }[]> {
    const dir = backupsDir();
    const out: { file: string; text: string; }[] = [];
    for (const file of (await backupFiles()).reverse()) {
        try {
            out.push({ file, text: await fs.promises.readFile(path.join(dir, file), "utf8") });
        } catch (err) {
            logger.error(`Could not read backup ${file}:`, err);
        }
    }
    return out;
}

export type RestorePoint = {
    /** The number in HarddiskVolumeShadowCopy<N> */
    index: number;
    /** Epoch ms of the newest file in the snapshot's database folder */
    date: number;
    hasData: boolean;
};

/** Windows restore points (shadow copies) that have Discord's IndexedDB. Found by probing, which needs no admin rights. */
export async function listRestorePoints(_: IpcMainInvokeEvent): Promise<RestorePoint[]> {
    if (process.platform !== "win32") return [];

    const out: RestorePoint[] = [];
    for (let index = 1; index <= MAX_SNAPSHOT_INDEX; index++) {
        const db = path.join(snapshotIdbDir(index), IDB_FOLDERS[0]);
        try {
            let date = 0;
            let hasData = false;
            for (const name of await fs.promises.readdir(db)) {
                const full = path.join(db, name);
                date = Math.max(date, (await fs.promises.stat(full)).mtimeMs);
                if (!hasData && name.startsWith("MANIFEST-")) hasData = (await fs.promises.readFile(full)).includes(TRIGGERS_KEY_UTF16BE);
            }
            out.push({ index, date, hasData });
        } catch { } // no snapshot with this number, or no Discord database in it
    }
    return out.sort((a, b) => b.date - a.date);
}

/**
 * Swaps Discord's IndexedDB for the one in a restore point. A hidden PowerShell does it after Discord has closed,
 * then starts Discord again. Discord is closed right after the script starts.
 */
export async function restoreFromRestorePoint(_: IpcMainInvokeEvent, index: number): Promise<{ ok: true; } | { ok: false; error: string; }> {
    if (process.platform !== "win32") return { ok: false, error: "Windows only." };
    if (!Number.isInteger(index) || index < 1 || index > MAX_SNAPSHOT_INDEX) return { ok: false, error: "Invalid restore point." };

    const snapshotDir = snapshotIdbDir(index);
    if (!fs.existsSync(path.join(snapshotDir, IDB_FOLDERS[0]))) return { ok: false, error: "That restore point is gone." };

    const discordExe = path.join(process.env.LOCALAPPDATA ?? path.join(os.homedir(), "AppData", "Local"), "Discord", "Update.exe");
    if (!fs.existsSync(discordExe)) return { ok: false, error: "Discord's Update.exe was not found." };

    try {
        const scriptPath = path.join(os.tmpdir(), `solradar-recovery-${Date.now()}.ps1`);
        const script = buildRecoveryScript({ dbDir: discordIdbDir(), snapshotDir, folders: IDB_FOLDERS, discordExe, logPath: `${scriptPath}.log` });
        // The BOM makes Windows PowerShell read the file as UTF-8, so a non-ASCII user name survives
        await fs.promises.writeFile(scriptPath, "﻿" + script);
        await spawnDetached("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden", "-File", scriptPath], true);
    } catch (err) {
        logger.error("Could not start the recovery script:", err);
        return { ok: false, error: (err as Error).message };
    }

    // Lets this answer reach the renderer before Discord closes
    setTimeout(() => app.quit(), 300);
    return { ok: true };
}

// Runs once and answers one JSON line per command. Compiling the Win32 helper takes about a second, so it stays alive between clicks.
const INPUT_HOST_SCRIPT = `
$ErrorActionPreference = 'Stop'
# UTF-8 both ways. The default code page turns symbols the OCR reads, like the play triangle, into control characters that break the JSON.
[Console]::InputEncoding = New-Object System.Text.UTF8Encoding $false
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Text;
using System.Threading;
using System.Runtime.InteropServices;
public static class W {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr context);
  [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr h, int i);
  [DllImport("user32.dll")] public static extern int SetWindowLong(IntPtr h, int i, int v);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc p, IntPtr l);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr h, ref POINT p);
  [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(POINT p);
  [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr h, uint flags);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr h);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p);
  [DllImport("user32.dll")] public static extern short GetAsyncKeyState(int k);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint dx, uint dy, uint d, UIntPtr e);
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr e);
  [DllImport("user32.dll")] static extern uint MapVirtualKey(uint code, uint type);
  [DllImport("user32.dll")] static extern short VkKeyScan(char c);

  [StructLayout(LayoutKind.Sequential)] struct MONITORINFO { public int Size; public RECT Monitor, Work; public uint Flags; }
  [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr h, uint flags);
  [DllImport("user32.dll")] static extern bool GetMonitorInfo(IntPtr m, ref MONITORINFO i);

  // The whole monitor that window is on. The kept frame stays as it is.
  public static string ScreenJpeg(IntPtr h, int w, int q) {
    MONITORINFO i = new MONITORINFO(); i.Size = Marshal.SizeOf(typeof(MONITORINFO));
    if (!GetMonitorInfo(MonitorFromWindow(h, 2), ref i)) throw new Exception("No monitor found");
    RECT r = i.Monitor;
    using (Bitmap b = new Bitmap(r.R - r.L, r.B - r.T, PixelFormat.Format24bppRgb)) {
      using (Graphics g = Graphics.FromImage(b)) { g.CopyFromScreen(r.L, r.T, 0, 0, b.Size); }
      return Jpeg(b, Math.Min(w, b.Width), q);
    }
  }

  // The process of the window on top of the game where ClientVisible looks: 0 when nothing is on top, -1 when no window is there at all, as on a locked PC
  public static long CoveredBy(IntPtr root, int x, int y, int w, int h) {
    int[,] pts = { { 50, 50 }, { 10, 10 }, { 90, 10 }, { 10, 90 }, { 90, 90 } };
    for (int i = 0; i < 5; i++) {
      POINT p; p.X = x + w * pts[i, 0] / 100; p.Y = y + h * pts[i, 1] / 100;
      IntPtr hit = WindowFromPoint(p);
      if (hit == IntPtr.Zero) return -1;
      if (GetAncestor(hit, 2) != root) { uint pid; GetWindowThreadProcessId(hit, out pid); return pid; }
    }
    return 0;
  }

  // True when the top window at the center and at 10% / 90% of each axis of the client rect is Roblox itself
  public static bool ClientVisible(IntPtr root, int x, int y, int w, int h) {
    int[,] pts = { { 10, 10 }, { 90, 10 }, { 10, 90 }, { 90, 90 }, { 50, 50 } };
    for (int i = 0; i < 5; i++) {
      POINT p; p.X = x + w * pts[i, 0] / 100; p.Y = y + h * pts[i, 1] / 100;
      IntPtr hit = WindowFromPoint(p);
      if (hit == IntPtr.Zero || GetAncestor(hit, 2) != root) return false;
    }
    return true;
  }

  // --- Real input hook ---
  // Runs on its own thread with a message loop. Callbacks stay trivial: a fast mouse sends about 1000 events a second and Windows drops slow hooks.
  public delegate IntPtr HookProc(int code, IntPtr w, IntPtr l);
  [StructLayout(LayoutKind.Sequential)] struct MSG { public IntPtr h; public uint m; public IntPtr w, l; public uint t; public int x, y; }
  [DllImport("user32.dll")] static extern IntPtr SetWindowsHookEx(int id, HookProc p, IntPtr mod, uint tid);
  [DllImport("user32.dll")] static extern bool UnhookWindowsHookEx(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr CallNextHookEx(IntPtr h, int c, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern int GetMessage(out MSG m, IntPtr h, uint a, uint b);
  [DllImport("user32.dll")] static extern bool PeekMessage(out MSG m, IntPtr h, uint a, uint b, uint remove);
  [DllImport("user32.dll")] static extern bool PostThreadMessage(uint tid, uint m, IntPtr w, IntPtr l);
  [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
  [DllImport("kernel32.dll")] static extern IntPtr GetModuleHandle(string n);

  public static volatile bool Armed;
  public static volatile bool UserBack;
  // Set when a purchase window was seen. Cleared only by arm, like UserBack.
  public static volatile bool PurchaseSeen;
  public static long LastRealMs;
  // Real input before this does not count: the hand is still on the mouse after the click that started it all
  public static long GraceUntilMs;
  public static bool InGrace { get { return NowMs() < GraceUntilMs; } }
  public static long HookSeen;
  public static volatile bool HookInstalled;
  static uint hookTid;

  public static long NowMs() { return (DateTime.UtcNow.Ticks - 621355968000000000L) / 10000; }

  static void Seen(bool injected) {
    HookSeen++;
    if (injected) return;
    LastRealMs = NowMs();
    if (Armed && !InGrace) { UserBack = true; StopHook(); }
  }

  public static void StartHook() {
    if (HookInstalled) return;
    ManualResetEvent ready = new ManualResetEvent(false);
    Thread t = new Thread(delegate() {
      hookTid = GetCurrentThreadId();
      // Creates this thread's message queue, so a WM_QUIT posted right after ready.Set() is not lost
      MSG first;
      PeekMessage(out first, IntPtr.Zero, 0, 0, 0);
      // MSLLHOOKSTRUCT.flags is at byte 12 (LLMHF_INJECTED = 1), KBDLLHOOKSTRUCT.flags at byte 8 (LLKHF_INJECTED = 0x10)
      HookProc mp = delegate(int c, IntPtr w, IntPtr l) {
        if (c >= 0) Seen((Marshal.ReadInt32(l, 12) & 1) != 0);
        return CallNextHookEx(IntPtr.Zero, c, w, l);
      };
      HookProc kp = delegate(int c, IntPtr w, IntPtr l) {
        if (c >= 0) Seen((Marshal.ReadInt32(l, 8) & 0x10) != 0);
        return CallNextHookEx(IntPtr.Zero, c, w, l);
      };
      IntPtr mod = GetModuleHandle(null);
      IntPtr hm = SetWindowsHookEx(14, mp, mod, 0);
      IntPtr hk = SetWindowsHookEx(13, kp, mod, 0);
      HookInstalled = hm != IntPtr.Zero && hk != IntPtr.Zero;
      ready.Set();
      MSG m;
      while (GetMessage(out m, IntPtr.Zero, 0, 0) > 0) { }
      UnhookWindowsHookEx(hm); UnhookWindowsHookEx(hk);
      GC.KeepAlive(mp); GC.KeepAlive(kp);
    });
    t.IsBackground = true;
    t.Start();
    // A hook thread that dies before signalling must not hang the helper. HookInstalled stays false then.
    ready.WaitOne(5000);
  }

  // Only posts the quit, so it is safe inside a hook callback. The thread removes the hooks itself.
  public static void StopHook() {
    HookInstalled = false;
    PostThreadMessage(hookTid, 0x12, IntPtr.Zero, IntPtr.Zero);
  }

  // --- Keys ---
  // Scan codes matter: Roblox ignores keys sent with a zero scan code.
  public static void Key(int vk, bool up) {
    keybd_event((byte)vk, (byte)MapVirtualKey((uint)vk, 0), up ? 2u : 0u, UIntPtr.Zero);
  }

  // Every tap checks that the window is still in front, so a pop-up that steals focus never gets the keys
  static bool Tap(IntPtr win, int vk, int holdMs) {
    if (GetForegroundWindow() != win) return false;
    Key(vk, false); Thread.Sleep(holdMs); Key(vk, true); Thread.Sleep(15);
    return true;
  }

  public static bool TapKey(IntPtr win, int vk) { return Tap(win, vk, 30); }

  // Returns 0 when done, 1 when the user touched the mouse or keyboard half way, 2 when the window lost focus
  public static int TypeText(IntPtr win, string text, bool clear, bool enter) {
    if (clear) {
      if (GetForegroundWindow() != win) return 2;
      // Roblox reads keys once per frame, so a Ctrl+A with no hold can be missed and leave the old text
      Key(0x11, false);
      try { Thread.Sleep(30); Key(0x41, false); Thread.Sleep(30); Key(0x41, true); Thread.Sleep(30); } finally { Key(0x11, true); }
      Thread.Sleep(60);
      for (int i = 0; i < 20; i++) { if (UserBack) return 1; if (!Tap(win, 0x08, 20)) return 2; }
    }
    foreach (char ch in text) {
      if (UserBack) return 1;
      short scan = VkKeyScan(ch);
      if (scan == -1) continue;
      bool shift = (scan & 0x100) != 0;
      if (GetForegroundWindow() != win) return 2;
      if (shift) Key(0x10, false);
      bool ok;
      try { ok = Tap(win, scan & 0xff, 30); } finally { if (shift) Key(0x10, true); }
      if (!ok) return 2;
    }
    if (enter) { if (UserBack) return 1; if (!Tap(win, 0x0D, 30)) return 2; }
    return 0;
  }

  // --- Frames and images ---
  static Bitmap cur, prev;
  static byte[] curBytes, prevBytes, keptBytes;
  static int keptStride, keptW, keptH, keptId;
  static int curStride, prevStride;
  static int curId, prevId, lastId;
  static readonly Dictionary<string, Bitmap> templates = new Dictionary<string, Bitmap>();
  static readonly Dictionary<string, byte[]> templateBytes = new Dictionary<string, byte[]>();
  static readonly Dictionary<string, int> templateStrides = new Dictionary<string, int>();

  public static int FrameId { get { return curId; } }
  public static int FrameW { get { return cur == null ? 0 : cur.Width; } }
  public static int FrameH { get { return cur == null ? 0 : cur.Height; } }
  public static bool HasTemplate(string id) { return templates.ContainsKey(id); }

  public static int Snap(int x, int y, int w, int h) {
    Bitmap b = new Bitmap(w, h, PixelFormat.Format24bppRgb);
    try {
      using (Graphics g = Graphics.FromImage(b)) { g.CopyFromScreen(x, y, 0, 0, new Size(w, h)); }
    } catch { b.Dispose(); throw; }
    int stride;
    byte[] bytes = Bytes(b, out stride);
    if (prev != null) prev.Dispose();
    prev = cur; prevId = curId; prevBytes = curBytes; prevStride = curStride;
    cur = b; curId = ++lastId; curBytes = bytes; curStride = stride;
    return curId;
  }

  public static string FramePng() {
    using (MemoryStream ms = new MemoryStream()) { cur.Save(ms, ImageFormat.Png); return Convert.ToBase64String(ms.ToArray()); }
  }

  public static string FrameJpeg(int w, int q) { return Jpeg(cur, w, q); }

  static string Jpeg(Bitmap from, int w, int q) {
    int h = Math.Max(1, (int)Math.Round((double)from.Height * w / from.Width));
    using (Bitmap small = new Bitmap(w, h, PixelFormat.Format24bppRgb)) {
      using (Graphics g = Graphics.FromImage(small)) {
        g.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.HighQualityBicubic;
        g.DrawImage(from, 0, 0, w, h);
      }
      ImageCodecInfo codec = null;
      foreach (ImageCodecInfo c in ImageCodecInfo.GetImageEncoders()) { if (c.FormatID == ImageFormat.Jpeg.Guid) { codec = c; break; } }
      using (EncoderParameters ps = new EncoderParameters(1)) using (MemoryStream ms = new MemoryStream()) {
        ps.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, (long)Math.Max(0, Math.Min(100, q)));
        small.Save(ms, codec, ps);
        return Convert.ToBase64String(ms.ToArray());
      }
    }
  }

  static int Px(double pct, int size) { return (int)Math.Round(pct * size / 100.0); }

  public static string Pixel(double fx, double fy) {
    int x = Math.Max(0, Math.Min(cur.Width - 1, Px(fx, cur.Width)));
    int y = Math.Max(0, Math.Min(cur.Height - 1, Px(fy, cur.Height)));
    Color c = cur.GetPixel(x, y);
    return string.Format("#{0:x2}{1:x2}{2:x2}", c.R, c.G, c.B);
  }

  // Returns the loaded width and height
  public static int[] LoadTemplate(string id, byte[] png, double scale) {
    Bitmap b;
    using (MemoryStream ms = new MemoryStream(png)) using (Bitmap src = new Bitmap(ms)) {
      if (scale == 1) {
        b = new Bitmap(src.Width, src.Height, PixelFormat.Format24bppRgb);
        using (Graphics g = Graphics.FromImage(b)) { g.DrawImage(src, 0, 0, src.Width, src.Height); }
      } else {
        int w = Math.Max(4, (int)Math.Round(src.Width * scale)), h = Math.Max(4, (int)Math.Round(src.Height * scale));
        b = new Bitmap(w, h, PixelFormat.Format24bppRgb);
        using (Graphics g = Graphics.FromImage(b)) {
          g.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.HighQualityBicubic;
          g.PixelOffsetMode = System.Drawing.Drawing2D.PixelOffsetMode.HighQuality;
          using (ImageAttributes edges = new ImageAttributes()) {
            // Without it the border pixels blend with the transparent outside
            edges.SetWrapMode(System.Drawing.Drawing2D.WrapMode.TileFlipXY);
            g.DrawImage(src, new Rectangle(0, 0, w, h), 0, 0, src.Width, src.Height, GraphicsUnit.Pixel, edges);
          }
        }
      }
    }
    Bitmap old;
    if (templates.TryGetValue(id, out old)) old.Dispose();
    templates[id] = b;
    int stride;
    templateBytes[id] = Bytes(b, out stride);
    templateStrides[id] = stride;
    return new int[] { b.Width, b.Height };
  }

  static byte[] Bytes(Bitmap b, out int stride) {
    BitmapData d = b.LockBits(new Rectangle(0, 0, b.Width, b.Height), ImageLockMode.ReadOnly, PixelFormat.Format24bppRgb);
    stride = d.Stride;
    byte[] buf = new byte[d.Stride * b.Height];
    Marshal.Copy(d.Scan0, buf, 0, buf.Length);
    b.UnlockBits(d);
    return buf;
  }

  // Zero-mean normalized cross-correlation per channel, averaged. 1 = same picture, and an even brightness shift behind it does not matter.
  // Tries every position of the template inside the window (x0, y0, x1, y1 exclusive) and keeps the best into res (score, x, y).
  static void Ncc(byte[] h, int hs, byte[] t, int ts, int tw, int th, int x0, int y0, int x1, int y1, int step, double[] res) {
    int n = 0;
    double tm0 = 0, tm1 = 0, tm2 = 0, tq0 = 0, tq1 = 0, tq2 = 0;
    for (int y = 0; y < th; y += step) for (int x = 0; x < tw; x += step) {
      int ti = y * ts + x * 3;
      tm0 += t[ti]; tm1 += t[ti + 1]; tm2 += t[ti + 2];
      tq0 += t[ti] * t[ti]; tq1 += t[ti + 1] * t[ti + 1]; tq2 += t[ti + 2] * t[ti + 2];
      n++;
    }
    tm0 /= n; tm1 /= n; tm2 /= n;
    double ts0 = Math.Sqrt(Math.Max(1e-6, tq0 / n - tm0 * tm0));
    double ts1 = Math.Sqrt(Math.Max(1e-6, tq1 / n - tm1 * tm1));
    double ts2 = Math.Sqrt(Math.Max(1e-6, tq2 / n - tm2 * tm2));
    for (int oy = y0; oy + th <= y1; oy += step) {
      for (int ox = x0; ox + tw <= x1; ox += step) {
        double s0 = 0, s1 = 0, s2 = 0, q0 = 0, q1 = 0, q2 = 0, c0 = 0, c1 = 0, c2 = 0;
        for (int y = 0; y < th; y += step) {
          int hr = (oy + y) * hs + ox * 3, tr = y * ts;
          for (int x = 0; x < tw; x += step) {
            int hi = hr + x * 3, ti = tr + x * 3;
            int a = h[hi], b = h[hi + 1], c = h[hi + 2];
            s0 += a; s1 += b; s2 += c;
            q0 += a * a; q1 += b * b; q2 += c * c;
            c0 += a * (t[ti] - tm0); c1 += b * (t[ti + 1] - tm1); c2 += c * (t[ti + 2] - tm2);
          }
        }
        double m0 = s0 / n, m1 = s1 / n, m2 = s2 / n;
        double r0 = c0 / (n * Math.Sqrt(Math.Max(1e-6, q0 / n - m0 * m0)) * ts0);
        double r1 = c1 / (n * Math.Sqrt(Math.Max(1e-6, q1 / n - m1 * m1)) * ts1);
        double r2 = c2 / (n * Math.Sqrt(Math.Max(1e-6, q2 / n - m2 * m2)) * ts2);
        double score = (r0 + r1 + r2) / 3;
        if (score > res[0]) { res[0] = score; res[1] = ox; res[2] = oy; }
      }
    }
  }

  // Area and grid are in percent of the frame. Cell i starts at fx + i * pitch (pitch may be negative) and is |pitch| wide. Returns score, x, y (x, y in percent).
  public static double[] FindImage(string id, double ax, double ay, double aw, double ah, bool grid, double fx, double pitch, int cells) {
    Bitmap tpl = templates[id];
    int hs = curStride, ts = templateStrides[id];
    byte[] h = curBytes; byte[] t = templateBytes[id];
    int fw = cur.Width, fh = cur.Height;
    double[] res = new double[] { -2, 0, 0 };
    if (!grid) {
      Ncc(h, hs, t, ts, tpl.Width, tpl.Height, Math.Max(0, Px(ax, fw)), Math.Max(0, Px(ay, fh)), Math.Min(fw, Px(ax + aw, fw)), Math.Min(fh, Px(ay + ah, fh)), 2, res);
    } else {
      int wy = Math.Max(0, Px(ay, fh)), wy1 = Math.Min(fh, Px(ay + ah, fh));
      // Each cell is searched half a cell further on both sides, so a spacing a few pixels off does not add up to a miss on far cells
      int width = Math.Abs(Px(pitch, fw)), margin = width / 2;
      for (int i = 0; i < cells; i++) {
        int left = Px(fx + i * pitch, fw);
        Ncc(h, hs, t, ts, tpl.Width, tpl.Height, Math.Max(0, left - margin), wy, Math.Min(fw, left + width + margin), wy1, 1, res);
      }
    }
    res[1] = Math.Round(res[1] * 100.0 / fw, 2); res[2] = Math.Round(res[2] * 100.0 / fh, 2);
    return res;
  }

  public static bool HasFrame(int id) { return id == curId || (prev != null && id == prevId) || (keptBytes != null && id == keptId); }

  // Keeps the current frame as a baseline that later snapshots do not push out
  public static int Keep() { keptBytes = curBytes; keptStride = curStride; keptW = cur.Width; keptH = cur.Height; keptId = curId; return keptId; }

  // The share of pixels in the area whose "bright" state (min of R, G, B above 200, like white text) differs from an earlier frame
  public static double BrightDiff(int since, double ax, double ay, double aw, double ah) {
    byte[] a; int s1, ow, oh;
    if (keptBytes != null && since == keptId) { a = keptBytes; s1 = keptStride; ow = keptW; oh = keptH; }
    else if (since == curId) { a = curBytes; s1 = curStride; ow = cur.Width; oh = cur.Height; }
    else { a = prevBytes; s1 = prevStride; ow = prev.Width; oh = prev.Height; }
    if (ow != cur.Width || oh != cur.Height) return -1;
    byte[] b = curBytes;
    int x0 = Math.Max(0, Px(ax, cur.Width)), y0 = Math.Max(0, Px(ay, cur.Height));
    int x1 = Math.Min(cur.Width, Px(ax + aw, cur.Width)), y1 = Math.Min(cur.Height, Px(ay + ah, cur.Height));
    long changed = 0, count = 0;
    for (int y = y0; y < y1; y++) {
      for (int x = x0; x < x1; x++) {
        int i = y * s1 + x * 3, j = y * curStride + x * 3;
        bool was = Math.Min(a[i], Math.Min(a[i + 1], a[i + 2])) > 200;
        bool now = Math.Min(b[j], Math.Min(b[j + 1], b[j + 2])) > 200;
        if (was != now) changed++;
        count++;
      }
    }
    return count == 0 ? 0 : changed / (double)count;
  }

  // Mean absolute difference over the RGB bytes of the area, between an earlier frame and the current one
  public static double FrameDiff(int since, double ax, double ay, double aw, double ah) {
    Bitmap old = since == curId ? cur : prev;
    if (old.Width != cur.Width || old.Height != cur.Height) return -1;
    int s1 = since == curId ? curStride : prevStride;
    byte[] a = since == curId ? curBytes : prevBytes; byte[] b = curBytes;
    int x0 = Math.Max(0, Px(ax, cur.Width)), y0 = Math.Max(0, Px(ay, cur.Height));
    int x1 = Math.Min(cur.Width, Px(ax + aw, cur.Width)), y1 = Math.Min(cur.Height, Px(ay + ah, cur.Height));
    long sum = 0, count = 0;
    for (int y = y0; y < y1; y++) {
      int row = y * s1;
      for (int i = x0 * 3; i < x1 * 3; i++) { sum += Math.Abs(a[row + i] - b[row + i]); count++; }
    }
    return count == 0 ? 0 : sum / (double)count;
  }

  // Crops a rectangle of a picture, scales it and returns BGRA bytes for the OCR engine.
  static byte[] CropBgra(Bitmap src, int x0, int y0, int cw, int ch, double scale, out int ow, out int oh) {
    ow = Math.Max(1, (int)(cw * scale)); oh = Math.Max(1, (int)(ch * scale));
    byte[] buf = new byte[ow * oh * 4];
    using (Bitmap b = new Bitmap(ow, oh, PixelFormat.Format32bppArgb)) {
      using (Graphics g = Graphics.FromImage(b)) {
        g.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.HighQualityBicubic;
        g.DrawImage(src, new Rectangle(0, 0, ow, oh), new Rectangle(x0, y0, cw, ch), GraphicsUnit.Pixel);
      }
      BitmapData d = b.LockBits(new Rectangle(0, 0, ow, oh), ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
      for (int y = 0; y < oh; y++) Marshal.Copy(IntPtr.Add(d.Scan0, y * d.Stride), buf, y * ow * 4, ow * 4);
      b.UnlockBits(d);
    }
    return buf;
  }

  // The purchase check reads x 25%-75%, y 15%-85% of the client, where Roblox centers its purchase window.
  // A small window is scaled up so the text stays readable.
  static byte[] PurchaseBytes(Bitmap src, out int ow, out int oh) {
    int fw = src.Width, fh = src.Height;
    int x0 = Px(25, fw), y0 = Px(15, fh);
    int cw = Math.Max(1, Px(75, fw) - x0), ch = Math.Max(1, Px(85, fh) - y0);
    return CropBgra(src, x0, y0, cw, ch, cw >= 900 ? 1.0 : 2.0, out ow, out oh);
  }

  // Copies the client straight from the screen. It never touches the frame kept for looks.
  public static byte[] PurchaseScreen(int x, int y, int w, int h, out int ow, out int oh) {
    using (Bitmap b = new Bitmap(w, h, PixelFormat.Format24bppRgb)) {
      using (Graphics g = Graphics.FromImage(b)) { g.CopyFromScreen(x, y, 0, 0, new Size(w, h)); }
      return PurchaseBytes(b, out ow, out oh);
    }
  }

  public static byte[] PurchaseFile(string path, out int ow, out int oh) {
    using (Bitmap b = new Bitmap(path)) { return PurchaseBytes(b, out ow, out oh); }
  }

  // Crops the area from the current frame, scales it and returns BGRA bytes for the OCR engine.
  // invert: dark text on white from the brightest channel (keeps colored text as light as white text).
  // stretch: the same, after stretching the crop's own brightness range to 0..255.
  public static byte[] OcrPrep(double ax, double ay, double aw, double ah, double scale, string prep, out int ow, out int oh) {
    int fw = cur.Width, fh = cur.Height;
    int x0 = Math.Max(0, Math.Min(fw - 1, Px(ax, fw))), y0 = Math.Max(0, Math.Min(fh - 1, Px(ay, fh)));
    int cw = Math.Max(1, Math.Min(fw, Px(ax + aw, fw)) - x0), ch = Math.Max(1, Math.Min(fh, Px(ay + ah, fh)) - y0);
    byte[] buf = CropBgra(cur, x0, y0, cw, ch, scale, out ow, out oh);
    if (prep != "none") {
      int lo = 255, hi = 0;
      if (prep == "stretch") {
        for (int i = 0; i < buf.Length; i += 4) {
          int v = Math.Max(buf[i], Math.Max(buf[i + 1], buf[i + 2]));
          if (v < lo) lo = v; if (v > hi) hi = v;
        }
      } else { lo = 0; hi = 255; }
      int range = Math.Max(1, hi - lo);
      for (int i = 0; i < buf.Length; i += 4) {
        int v = 255 - (Math.Max(buf[i], Math.Max(buf[i + 1], buf[i + 2])) - lo) * 255 / range;
        buf[i] = buf[i + 1] = buf[i + 2] = (byte)v;
      }
    }
    for (int i = 3; i < buf.Length; i += 4) buf[i] = 255;
    return buf;
  }

  public static IntPtr FindRobloxWindow(uint pid) {
    IntPtr found = IntPtr.Zero;
    EnumWindows(delegate(IntPtr h, IntPtr l) {
      uint p; GetWindowThreadProcessId(h, out p);
      if (p != pid || !IsWindowVisible(h)) return true;
      StringBuilder sb = new StringBuilder(64); GetWindowText(h, sb, 64);
      if (sb.ToString() == "Roblox") { found = h; return false; }
      return true;
    }, IntPtr.Zero);
    return found;
  }
}
'@
# Real pixels on every monitor, also after the Windows scale changes. The older call keeps the scale from the start of the process,
# so after a change Windows shows it a smaller or bigger screen and every size and picture is wrong.
$perMonitor = $false
try { $perMonitor = [W]::SetProcessDpiAwarenessContext([IntPtr]::new(-4)) } catch { }
if (-not $perMonitor) { [W]::SetProcessDPIAware() | Out-Null }

# --- Windows OCR ---
# Loaded once, and allowed to fail: without WinRT or an OCR language the helper still serves clicks and images, and readText reports why.
$script:ocr = $null
$script:ocrError = 'OCR is not loaded'
$script:asTask = $null

function InitOcr() {
  try {
    Add-Type -AssemblyName System.Runtime.WindowsRuntime
    $null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
    $null = [Windows.Media.Ocr.OcrResult, Windows.Foundation, ContentType = WindowsRuntime]
    $null = [Windows.Graphics.Imaging.SoftwareBitmap, Windows.Foundation, ContentType = WindowsRuntime]
    $null = [Windows.Globalization.Language, Windows.Globalization, ContentType = WindowsRuntime]
    $script:asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -like 'IAsyncOperation*' } | Select-Object -First 1
    $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage((New-Object Windows.Globalization.Language 'en-US'))
    if (-not $engine) { $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages() }
    if (-not $engine) { throw 'No OCR language is installed' }
    $script:ocr = $engine
  } catch { $script:ocrError = $_.Exception.Message }
}

function Await($op, [Type]$t) {
  $task = $script:asTask.MakeGenericMethod($t).Invoke($null, @($op))
  if (-not $task.Wait(5000)) { throw 'OCR took too long' }
  return $task.Result
}

function ReadOne($a, $v) {
  $w = 0; $h = 0
  $bytes = [W]::OcrPrep([double]$a.x, [double]$a.y, [double]$a.w, [double]$a.h, [double]$v.scale, [string]$v.prep, [ref]$w, [ref]$h)
  if ($w -gt [Windows.Media.Ocr.OcrEngine]::MaxImageDimension -or $h -gt [Windows.Media.Ocr.OcrEngine]::MaxImageDimension) { return '' }
  return (OcrBytes $bytes $w $h)
}

function OcrBytes($bytes, $w, $h) {
  $buffer = [System.Runtime.InteropServices.WindowsRuntime.WindowsRuntimeBufferExtensions]::AsBuffer($bytes)
  $soft = [Windows.Graphics.Imaging.SoftwareBitmap]::CreateCopyFromBuffer($buffer, [Windows.Graphics.Imaging.BitmapPixelFormat]::Bgra8, $w, $h)
  try { $res = Await ($script:ocr.RecognizeAsync($soft)) ([Windows.Media.Ocr.OcrResult]) } finally { $soft.Dispose() }
  return (($res.Lines | ForEach-Object { $_.Text }) -join ' ')
}

# --- Purchase guard ---
# Roblox shows its purchase window in the middle of the client. Any of these words there means no input may go to the game.
$script:purchaseWords = @('buy', 'robux', 'purchase', 'payment', 'terms of use', 'premium')

function PurchaseRead($bytes, $w, $h) {
  $text = [string](OcrBytes $bytes $w $h)
  $low = $text.ToLowerInvariant()
  $word = $null
  foreach ($k in $script:purchaseWords) { if ($low.Contains($k)) { $word = $k; break } }
  $clip = if ($text.Length -gt 120) { $text.Substring(0, 120) } else { $text }
  return @{ shown = ($null -ne $word); text = $text; detail = $(if ($word) { "the window text has '$word': $clip" } else { 'no purchase text' }) }
}

# Fails closed: when the window cannot be captured or read, a purchase window cannot be ruled out, so it counts as shown
function PurchaseShown($procId) {
  try {
    $info = Info $procId
    if (-not $info.found) { return @{ shown = $false; text = ''; detail = 'No Roblox window found' } }
    # A minimized window shows nothing. Input that restores it checks again once it is back.
    if ($info.minimized) { return @{ shown = $false; text = ''; detail = 'Roblox is minimized' } }
    if (-not $script:ocr) { return @{ shown = $true; text = ''; detail = "OCR is not available, so a purchase window cannot be ruled out: $($script:ocrError)" } }
    if ($info.w -le 0 -or $info.h -le 0) { return @{ shown = $true; text = ''; detail = 'The Roblox window has no size, so a purchase window cannot be ruled out' } }
    $w = 0; $h = 0
    $bytes = [W]::PurchaseScreen($info.x, $info.y, $info.w, $info.h, [ref]$w, [ref]$h)
    return (PurchaseRead $bytes $w $h)
  } catch {
    return @{ shown = $true; text = ''; detail = "The check failed, so a purchase window cannot be ruled out: $($_.Exception.Message)" }
  }
}

# Returns the result to send instead of the input, or $null when the input may go on
function PurchaseGuard($procId) {
  if ([W]::PurchaseSeen) { return @{ ok = $true; purchase = $true; detail = 'a purchase window was seen earlier in this run' } }
  $p = PurchaseShown $procId
  if (-not $p.shown) { return $null }
  [W]::PurchaseSeen = $true
  return @{ ok = $true; purchase = $true; detail = $p.detail }
}

InitOcr

function Info($procId) {
  $h = [W]::FindRobloxWindow([uint32]$procId)
  if ($h -eq [IntPtr]::Zero) { return @{ ok = $true; found = $false } }
  $c = New-Object W+RECT
  [W]::GetClientRect($h, [ref]$c) | Out-Null
  $p = New-Object W+POINT
  [W]::ClientToScreen($h, [ref]$p) | Out-Null
  $w = $c.R - $c.L
  $ht = $c.B - $c.T
  return @{ ok = $true; found = $true; handle = $h.ToInt64(); x = $p.X; y = $p.Y; w = $w; h = $ht; maximized = [W]::IsZoomed($h); minimized = [W]::IsIconic($h); foreground = ([W]::GetForegroundWindow() -eq $h) }
}

# Another window has the front and covers Roblox
function Behind($procId) {
  $i = Info $procId
  return ($i.found -and -not $i.minimized -and -not $i.foreground -and -not [W]::ClientVisible([IntPtr]::new([long]$i.handle), $i.x, $i.y, $i.w, $i.h))
}

function Focus($info) {
  $h = [IntPtr]::new([long]$info.handle)
  # Already in front: no Alt tap and no wait, which every capture would otherwise pay
  if (-not [W]::IsIconic($h) -and [W]::GetForegroundWindow() -eq $h) { return $true }
  if ([W]::IsIconic($h)) { [W]::ShowWindow($h, 9) | Out-Null; Start-Sleep -Milliseconds 300 }
  [W]::keybd_event(0x12, 0, 0, [UIntPtr]::Zero)
  [W]::keybd_event(0x12, 0, 2, [UIntPtr]::Zero)
  [W]::SetForegroundWindow($h) | Out-Null
  Start-Sleep -Milliseconds 200
  return ([W]::GetForegroundWindow() -eq $h)
}

function Run($c) {
  $info = Info $c.pid
  if (-not $info.found) { return @{ ok = $false; error = 'No Roblox window found for that process.' } }
  switch ($c.op) {
    'info' { return $info }
    'screenJpeg' { return @{ ok = $true; jpg = [W]::ScreenJpeg([IntPtr]::new([long]$info.handle), [int]$c.w, [int]$c.q) } }
    'focus' { return @{ ok = $true; foreground = (Focus $info) } }
    'maximize' {
      if ($info.maximized) { return @{ ok = $true; changed = $false; maximized = $true } }
      [W]::ShowWindow([IntPtr]::new([long]$info.handle), 3) | Out-Null
      Start-Sleep -Milliseconds 700
      $after = Info $c.pid
      return @{ ok = $true; changed = $true; maximized = $after.maximized }
    }
    'click' {
      $fg = Focus $info
      if (-not $fg) { return @{ ok = $true; clicked = $false; foreground = $false } }
      $info = Info $c.pid
      # Focus may have brought a hidden or covered window back, so the first check could not see it
      $g = PurchaseGuard $c.pid
      if ($g) { return $g }
      $x = $info.x + [int]($info.w * $c.fx / 100)
      $y = $info.y + [int]($info.h * $c.fy / 100)
      [W]::SetCursorPos($x, $y) | Out-Null
      Start-Sleep -Milliseconds 40
      # Roblox ignores a click from a mouse that has not moved, and SetCursorPos alone sends no movement event
      [W]::mouse_event(1, 2, 1, 0, [UIntPtr]::Zero)
      Start-Sleep -Milliseconds 40
      [W]::mouse_event(1, [uint32]4294967294, [uint32]4294967295, 0, [UIntPtr]::Zero)
      Start-Sleep -Milliseconds 40
      # The waits above leave time for the user to grab the mouse or for Roblox to lose the front
      if ([W]::UserBack) { return @{ ok = $true; userBack = $true } }
      if (-not ([W]::GetForegroundWindow() -eq [IntPtr]::new([long]$info.handle))) { return @{ ok = $true; clicked = $false; foreground = $false } }
      [W]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero)
      Start-Sleep -Milliseconds 40
      [W]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero)
      return @{ ok = $true; clicked = $true; x = $x; y = $y; foreground = $true }
    }
    'key' {
      if (-not $info.foreground) { return @{ ok = $false; error = 'Roblox is not in front' } }
      if (-not [W]::TapKey([IntPtr]::new([long]$info.handle), [int]$c.vk)) { return @{ ok = $false; error = 'Roblox lost focus' } }
      return @{ ok = $true }
    }
    'type' {
      if (-not $info.foreground) { return @{ ok = $false; error = 'Roblox is not in front' } }
      $done = [W]::TypeText([IntPtr]::new([long]$info.handle), [string]$c.text, [bool]$c.clear, [bool]$c.enter)
      if ($done -eq 1) { return @{ ok = $true; userBack = $true } }
      if ($done -eq 2) { return @{ ok = $false; error = 'Roblox lost focus' } }
      return @{ ok = $true }
    }
    'snapshot' {
      # A look happens while you use the PC, so it never takes the focus or moves your cursor: it copies whatever shows where Roblox is
      if ($c.look) {
        if ($info.minimized -or $info.w -le 0 -or $info.h -le 0) { return @{ ok = $false; error = 'Roblox is minimized' } }
      } else {
        if (-not (Focus $info)) { return @{ ok = $false; error = 'Roblox is not in front' } }
        $info = Info $c.pid
        if ($info.w -le 0 -or $info.h -le 0) { return @{ ok = $false; error = 'Roblox is not in front' } }
        $park = if ($null -ne $c.park) { $c.park } else { @{ x = 1; y = 99 } }
        # Only moves the cursor, so a hover tooltip does not cover the frame. Never a click.
        # A cursor already at the park spot needs no move and no wait.
        $px = $info.x + [int]($info.w * $park.x / 100)
        $py = $info.y + [int]($info.h * $park.y / 100)
        $at = CursorNow
        if ([Math]::Abs($at.X - $px) -gt 2 -or [Math]::Abs($at.Y - $py) -gt 2) {
          [W]::SetCursorPos($px, $py) | Out-Null
          Start-Sleep -Milliseconds 60
        }
      }
      $frameId = [W]::Snap($info.x, $info.y, $info.w, $info.h)
      $res = @{ ok = $true; frameId = $frameId; w = $info.w; h = $info.h }
      if ($c.look) { $res.visible = [W]::ClientVisible([IntPtr]::new([long]$info.handle), $info.x, $info.y, $info.w, $info.h) }
      if ($c.look -and -not $res.visible) {
        $over = [W]::CoveredBy([IntPtr]::new([long]$info.handle), $info.x, $info.y, $info.w, $info.h)
        if ($over -gt 0) {
          $proc = Get-Process -Id $over -ErrorAction SilentlyContinue
          $res.coveredBy = if ($proc -and $proc.Description) { [string]$proc.Description } elseif ($proc) { [string]$proc.ProcessName } else { $null }
        }
        $res.noWindow = ($over -eq -1)
      }
      if ($c.save) { $res.png = [W]::FramePng() }
      return $res
    }
    'capture' {
      $end = [DateTime]::UtcNow.AddMilliseconds($c.timeoutMs)
      while ([DateTime]::UtcNow -lt $end -and ([W]::GetAsyncKeyState(1) -band 0x8000)) { Start-Sleep -Milliseconds 15 }
      $down = $false
      while ([DateTime]::UtcNow -lt $end) {
        $pressed = ([W]::GetAsyncKeyState(1) -band 0x8000) -ne 0
        if ($pressed) { $down = $true }
        elseif ($down) {
          $pt = New-Object W+POINT
          [W]::GetCursorPos([ref]$pt) | Out-Null
          $now = Info $c.pid
          $fx = ($pt.X - $now.x) * 100 / $now.w
          $fy = ($pt.Y - $now.y) * 100 / $now.h
          if ($fx -ge 0 -and $fx -le 100 -and $fy -ge 0 -and $fy -le 100) { return @{ ok = $true; fx = [Math]::Round($fx, 2); fy = [Math]::Round($fy, 2) } }
          $down = $false
        }
        Start-Sleep -Milliseconds 15
      }
      return @{ ok = $false; error = 'No click inside the Roblox window in time.' }
    }
  }
  return @{ ok = $false; error = 'Unknown command.' }
}

function CursorNow() {
  $pt = New-Object W+POINT
  [W]::GetCursorPos([ref]$pt) | Out-Null
  return $pt
}

# Where we left the cursor. If it is somewhere else next time, the user moved it and we must stop.
$script:last = $null

function UserMoved() {
  if ($null -eq $script:last) { return $false }
  $pt = CursorNow
  return ([Math]::Abs($pt.X - $script:last.X) -gt 4) -or ([Math]::Abs($pt.Y - $script:last.Y) -gt 4)
}

# Real input is detected by the hook, so this only checks the hook still delivers events: when it has been quiet, an injected zero move must reach it
$script:seenCount = -1
$script:seenAt = [DateTime]::UtcNow

function HookAlive() {
  # Without an armed watch there is nothing to check, and a nudge would only move the user's mouse
  if (-not [W]::Armed -or [W]::UserBack) { return [W]::HookInstalled }
  $now = [DateTime]::UtcNow
  if ([W]::HookSeen -ne $script:seenCount) { $script:seenCount = [W]::HookSeen; $script:seenAt = $now; return $true }
  if (($now - $script:seenAt).TotalSeconds -lt 30) { return $true }
  for ($try = 0; $try -lt 2; $try++) {
    $before = [W]::HookSeen
    # The same nudge a click uses, so the cursor ends where it was
    [W]::mouse_event(1, 1, 0, 0, [UIntPtr]::Zero)
    [W]::mouse_event(1, [uint32]4294967295, 0, 0, [UIntPtr]::Zero)
    Start-Sleep -Milliseconds 50
    if ([W]::HookInstalled -and [W]::HookSeen -ne $before) { $script:seenCount = [W]::HookSeen; $script:seenAt = [DateTime]::UtcNow; return $true }
    if ($try -eq 0) { [W]::StopHook(); [W]::StartHook() }
  }
  return $false
}

# These only read what is in memory, so they need no window and never move the cursor
function Memory($c) {
  switch ($c.op) {
    'pixel' {
      if ([W]::FrameId -eq 0) { return @{ ok = $false; error = 'No snapshot yet' } }
      return @{ ok = $true; rgb = [W]::Pixel([double]$c.at.x, [double]$c.at.y) }
    }
    'loadTemplate' {
      $scale = if ($null -ne $c.scale) { [double]$c.scale } else { 1.0 }
      $size = [W]::LoadTemplate([string]$c.templateId, [Convert]::FromBase64String([string]$c.png), $scale)
      return @{ ok = $true; w = $size[0]; h = $size[1] }
    }
    'findImage' {
      if ([W]::FrameId -eq 0) { return @{ ok = $false; error = 'No snapshot yet' } }
      if (-not [W]::HasTemplate([string]$c.templateId)) { return @{ ok = $false; error = 'Unknown template' } }
      $a = $c.area
      $g = $c.grid
      $r = if ($null -ne $g) { [W]::FindImage([string]$c.templateId, [double]$a.x, [double]$a.y, [double]$a.w, [double]$a.h, $true, [double]$g.first.x, [double]$g.pitchX, [int]$g.cells) }
           else { [W]::FindImage([string]$c.templateId, [double]$a.x, [double]$a.y, [double]$a.w, [double]$a.h, $false, 0.0, 0.0, 0) }
      if ($r[0] -lt -1) { return @{ ok = $false; error = 'The template does not fit the search area' } }
      return @{ ok = $true; score = [Math]::Round($r[0], 4); at = @{ x = $r[1]; y = $r[2] } }
    }
    'ocrStatus' {
      $lang = if ($script:ocr) { $script:ocr.RecognizerLanguage.LanguageTag } else { $null }
      return @{ ok = $true; ready = ($null -ne $script:ocr); language = $lang; error = $(if ($script:ocr) { $null } else { $script:ocrError }) }
    }
    'readText' {
      if (-not $script:ocr) { return @{ ok = $false; error = "OCR is not available: $($script:ocrError)" } }
      if ([W]::FrameId -eq 0) { return @{ ok = $false; error = 'No snapshot yet' } }
      $rows = New-Object System.Collections.ArrayList
      foreach ($a in $c.areas) {
        $row = New-Object System.Collections.ArrayList
        foreach ($v in $c.variants) { $row.Add((ReadOne $a $v)) | Out-Null }
        $rows.Add([string[]]$row.ToArray()) | Out-Null
      }
      return @{ ok = $true; texts = $rows.ToArray() }
    }
    'frameJpeg' {
      if ([W]::FrameId -eq 0) { return @{ ok = $false; error = 'No snapshot yet' } }
      return @{ ok = $true; jpg = [W]::FrameJpeg([int]$c.w, [int]$c.q) }
    }
    'frameDiff' {
      if ([W]::FrameId -eq 0 -or -not [W]::HasFrame([int]$c.since)) { return @{ ok = $false; error = 'That frame is no longer kept' } }
      $a = $c.area
      $d = if ($c.bright) { [W]::BrightDiff([int]$c.since, [double]$a.x, [double]$a.y, [double]$a.w, [double]$a.h) } else { [W]::FrameDiff([int]$c.since, [double]$a.x, [double]$a.y, [double]$a.w, [double]$a.h) }
      if ($d -lt 0) { return @{ ok = $false; error = 'The frames differ in size' } }
      return @{ ok = $true; diff = [Math]::Round($d, 4) }
    }
    'keepFrame' {
      if ([W]::FrameId -eq 0) { return @{ ok = $false; error = 'No snapshot yet' } }
      return @{ ok = $true; frameId = [W]::Keep() }
    }
  }
  return $null
}

function Handle($c) {
  if ($c.op -eq 'reset') { $script:last = $null; return @{ ok = $true } }
  if ($c.op -eq 'arm') {
    # The hooks only exist from here on, so input before this point never counts
    [W]::StartHook()
    [W]::GraceUntilMs = [W]::NowMs() + $(if ($null -ne $c.graceMs) { [long]$c.graceMs } else { 0 })
    [W]::UserBack = $false; [W]::PurchaseSeen = $false; [W]::Armed = $true; $script:last = $null
    $script:seenCount = -1; $script:seenAt = [DateTime]::UtcNow
    return @{ ok = $true }
  }
  if ($c.op -eq 'disarm') { [W]::Armed = $false; [W]::StopHook(); return @{ ok = $true } }
  # The overlay in edit mode: a layered window lets clicks through where it looks see-through, so they would reach the game
  if ($c.op -eq 'overlayCatch') {
    $h = [IntPtr]::new([long]$c.hwnd)
    $ex = [W]::GetWindowLong($h, -20)
    [W]::SetWindowLong($h, -20, ($ex -band (-bnot 0x80020))) | Out-Null
    return @{ ok = $true; exStyle = [W]::GetWindowLong($h, -20) }
  }
  if ($c.op -eq 'idleInfo') { return @{ ok = $true; lastRealInputAt = [W]::LastRealMs; userBack = [W]::UserBack; purchaseSeen = [W]::PurchaseSeen; armed = [W]::Armed; hookAlive = (HookAlive) } }
  $mem = Memory $c
  if ($null -ne $mem) { return $mem }
  # These two only look, and never latch
  if ($c.op -eq 'purchaseCheck') {
    $sw = [Diagnostics.Stopwatch]::StartNew()
    $p = PurchaseShown $c.pid
    return @{ ok = $true; shown = $p.shown; text = $p.text; detail = $p.detail; ms = $sw.ElapsedMilliseconds; latched = [W]::PurchaseSeen }
  }
  if ($c.op -eq 'purchaseFile') {
    if (-not $script:ocr) { return @{ ok = $false; error = "OCR is not available: $($script:ocrError)" } }
    $sw = [Diagnostics.Stopwatch]::StartNew()
    $w = 0; $h = 0
    $bytes = [W]::PurchaseFile([string]$c.path, [ref]$w, [ref]$h)
    $p = PurchaseRead $bytes $w $h
    return @{ ok = $true; shown = $p.shown; text = $p.text; detail = $p.detail; ms = $sw.ElapsedMilliseconds }
  }
  $look = ($c.op -eq 'readText') -or ($c.op -eq 'frameJpeg') -or ($c.op -eq 'screenJpeg') -or ($c.op -eq 'snapshot' -and $c.look -and $null -eq $c.park)
  $byUser = ($c.byUser -eq $true) -and ($c.op -eq 'maximize' -or $c.op -eq 'focus' -or $c.op -eq 'click')
  if (-not $look -and -not $byUser -and [W]::UserBack -and ($c.op -eq 'click' -or $c.op -eq 'maximize' -or $c.op -eq 'focus' -or $c.op -eq 'key' -or $c.op -eq 'type' -or $c.op -eq 'snapshot')) { return @{ ok = $true; userBack = $true } }
  # Next to the UserBack refusal, so no op that sends input to the game can skip it
  # A covered Roblox shows the text of another window there, so bringing it up is checked right after instead. Neither op clicks or types in the game.
  $guardAfter = $false
  if (-not $look -and ($c.op -eq 'click' -or $c.op -eq 'maximize' -or $c.op -eq 'focus' -or $c.op -eq 'key' -or $c.op -eq 'type')) {
    $guardAfter = ($c.op -eq 'maximize' -or $c.op -eq 'focus') -and -not [W]::PurchaseSeen -and (Behind $c.pid)
    if (-not $guardAfter) {
      $g = PurchaseGuard $c.pid
      if ($g) { return $g }
    }
  }
  # A snapshot only focuses and parks the cursor, so it runs no purchase check, but once a purchase window was seen it is refused like any input
  if (-not $look -and $c.op -eq 'snapshot' -and [W]::PurchaseSeen) { return @{ ok = $true; purchase = $true; detail = 'a purchase window was seen earlier in this run' } }
  if (-not $look -and -not $byUser -and $c.op -ne 'capture' -and $c.op -ne 'info' -and (UserMoved)) { return @{ ok = $true; userMoved = $true } }
  $res = Run $c
  if ($guardAfter -and -not (Behind $c.pid)) {
    $g = PurchaseGuard $c.pid
    if ($g) { $res = $g }
  }
  if (-not $look -and $c.op -ne 'capture' -and ($c.op -ne 'info' -or ($null -eq $script:last -and -not [W]::InGrace))) { $pt = CursorNow; $script:last = @{ X = $pt.X; Y = $pt.Y } }
  return $res
}

[Console]::Out.WriteLine('ready')
[Console]::Out.Flush()
while (($line = [Console]::In.ReadLine()) -ne $null) {
  try { $res = Handle ($line | ConvertFrom-Json) } catch { $res = @{ ok = $false; error = $_.Exception.Message } }
  [Console]::Out.WriteLine(($res | ConvertTo-Json -Compress -Depth 5))
  [Console]::Out.Flush()
}
`;
