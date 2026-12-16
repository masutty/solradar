/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { DataStore } from "@api/index";
import { React } from "@webpack/common";

import { Logger } from "../logger";
import { adoptHandPicked, blankPreset, cleanCustomPreset, copyOf, type CustomPreset, inUsePresets, type Monitor, nextBlankName, withoutPreset, withSaved } from "../services/automation/customPresets";
import { pickedSize } from "../services/automation/enterPixels";
import { estimatedPoints } from "../services/automation/guide/derive";
import { adoptBuiltins, mergeItems, sameAsBuiltin, storedItem } from "../services/automation/items";
import { buffTilePx, cleanLayout, cleanSize, DEFAULT_SIZE, NO_PRESET, presetFor } from "../services/automation/layout";
import { sizeMismatch } from "../services/automation/match";
import { cleanPlan, planUses } from "../services/automation/plan";
import { fitsWindow, notSelectedNote, presetForWindow, setCustomPresets } from "../services/automation/presetRegistry";
import type { Preset } from "../services/automation/presets";
import { moveAutomationToPlans, planForTrigger } from "../services/automation/runsOn";
import { withIconTiles } from "../services/automation/scale";
import { solsRngPopTemplate, TEMPLATE_REV, TEMPLATE_ROUTINE_ID } from "../services/automation/template";
import { finishAutomationMove, getTriggers, takeLegacyAutomation, Trigger, triggerStoreReady } from "./TriggerStore";

const logger = new Logger("SolRadar:Automation");

export const AUTOMATION_KEY = "SolsRadar_Automation";

/** A rectangle in percent of the client area. With `slot`, it is moved to the slot that `findSlot` found. */
export type Area = { x: number; y: number; w: number; h: number; slot?: true; };
/** A point in percent of the client area. With `slot`, it is moved to the slot that `findSlot` found. */
export type Spot = { x: number; y: number; slot?: true; };
/** `amount` is the number to use this time, always 1. */
export type TextRef = { literal: string; } | { item: "search" | "name" | "amount"; };
/** A picture made of `png` (base64). Without one the step shows "Needs picture" and is skipped. `tilePx` is the buff tile height in pixels where it was cut, so it is resized to the tile at the run's window size. */
export type ImageRef = { templateId: string; png?: string; tilePx?: number; } | { item: "icon"; };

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
    /** The buff tile height in pixels where the icon was cut, so it is resized to the tile at the run's window size. */
    iconTilePx?: number;
    /** Only needed when a routine waits for the item to end. */
    lasts: "roll" | "timer";
    /** Timer items: how long one lasts. */
    durationSec?: number;
    /** The first line of the item's description in the details panel, such as "Gives you 1 minute of [Lucky]". Every Use first checks the panel shows it. */
    describe?: string;
    testItem: boolean;
    /** Only on the list the store gives out, never stored. builtin: ships with the plugin. changed: the user's version of a built-in item. */
    origin?: "builtin" | "changed";
}

/** once: 1 use, skipped when missing. spam: one after another with no waiting. wait: use the next one when the effect of the last ends. */
export type StepMode = "once" | "spam" | "wait";

export interface ItemStep {
    kind: "item";
    itemId: string;
    mode: StepMode;
    /** Uses of the item, 1 each. null: as many as the game has. Not used by "once", which is always 1. */
    count: number | null;
}

/** One step of a routine. A step stored without `kind` is an item step. */
export type PlanStep =
    | ItemStep
    // 1 to 3600 seconds
    | { kind: "wait"; seconds: number; }
    // Until the buff icon of the item is gone
    | { kind: "waitEnd"; itemId: string; }
    // A picture of the game for the run history and the webhook. `note` is at most 80 characters.
    | { kind: "screenshot"; note: string; };

