/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { DataStore } from "@api/index";
import { React } from "@webpack/common";

import { Logger } from "../logger";
import { pruneRuns, RunEvent, RunOutcome, RunRecord } from "../services/automation/history";

export type { RunEvent, RunOutcome, RunRecord } from "../services/automation/history";

const logger = new Logger("SolRadar:RunHistory");

// Not in the backup or any export: the list is small, and each run keeps its pictures under its own key
export const RUN_HISTORY_KEY = "SolsRadar_RunHistory";
const shotsKey = (id: string) => `SolsRadar_RunShots_${id}`;

const FLUSH_MS = 1000;
// A long run keeps its warnings and pictures, and stops adding plain lines past this
const MAX_PLAIN_EVENTS = 600;

type Shots = Record<string, string>;

let runs: RunRecord[] = [];
const listeners = new Set<() => void>();
// Pictures of runs that are still being written. Finished runs read theirs from the DataStore.
const live = new Map<string, Shots>();
const dirtyShots = new Set<string>();
let listDirty = false;
let timer: ReturnType<typeof setTimeout> | null = null;

function emit(): void {
    listeners.forEach(fn => fn());
}

async function flush(): Promise<void> {
    timer = null;
    const writeList = listDirty;
    const ids = [...dirtyShots];
    listDirty = false;
    dirtyShots.clear();
    try {
        if (writeList) await DataStore.set(RUN_HISTORY_KEY, structuredClone(runs));
        for (const id of ids) {
            const shots = live.get(id);
            if (!shots) continue;
            await DataStore.set(shotsKey(id), { ...shots });
            // Pictures of a finished run are read back from the DataStore
            if (find(id)?.endedAt != null) live.delete(id);
        }
    } catch (e) {
        logger.error("Failed to save the run history:", e);
    }
}

function schedule(now = false): void {
    if (now) {
        if (timer) clearTimeout(timer);
        void flush();
    } else if (!timer) {
        timer = setTimeout(() => void flush(), FLUSH_MS);
    }
}

function drop(id: string): void {
    live.delete(id);
    dirtyShots.delete(id);
    void DataStore.del(shotsKey(id)).catch(() => { });
}

const find = (id: string) => runs.find(r => r.id === id);

function patch(id: string, change: (r: RunRecord) => RunRecord): RunRecord | undefined {
    const run = find(id);
    if (!run) return;
    const next = change(run);
    runs = runs.map(r => r === run ? next : r);
    return next;
}

export const runHistoryReady: Promise<void> = (async () => {
    try {
        const stored = await DataStore.get<RunRecord[]>(RUN_HISTORY_KEY);
        if (Array.isArray(stored)) {
            // A run with no end was cut off by a restart
            const closed = stored.map((r): RunRecord => r.endedAt !== null ? r : {
                ...r, endedAt: r.events[r.events.length - 1]?.at ?? r.startedAt, endedBecause: "Discord closed", outcome: "stopped",
            });
            runs = [...closed, ...runs];
            listDirty = true;
            schedule();
            emit();
        }
    } catch (e) {
        logger.error("Failed to load the run history:", e);
    }
})();

export const RunHistoryStore = {
    get: () => runs,
    run: (id: string) => find(id),
    /** Starts a record and returns its id. */
    begin(meta: Pick<RunRecord, "test" | "routineName" | "planId" | "snipeId" | "triggerName" | "biome" | "totals">): string {
        const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
        const startedAt = Date.now();
        const { kept, dropped } = pruneRuns([...runs, { ...meta, id, startedAt, endedAt: null, used: {}, endedBecause: null, outcome: null, events: [] }]);
        dropped.forEach(r => drop(r.id));
        runs = kept;
        live.set(id, {});
        listDirty = true;
        schedule();
        emit();
        return id;
    },
    /** Adds a line to the run's log. `shotJpg` is a base64 JPEG kept with the line. */
    event(id: string, level: RunEvent["level"], text: string, shotJpg?: string): void {
        const run = find(id);
        const shots = live.get(id);
        if (!run || run.endedAt !== null) return;
        if (level === "info" && !shotJpg && run.events.length >= MAX_PLAIN_EVENTS) return;
        const event: RunEvent = { at: Date.now(), level, text };
        if (shotJpg && shots) {
            event.shot = `s${run.events.length}`;
            shots[event.shot] = shotJpg;
            dirtyShots.add(id);
        }
        patch(id, r => ({ ...r, events: [...r.events, event] }));
        listDirty = true;
        schedule();
        emit();
    },
    finish(id: string, end: { endedBecause: string; outcome: RunOutcome; used: Record<string, number>; }): void {
        if (!patch(id, r => ({ ...r, ...end, endedAt: Date.now() }))) return;
        listDirty = true;
        if (live.has(id)) dirtyShots.add(id);
        schedule(true);
        emit();
    },
    remove(id: string): void {
        runs = runs.filter(r => r.id !== id);
        drop(id);
        listDirty = true;
        schedule();
        emit();
    },
    clear(): void {
        runs.forEach(r => drop(r.id));
        runs = [];
        listDirty = true;
        schedule();
        emit();
    },
    async shots(id: string): Promise<Shots> {
        const cached = live.get(id);
        if (cached) return { ...cached };
        try {
            return (await DataStore.get<Shots>(shotsKey(id))) ?? {};
        } catch {
            return {};
        }
    },
    subscribe(fn: () => void): () => void {
        listeners.add(fn);
        return () => { listeners.delete(fn); };
    },
};

export function useRunHistory(): RunRecord[] {
    const [current, setCurrent] = React.useState(runs);

    React.useEffect(() => {
        const update = () => setCurrent(runs);
        update();
        return RunHistoryStore.subscribe(update);
    }, []);

    return current;
}
