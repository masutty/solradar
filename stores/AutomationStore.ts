/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { DataStore } from "@api/index";
import { React } from "@webpack/common";

import { Logger } from "../logger";
import { solsRngPopTemplate, TEMPLATE_REV, TEMPLATE_ROUTINE_ID } from "../services/automation/template";
import { getTriggers, Trigger } from "./TriggerStore";

const logger = new Logger("SolRadar:Automation");

export const AUTOMATION_KEY = "SolsRadar_Automation";

/** A rectangle in percent of the client area. With `slot`, it is moved to the slot that `findSlot` found. */
export type Area = { x: number; y: number; w: number; h: number; slot?: true; };
/** A point in percent of the client area. With `slot`, it is moved to the slot that `findSlot` found. */
export type Spot = { x: number; y: number; slot?: true; };
/** `amount` is the number to use this time: min(perUse, left). */
export type TextRef = { literal: string; } | { item: "search" | "name" | "amount"; };
/** A picture made of `png` (base64). Without one the step shows "Needs picture" and is skipped. */
export type ImageRef = { templateId: string; png?: string; } | { item: "icon"; };

/**
 * `retry` goes back `backSteps` steps (default 0) up to `retries` times (default 1), then stops.
 * On `findSlot`, `skip` means the item is out.
 */
export type OnFail = { action: "stop" | "retry" | "skip" | "nextRound"; retries?: number; backSteps?: number; reason: string; };

/** The step runs only if the condition holds on a fresh snapshot. */
export type Condition = { area: Area; text?: TextRef; image?: ImageRef; present: boolean; };

type Base = { when?: Condition; };

export type CheckText = { kind: "checkText"; area: Area; text: TextRef; onFail: OnFail; /** Clicked once, then the text is read again, before onFail applies. */ fixBySpot?: Spot; noSpend?: true; } & Base;
export type CheckColor = { kind: "checkColor"; point: Spot; color: string; tolerance: number; onFail: OnFail; } & Base;

export type Step =
    // While an item slot is selected, every click, key and typed Enter may spend the item, so the runner first re-reads the slot name and the amount. `noSpend` opts a click out.
    | ({ kind: "click"; spot: Spot; afterMs: number; noSpend?: true; } & Base)
    | ({ kind: "clickIfSeen"; area: Area; image: ImageRef; minScore: number; noSpend?: true; } & Base)
    | ({ kind: "type"; text: TextRef; clearFirst: boolean; enterAfter: boolean; noSpend?: true; } & Base)
    | ({ kind: "key"; key: "Escape" | "Enter" | string; noSpend?: true; } & Base)
    | ({ kind: "wait"; ms: number; } & Base)
    | ({ kind: "waitText"; area: Area; text: TextRef; timeoutMs: number; onFail: OnFail; } & Base)
    | CheckText
    | CheckColor
    // timeoutMs 0 waits with no limit. With `grid`, only each cell is compared.
    | ({ kind: "waitImage"; area: Area; image: ImageRef; until: "seen" | "gone"; minScore: number; timeoutMs: number; onFail: OnFail; grid?: { first: Spot; pitchX: number; cells: number; }; } & Base)
    | ({ kind: "waitChange"; area: Area; timeoutMs: number; onFail: OnFail; } & Base)
    // Reads the name area of slots 1..count and remembers the first whose name matches. `slot` spots and areas move to it.
    | ({ kind: "findSlot"; nameArea: Area; clickSpot: Spot; pitchX: number; count: number; text: TextRef; timeoutMs: number; onFail: OnFail; } & Base);

export interface Routine {
    id: string;
    name: string;
    /** The client size when the spots were picked. The runner refuses a window of another size. */
    pickedAt: { w: number; h: number; };
    /** Set on the shipped template, so a newer template replaces an older stored copy that the user never saved. */
    rev?: number;
    /** Set when the user saved the routine, so a newer template does not replace it. */
    edited?: true;
    /** Where the details panel shows the first line of the selected item's description. Nothing is used unless it reads the item's description. */
    selectedInfo?: Area;
    /** Once per run. */
    before: Step[];
    loop?: {
        /** Once per round. */
        guards: (CheckText | CheckColor)[];
        /** Once per round for each item with some left. */
        perItem: Step[];
        /** Once per round, after every item was used. */
        afterRound: Step[];
    };
}