/** What the user calls a routine: steps that run from top to bottom, then stop. */
export interface Plan {
    id: string;
    name: string;
    /** The triggers this routine runs on, once their biome is confirmed. One trigger runs at most one routine. */
    triggerIds: string[];
    steps: PlanStep[];
    /** Turned off from the routine list. It keeps its triggers, so no other routine takes them, but it never runs on them. */
    disabled?: boolean;
}

export type PixelCheck = { at: Spot; rgb: string; };

/** Pixels that prove where Roblox is. Picked on a maximized window of `pickedAt` size. */
export interface EnterGame { play: PixelCheck[]; inGame: PixelCheck[]; pickedAt: { w: number; h: number; }; }

/** Every point the click path uses, picked by hand. Points are percent of the client area at `pickedAt` size. Never scaled to another size. */
export type LayoutKey =
    | "INVENTORY_BUTTON" | "INVENTORY_TITLE" | "ITEMS_TAB" | "SEARCH"
    | "SLOT_CLICK" | "SLOT_NAME" | "SLOT_SECOND" | "SELECTED_INFO"
    | "AMOUNT_CLICK" | "AMOUNT_AREA" | "USE" | "ROLL_AREA" | "AUTO_ROLL_AREA"
    | "BUFF_BAR" | "BUFF_FIRST" | "BUFF_PLUS_AREA";

export interface GameLayout { pickedAt: { w: number; h: number; }; spots: Partial<Record<LayoutKey, Spot | Area>>; }

