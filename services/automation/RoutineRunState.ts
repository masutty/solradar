/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { React } from "@webpack/common";

export type RoutineRunState = {
    status: "idle" | "running";
    snipeId: number | null;
    routineName: string;
    round: number;
    /** What it is doing right now. */
    step: string;
    /** Item name to the amount used so far. */
    used: Record<string, number>;
    /** Item name to the total this run will use. */
    totals: Record<string, number>;
    startedAt: number | null;
    /** Why the last run ended, or null while it runs. */
    endedBecause: string | null;
    endedAt: number | null;
};

const IDLE: RoutineRunState = { status: "idle", snipeId: null, routineName: "", round: 0, step: "", used: {}, totals: {}, startedAt: null, endedBecause: null, endedAt: null };

let state: RoutineRunState = IDLE;
let run = 0;
const listeners = new Set<(s: RoutineRunState) => void>();

const set = (next: RoutineRunState) => {
    state = next;
    listeners.forEach(fn => fn(state));
};

/** The live state of the item routine that the UI can watch. A run token doubles as the helper's run id. */
export const routineRun = {
    get: () => state,
    update: (patch: Partial<RoutineRunState>) => set({ ...state, ...patch }),
    subscribe(fn: (s: RoutineRunState) => void) {
        listeners.add(fn);
        return () => { listeners.delete(fn); };
    },
    /** Starts a new run and returns its token, which is never 0. Starting cancels the run before it. */
    begin(snipeId: number | null, routineName: string, step: string): number {
        run++;
        set({ ...IDLE, status: "running", snipeId, routineName, step, startedAt: Date.now() });
        return run;
    },
    isCurrent: (token: number) => token === run,
    /** Ends the run. Returns false when nothing was running. */
    end(reason: string): boolean {
        if (state.status === "idle") return false;
        run++;
        set({ ...state, status: "idle", step: "", endedBecause: reason, endedAt: Date.now() });
        return true;
    },
};

export function useRoutineRun(): RoutineRunState {
    const [current, setCurrent] = React.useState(routineRun.get());

    React.useEffect(() => {
        setCurrent(routineRun.get());
        return routineRun.subscribe(setCurrent);
    }, []);

    return current;
}