export interface Item {
    id: string;
    name: string;
    search: string;
    /** Must match the whole OCR line, case and spacing ignored. */
    readName: string;
    /** Base64 PNG, the middle of the buff icon. */
    icon?: string;
    lasts: "roll" | "timer";
    /** Timer items: how long one lasts. */
    durationSec?: number;
    /** The first line of the item's description in the details panel, such as "Gives you 1 minute of [Lucky]". Every Use first checks the panel shows it. */
    describe?: string;
    testItem: boolean;
}

export type Digit = "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9";

export interface AutomationData {
    routines: Routine[];
    items: Item[];
    /** Base64 PNG of each digit 1 to 9, cut from the amount box. */
    digits: Partial<Record<Digit, string>>;
}

let data: AutomationData = { routines: [], items: [], digits: {} };
const listeners = new Set<() => void>();

export const automationStoreReady: Promise<void> = (async () => {
    try {
        const stored = await DataStore.get<Partial<AutomationData>>(AUTOMATION_KEY);
        data = {
            routines: Array.isArray(stored?.routines) ? stored.routines : [],
            items: Array.isArray(stored?.items) ? stored.items : [],
            digits: stored?.digits && typeof stored.digits === "object" ? stored.digits : {},
        };
    } catch (e) {
        logger.error("Failed to load automation data:", e);
    }
    const stored = data.routines.find(r => r.id === TEMPLATE_ROUTINE_ID);
    if (stored?.edited && stored.rev !== TEMPLATE_REV) {
        logger.info("The template routine changed, but your edited copy was kept.");
    } else if (!stored || stored.rev !== TEMPLATE_REV) {
        if (stored) logger.info("Replacing the stored template routine with the current one.");
        data.routines = [...data.routines.filter(r => r.id !== TEMPLATE_ROUTINE_ID), solsRngPopTemplate()];
        await persist();
    }
    emit();
})();

const clone = <T>(v: T): T => structuredClone(v);

function emit(): void {
    listeners.forEach(fn => fn());
}

async function persist(): Promise<void> {
    try {
        await DataStore.set(AUTOMATION_KEY, clone(data));
    } catch (e) {
        logger.error("Failed to save automation data:", e);
    }
}

function change(next: AutomationData): void {
    data = next;
    emit();
    void persist();
}

const upsert = <T extends { id: string; }>(list: T[], value: T) =>
    list.some(x => x.id === value.id) ? list.map(x => x.id === value.id ? value : x) : [...list, value];

export const AutomationStore = {
    /** Resolves once the stored data is read. */
    load: () => automationStoreReady,
    get: () => data,
    routine: (id: string) => data.routines.find(r => r.id === id),
    item: (id: string) => data.items.find(i => i.id === id),
    saveRoutine: (r: Routine) => change({ ...data, routines: upsert(data.routines, { ...clone(r), edited: true }) }),
    deleteRoutine: (id: string) => change({ ...data, routines: data.routines.filter(r => r.id !== id) }),
    saveItem: (i: Item) => change({ ...data, items: upsert(data.items, clone(i)) }),
    deleteItem: (id: string) => change({ ...data, items: data.items.filter(i => i.id !== id) }),
    setDigit: (d: Digit, png: string) => change({ ...data, digits: { ...data.digits, [d]: png } }),
    /** The triggers that point at this routine or item, so a delete can ask first. */
    triggersUsing: (kind: "routine" | "item", id: string): Trigger[] => getTriggers().filter(t =>
        kind === "routine" ? t.automation?.routineId === id : t.automation?.items.some(i => i.itemId === id)),
    subscribe(fn: () => void): () => void {
        listeners.add(fn);
        return () => { listeners.delete(fn); };
    },
};

export function useAutomation(): AutomationData {
    const [current, setCurrent] = React.useState(data);

    React.useEffect(() => {
        const update = () => setCurrent(data);
        update();
        return AutomationStore.subscribe(update);
    }, []);

    return current;
}
