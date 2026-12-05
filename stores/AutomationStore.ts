/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { DataStore } from "@api/index";
import { React } from "@webpack/common";

import { Logger } from "../logger";
import { solsRngPopTemplate, TEMPLATE_REV, TEMPLATE_ROUTINE_ID } from "../services/automation/template";
import { planUses } from "../services/automation/plan";
import { moveAutomationToPlans, planForTrigger } from "../services/automation/runsOn";
import { finishAutomationMove, getTriggers, takeLegacyAutomation, Trigger, triggerStoreReady } from "./TriggerStore";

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
        /** Before every potion, and every few seconds while the run waits. */
        guards: (CheckText | CheckColor)[];
        /** Each time a line needs its potion. */
        perItem: Step[];
        /** Not used by plan runs. Kept so a routine stored by an older version still loads. */
        afterRound?: Step[];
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
    /** Only needed when a routine waits for the item to end. */
    lasts: "roll" | "timer";
    /** Timer items: how long one lasts. */
    durationSec?: number;
    /** The first line of the item's description in the details panel, such as "Gives you 1 minute of [Lucky]". Every Use first checks the panel shows it. */
    describe?: string;
    testItem: boolean;
}

export interface PlanItem {
    itemId: string;
    /** null: as many as the game has */
    limit: number | null;
    perUse: number;
    /** false: use them one after another with no wait. true: keep it on and use the next one when its effect ends. */
    wait: boolean;
}

export interface PlanLine { items: PlanItem[]; }

/** An item used once at the start, blindly: skipped when missing, and nothing waits for its effect. */
export interface StartItem { itemId: string; perUse: number; }

/** What the user calls a routine: lines that each keep one potion active, all at the same time. */
export interface Plan {
    id: string;
    name: string;
    lines: PlanLine[];
    startWith: StartItem[];
    /** The triggers this routine runs on, once their biome is confirmed. One trigger runs at most one routine. */
    triggerIds: string[];
}

export type PixelCheck = { at: Spot; rgb: string; };

/** Pixels that prove where Roblox is. Picked on a maximized window of `pickedAt` size. */
export interface EnterGame { play: PixelCheck[]; inGame: PixelCheck[]; pickedAt: { w: number; h: number; }; }

export interface AutomationData {
    routines: Routine[];
    items: Item[];
    plans: Plan[];
    enterGame?: EnterGame;
}

const isCount = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n > 0;

function cleanPlan(raw: any): Plan | null {
    if (typeof raw?.id !== "string" || typeof raw.name !== "string" || !Array.isArray(raw.lines)) return null;
    const lines: PlanLine[] = [];
    for (const line of raw.lines) {
        if (!Array.isArray(line?.items)) return null;
        const items: PlanItem[] = [];
        for (const it of line.items) {
            if (typeof it?.itemId !== "string" || !isCount(it.perUse) || (it.limit !== null && !isCount(it.limit))) return null;
            // A routine stored before this choice existed keeps its potion on
            items.push({ itemId: it.itemId, limit: it.limit, perUse: it.perUse, wait: it.wait !== false });
        }
        lines.push({ items });
    }
    // A routine stored before this section existed starts with nothing
    const startWith: StartItem[] = Array.isArray(raw.startWith)
        ? raw.startWith.filter((s: any) => typeof s?.itemId === "string" && isCount(s.perUse)).map((s: any) => ({ itemId: s.itemId, perUse: s.perUse }))
        : [];
    // Ids of triggers that no longer exist stay, because the triggers may not have loaded yet
    const triggerIds: string[] = Array.isArray(raw.triggerIds) ? [...new Set<string>(raw.triggerIds.filter((id: unknown): id is string => typeof id === "string" && id !== ""))] : [];
    return { id: raw.id, name: raw.name, lines, startWith, triggerIds };
}

const isPercent = (n: unknown): n is number => typeof n === "number" && n >= 0 && n <= 100;

function cleanPixels(raw: any): PixelCheck[] {
    if (!Array.isArray(raw)) return [];
    return raw
        .filter(p => isPercent(p?.at?.x) && isPercent(p.at.y) && typeof p.rgb === "string" && /^#[0-9a-f]{6}$/i.test(p.rgb))
        .slice(0, 3)
        .map(p => ({ at: { x: p.at.x, y: p.at.y }, rgb: p.rgb }));
}

function cleanEnterGame(raw: any): EnterGame | undefined {
    if (!raw || typeof raw !== "object") return undefined;
    const w = Number(raw.pickedAt?.w), h = Number(raw.pickedAt?.h);
    return { play: cleanPixels(raw.play), inGame: cleanPixels(raw.inGame), pickedAt: { w: w > 0 ? w : 0, h: h > 0 ? h : 0 } };
}

let data: AutomationData = { routines: [], items: [], plans: [] };
const listeners = new Set<() => void>();

export const automationStoreReady: Promise<void> = (async () => {
    try {
        const stored = await DataStore.get<Partial<AutomationData>>(AUTOMATION_KEY);
        data = {
            routines: Array.isArray(stored?.routines) ? stored.routines : [],
            items: Array.isArray(stored?.items) ? stored.items : [],
            plans: Array.isArray(stored?.plans) ? stored.plans.map(cleanPlan).filter((p): p is Plan => p !== null) : [],
            enterGame: cleanEnterGame(stored?.enterGame),
        };
    } catch (e) {
        logger.error("Failed to load automation data:", e);
    }
    await moveTriggerAutomation();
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

// Once, after both stores loaded: a routine that a trigger named now lists that trigger
async function moveTriggerAutomation(): Promise<void> {
    await triggerStoreReady;
    const legacy = takeLegacyAutomation();
    if (!legacy) return;
    const result = moveAutomationToPlans(data.plans, legacy);
    for (const { triggerId, planId } of result.moved) {
        logger.info(`Moved trigger ${getTriggers().find(t => t.id === triggerId)?.name ?? triggerId} to routine ${data.plans.find(p => p.id === planId)?.name ?? planId}.`);
    }
    data = { ...data, plans: result.plans };
    // Plans first, so a stop in between runs the move again instead of losing it
    await persist();
    finishAutomationMove();
}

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
    plan: (id: string) => data.plans.find(p => p.id === id),
    savePlan: (p: Plan) => change({ ...data, plans: upsert(data.plans, clone(p)) }),
    deletePlan: (id: string) => change({ ...data, plans: data.plans.filter(p => p.id !== id) }),
    enterGame: () => data.enterGame,
    saveEnterGame: (e: EnterGame) => change({ ...data, enterGame: clone(e) }),
    saveItem: (i: Item) => change({ ...data, items: upsert(data.items, clone(i)) }),
    deleteItem: (id: string) => change({ ...data, items: data.items.filter(i => i.id !== id) }),
    /** The routines that use this item, so a delete can ask first. */
    plansUsing: (itemId: string): Plan[] => data.plans.filter(p => planUses(p, itemId)),
    /** The triggers that run this routine, or a routine that uses this item, so a delete can ask first. A deleted trigger is left out. */
    triggersUsing: (kind: "plan" | "item", id: string): Trigger[] => getTriggers().filter(t => {
        const plan = planForTrigger(data.plans, t.id);
        if (!plan) return false;
        return kind === "plan" ? plan.id === id : planUses(plan, id);
    }),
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

export function usePlans(): Plan[] {
    return useAutomation().plans;
}
