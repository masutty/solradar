/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// No Vencord imports here, so the node tests can load this file

const GAP_MS = 5000;
const UNKNOWN_MESSAGE = 10008;

/** One message that follows something as it goes: the first state posts it, the next ones edit it. */
export interface LiveCard<S> {
    /** Shows this state at the next edit. Only the newest one is sent. */
    update(state: S): void;
    /** Sends the last state without waiting for the gap. Nothing is sent after it. */
    close(state: S): void;
}

export function createLiveCard<S>({ post, edit, now = Date.now, later = (fn, ms) => { const t = setTimeout(fn, ms); return () => clearTimeout(t); }, onError = () => { } }: {
    post: (state: S) => Promise<string | null>;
    edit: (id: string, state: S) => Promise<void>;
    now?: () => number;
    later?: (fn: () => void, ms: number) => () => void;
    onError?: (err: unknown) => void;
}): LiveCard<S> {
    let id: string | null = null;
    let posted = false;
    let next: S | null = null;
    let sent = "";
    let lastAt = 0;
    let busy = false;
    let closed = false;
    let cancel: (() => void) | null = null;

    async function flush(): Promise<void> {
        if (busy || next === null) return;
        // The post failed, so only the result is worth another try
        if (posted && id === null && !closed) return;
        const wait = posted && !closed ? lastAt + GAP_MS - now() : 0;
        cancel?.();
        cancel = null;
        if (wait > 0) {
            cancel = later(() => void flush(), wait);
            return;
        }

        const state = next;
        next = null;
        const key = JSON.stringify(state);
        if (key === sent) return;

        busy = true;
        try {
            if (id === null) {
                posted = true;
                id = await post(state);
            } else await edit(id, state);
            sent = key;
        } catch (err) {
            // The user deleted the message, so there is nothing left to edit
            if ((err as { code?: number; })?.code === UNKNOWN_MESSAGE) {
                closed = true;
                next = null;
            }
            onError(err);
        }
        // From the end of the request, so a slow one is not followed by a burst
        lastAt = now();
        busy = false;
        void flush();
    }

    const set = (state: S, last: boolean) => {
        if (closed) return;
        closed = last;
        next = state;
        void flush();
    };
    return { update: s => set(s, false), close: s => set(s, true) };
}