export interface AutomationData {
    routines: Routine[];
    items: Item[];
    plans: Plan[];
    enterGame?: EnterGame;
    layout: GameLayout | null;
    /** The Roblox window size last read, so the template and the checks follow it. */
    lastSize: { w: number; h: number; } | null;
    /** Presets the player made or imported. The one in use for a size wins over the shipped preset. */
    customPresets: CustomPreset[];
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

function cleanCustomPresets(raw: unknown): CustomPreset[] {
    if (!Array.isArray(raw)) return [];
    return raw.flatMap(p => {
        const clean = cleanCustomPreset(p);
        if (typeof clean !== "string") return [clean];
        logger.warn(`Dropped a damaged custom preset: ${clean}`);
        return [];
    });
}

const sizeOf = (d: AutomationData) => d.lastSize ?? d.layout?.pickedAt ?? DEFAULT_SIZE;

// `data.items` is the merged list. `own` is what is stored: the user's items and their versions of built-in items.
let own: Item[] = [];
let data: AutomationData = { routines: [], items: mergeItems(own), plans: [], layout: null, lastSize: null, customPresets: [] };
const listeners = new Set<() => void>();

export const automationStoreReady: Promise<void> = (async () => {
    let movedHand = false;
    try {
        const stored = await DataStore.get<Partial<AutomationData>>(AUTOMATION_KEY);
        data = {
            routines: Array.isArray(stored?.routines) ? stored.routines : [],
            items: Array.isArray(stored?.items) ? stored.items : [],
            plans: Array.isArray(stored?.plans) ? stored.plans.map(p => cleanPlan(p, name => logger.info(`Moved routine ${name} to the new steps format.`))).filter((p): p is Plan => p !== null) : [],
            enterGame: cleanEnterGame(stored?.enterGame),
            layout: cleanLayout(stored?.layout),
            lastSize: cleanSize(stored?.lastSize),
            customPresets: cleanCustomPresets(stored?.customPresets),
        };
        setCustomPresets(inUsePresets(data.customPresets));
        // Points picked by hand become an own preset, so presets are the one place to edit them
        const adopted = adoptHandPicked(data.customPresets, data.layout, data.enterGame, presetFor);
        if (adopted.list !== data.customPresets) {
            data = { ...data, customPresets: adopted.list, layout: adopted.layout, enterGame: adopted.enterGame };
            setCustomPresets(inUsePresets(data.customPresets));
            logger.info("Moved the points picked by hand into an own preset.");
            movedHand = true;
        }
    } catch (e) {
        logger.error("Failed to load automation data:", e);
    }
    // Icons saved before tiles existed were cut at the size the layout was picked at
    own = withIconTiles(data.items, buffTilePx(data.layout, data.layout?.pickedAt ?? DEFAULT_SIZE));
    const tiled = own.some((item, i) => item !== data.items[i]);
    const adopted = adoptBuiltins(own, data.plans);
    own = adopted.items;
    data = { ...data, items: mergeItems(own), plans: adopted.plans };
    if (adopted.adopted.length) logger.info(`Moved ${adopted.adopted.join(", ")} to the built-in items.`);
    if (tiled || adopted.adopted.length || movedHand) await persist();
    await moveTriggerAutomation();
    const stored = data.routines.find(r => r.id === TEMPLATE_ROUTINE_ID);
    if (stored?.edited && stored.rev !== TEMPLATE_REV) {
        logger.info("The template routine changed, but your edited copy was kept.");
    } else if (!stored || stored.rev !== TEMPLATE_REV) {
        if (stored) logger.info("Replacing the stored template routine with the current one.");
        data.routines = [...data.routines.filter(r => r.id !== TEMPLATE_ROUTINE_ID), solsRngPopTemplate(data.layout, sizeOf(data))];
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
        await DataStore.set(AUTOMATION_KEY, clone({ ...data, items: own }));
    } catch (e) {
        logger.error("Failed to save automation data:", e);
    }
}

function change(next: AutomationData): void {
    data = next;
    emit();
    void persist();
}

// The template follows the layout and the window size, unless the user edited the click path by hand
function withTemplate(next: AutomationData): AutomationData {
    if (next.routines.find(r => r.id === TEMPLATE_ROUTINE_ID)?.edited) return next;
    return { ...next, routines: [...next.routines.filter(r => r.id !== TEMPLATE_ROUTINE_ID), solsRngPopTemplate(next.layout, sizeOf(next))] };
}

// The registry and the template follow every change to the custom presets
function changePresets(next: AutomationData): void {
    setCustomPresets(inUsePresets(next.customPresets));
    change(withTemplate(next));
}

function setOwn(next: Item[]): void {
    own = next;
    change({ ...data, items: mergeItems(own) });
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
    layout: () => data.layout,
    saveLayout: (l: GameLayout) => change(withTemplate({ ...data, layout: clone(l) })),
    resetLayout: () => change(withTemplate({ ...data, layout: null })),
    /** Saves a custom preset. With `use`, it is the one in use for its size, and points picked by hand at that size are cleared so it applies. */
    saveCustomPreset(p: CustomPreset, opts: { use: boolean; }) {
        const next = { ...data, customPresets: withSaved(data.customPresets, clone(p), opts.use) };
        if (opts.use) {
            if (next.layout && !sizeMismatch(next.layout.pickedAt, p.client)) next.layout = null;
            if (next.enterGame && !sizeMismatch(pickedSize(next.enterGame), p.client)) next.enterGame = undefined;
        }
        changePresets(next);
    },
    deleteCustomPreset: (id: string) => changePresets({ ...data, customPresets: withoutPreset(data.customPresets, id) }),
    useCustomPreset(id: string) {
        const p = data.customPresets.find(x => x.id === id);
        if (p?.setUp) AutomationStore.saveCustomPreset(p, { use: true });
    },
    /** Stops using a custom preset, so the shipped preset for its size applies again. */
    stopUsingCustomPreset(id: string) {
        const p = data.customPresets.find(x => x.id === id);
        if (p) changePresets({ ...data, customPresets: data.customPresets.map(x => x.id === id ? { ...x, inUse: false } : x) });
    },
    /** Adds a blank preset for this size, not set up yet. Returns its id. */
    /** A preset not set up yet for the monitor `monitor`, named after it. Returns its id. */
    createBlankPreset(size: { w: number; h: number; }, monitor: Monitor): string {
        const p = blankPreset(nextBlankName(data.customPresets, monitor), size, estimatedPoints({ ...size, scale: monitor.scale }), monitor);
        changePresets({ ...data, customPresets: [...data.customPresets, p] });
        return p.id;
    },
    /** A preset not set up yet follows the maximized window: it takes this size, the points estimated for it and the monitor. */
    fitBlank(id: string, size: { w: number; h: number; }, monitor?: Monitor) {
        const p = data.customPresets.find(x => x.id === id);
        if (!p || p.setUp || !sizeMismatch(p.client, size) && (!monitor || p.monitor && !sizeMismatch(p.monitor, monitor) && p.scale === monitor.scale)) return;
        const fit = { client: { w: size.w, h: size.h }, spots: estimatedPoints({ ...size, scale: monitor?.scale }), ...monitor && { monitor: { w: monitor.w, h: monitor.h } }, ...monitor?.scale && { scale: monitor.scale } };
        changePresets({ ...data, customPresets: data.customPresets.map(x => x.id === id ? { ...x, ...fit } : x) });
    },
    renamePreset(id: string, name: string) {
        const clean = name.trim().slice(0, 40);
        if (!clean) return;
        changePresets({ ...data, customPresets: data.customPresets.map(p => p.id === id ? { ...p, name: clean } : p) });
    },
    /** Saves new points into a preset. It stays in use, or not in use, as it was: the player picks the preset to use. */
    savePresetPoints(id: string, spots: CustomPreset["spots"], enterGame?: CustomPreset["enterGame"], fit?: { client: { w: number; h: number; }; monitor: Monitor; }) {
        const p = data.customPresets.find(x => x.id === id);
        if (!p) return;
        const next: CustomPreset = { ...p, spots: clone(spots), setUp: true, measured: new Date().toISOString().slice(0, 10) };
        // A whole new set of points is for the window it was taken on
        if (fit) Object.assign(next, { client: { w: fit.client.w, h: fit.client.h }, monitor: { w: fit.monitor.w, h: fit.monitor.h }, scale: fit.monitor.scale });
        if (enterGame) next.enterGame = clone(enterGame);
        changePresets({ ...data, customPresets: withSaved(data.customPresets, next, false) });
    },
    /** A copy of any preset, not in use. Returns its id. */
    duplicatePreset(p: Preset): string {
        const copy = copyOf(p);
        changePresets({ ...data, customPresets: [...data.customPresets, copy] });
        return copy.id;
    },
    /** Stops every own preset that fits this window, so the built-in one is used. */
    useBuiltin(size: { w: number; h: number; }) {
        changePresets({ ...data, customPresets: data.customPresets.map(p => p.inUse && fitsWindow(p, size) ? { ...p, inUse: false } : p) });
    },
    /** The custom preset in use for this size, or null. */
    customPresetFor: (size: { w: number; h: number; }): CustomPreset | null => presetForWindow(data.customPresets.filter(p => p.inUse), size),
    /** Why there is no preset at this size: one that fits may only need to be selected. Any other reason stays as it is. */
    presetReason: (reason: string, size: { w: number; h: number; }): string =>
        reason === NO_PRESET && notSelectedNote(data.customPresets.filter(p => p.setUp && !p.inUse), size) || reason,
    /** The Roblox window size last read, else the size the layout was picked at. */
    currentSize: () => sizeOf(data),
    /** Records the Roblox window size just read. Saves only when it changed, and never a size that is not real. */
    noteSize(size: { w: number; h: number; }) {
        const clean = cleanSize(size);
        if (!clean || data.lastSize && !sizeMismatch(clean, data.lastSize)) return;
        change(withTemplate({ ...data, lastSize: clean }));
    },
    /** A built-in item saved with no change is not stored, so it keeps following the plugin. */
    saveItem(i: Item) {
        const item = storedItem(clone(i));
        setOwn(sameAsBuiltin(item) ? own.filter(x => x.id !== item.id) : upsert(own, item));
    },
    /** On a built-in item, drops the user's version of it. */
    deleteItem: (id: string) => setOwn(own.filter(i => i.id !== id)),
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
