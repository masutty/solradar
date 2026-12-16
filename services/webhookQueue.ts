/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// No Vencord imports here, so the node tests can load this file

export interface WebhookFile { dataUrl: string; name: string; }

export interface WebhookRequest {
    url: string;
    method: "POST" | "PATCH";
    /** The message to edit, for a PATCH. */
    messageId?: string;
    body: string;
    file?: WebhookFile;
}

export interface WebhookResult {
    ok: boolean;
    /** The HTTP status, or 0 when nothing answered. */
    status: number;
    /** The id of the message. */
    id?: string;
    /** Discord's own error code. */
    code?: number;
    error?: string;
    retryAfterMs?: number;
    /** Requests left in this bucket, and how long until it fills up again. */
    remaining?: number;
    resetAfterMs?: number;
}

export type WebhookError = Error & { status: number; code?: number; };

/** Lower goes first. A purchase window guards real money, and a snipe is worth seconds. */
export const PRIORITY = { purchase: 0, forward: 1, event: 2, edit: 3 } as const;

const MAX_TRIES = 3;
// A longer wait means the message is old news by the time it goes out
const MAX_WAIT_MS = 5 * 60_000;
const SERVER_RETRY_MS = 1000;
const MAX_WAITING = 50;
const UNKNOWN_WEBHOOK = 10015;

interface Job {
    req: WebhookRequest;
    priority: number;
    tries: number;
    resolve: (r: WebhookResult) => void;
    reject: (e: WebhookError) => void;
}

interface Lane {
    jobs: Job[];
    readyAt: number;
    busy: boolean;
    /** The line of the messages, for a line of edits: a limit on messages holds the edits too, but never the other way around. */
    behind?: Lane;
}

const failure = (message: string, status: number, code?: number): WebhookError => Object.assign(new Error(message), { status, code });

/** True when Discord may have refused the message because of its file, so it is worth one try without it. Never true for a rate limit. */
export const refusedFile = (err: unknown) => [400, 413].includes((err as WebhookError)?.status);

const keyOf = (url: string) => url.split("?")[0];

/** Sends webhook requests one at a time per webhook, in order of priority, and waits when Discord asks to. Edits have their own line, so they never hold a message. */
export function createWebhookQueue({ request, now = Date.now, sleep = ms => new Promise(r => setTimeout(r, ms)) }: {
    request: (req: WebhookRequest) => Promise<WebhookResult>;
    now?: () => number;
    sleep?: (ms: number) => Promise<unknown>;
}) {
    const lanes = new Map<string, Lane>();
    const dead = new Set<string>();

    const laneOf = (method: WebhookRequest["method"], url: string): Lane => {
        const key = `${method} ${keyOf(url)}`;
        let lane = lanes.get(key);
        if (!lane) lanes.set(key, lane = { jobs: [], readyAt: 0, busy: false, behind: method === "PATCH" ? laneOf("POST", url) : undefined });
        return lane;
    };

    const take = (lane: Lane) => {
        let best = 0;
        lane.jobs.forEach((j, i) => { if (j.priority < lane.jobs[best].priority) best = i; });
        return lane.jobs.splice(best, 1)[0];
    };

    async function attempt(lane: Lane, job: Job): Promise<void> {
        const key = keyOf(job.req.url);
        if (dead.has(key)) return job.reject(failure("This webhook no longer exists", 404, UNKNOWN_WEBHOOK));

        job.tries++;
        const res = await request(job.req).catch((err): WebhookResult => ({ ok: false, status: 0, error: (err as Error).message }));
        if (res.remaining === 0 && res.resetAfterMs) lane.readyAt = now() + Math.min(res.resetAfterMs, MAX_WAIT_MS);
        if (res.ok) return job.resolve(res);

        const error = failure(res.status ? `HTTP ${res.status}: ${res.error ?? ""}` : res.error ?? "No answer", res.status, res.code);
        if (res.status === 401 || res.code === UNKNOWN_WEBHOOK) dead.add(key);

        // With no answer the message may have arrived, so it is not sent again
        const again = res.status === 429 ? res.retryAfterMs ?? SERVER_RETRY_MS : res.status >= 500 ? SERVER_RETRY_MS * job.tries : null;
        if (again === null) return job.reject(error);
        if (res.status === 429) lane.readyAt = Math.max(lane.readyAt, now() + Math.min(again, MAX_WAIT_MS));
        else lane.readyAt = now() + again;
        if (job.tries >= MAX_TRIES || again > MAX_WAIT_MS) return job.reject(error);
        lane.jobs.unshift(job);
    }

    async function pump(lane: Lane): Promise<void> {
        if (lane.busy) return;
        lane.busy = true;
        while (lane.jobs.length) {
            const wait = Math.max(lane.readyAt, lane.behind?.readyAt ?? 0) - now();
            // Picked after the wait, so something urgent that came meanwhile goes first
            if (wait > 0) await sleep(wait);
            else await attempt(lane, take(lane));
        }
        lane.busy = false;
    }

    return {
        /** Resolves once Discord took the message. Rejects with a `WebhookError` when it gave up. */
        send(req: WebhookRequest, priority: number): Promise<WebhookResult> {
            const lane = laneOf(req.method, req.url);
            const { jobs } = lane;
            return new Promise((resolve, reject) => {
                if (jobs.length >= MAX_WAITING && priority >= PRIORITY.event) return reject(failure("Too many messages are waiting", 429));
                jobs.push({ req, priority, tries: 0, resolve, reject });
                void pump(lane);
            });
        },
    };
}
