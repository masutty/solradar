/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import type { Area, LayoutKey, PixelCheck, Spot } from "../../stores/AutomationStore";
import { LAYOUT_KEYS, LAYOUT_POINTS } from "./layout";
import { sizeMismatch } from "./match";
import type { Preset } from "./presets";

/** A preset the player made or imported. One per size is in use at a time. */
export interface CustomPreset extends Preset {
    id: string;
    created: number;
    inUse: boolean;
    /** False on a blank preset until a guided setup or an on-screen save sets its points. It cannot be used before. */
    setUp: boolean;
}

type Size = { w: number; h: number; };
/** A monitor in physical pixels, with its Windows display scale in percent when known. */
export type Monitor = Size & { scale?: number; };

export const SHARE_PREFIX = "layout-preset-1:";
const MAX_CODE = 20000;
const SHARE_KEYS = ["name", "client", "monitor", "scale", "spots", "enterGame"];
const STORED_KEYS = [...SHARE_KEYS, "id", "created", "inUse", "measured", "setUp"];

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const isPercent = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 100;
const onlyKeys = (v: Record<string, unknown>, keys: string[]) => Object.keys(v).every(k => keys.includes(k));
const realScale = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 100 && (v as number) <= 500;
const realSize = (v: unknown): v is Size => isObject(v) && onlyKeys(v, ["w", "h"]) && Number.isInteger(v.w) && Number.isInteger(v.h) && (v.w as number) >= 640 && (v.w as number) <= 7680 && (v.h as number) >= 360 && (v.h as number) <= 4320;

function cleanSpot(key: LayoutKey, v: unknown): Spot | Area | string {
    const area = LAYOUT_POINTS[key].kind === "area";
    if (!isObject(v) || !onlyKeys(v, area ? ["x", "y", "w", "h"] : ["x", "y"])) return `${key} has the wrong shape`;
    if (!isPercent(v.x) || !isPercent(v.y)) return `${key} is outside the window`;
    if (!area) return { x: v.x, y: v.y };
    if (!isPercent(v.w) || !isPercent(v.h) || v.w <= 0 || v.h <= 0 || v.x + v.w > 100.01 || v.y + v.h > 100.01) return `${key} is outside the window`;
    return { x: v.x, y: v.y, w: v.w, h: v.h };
}

function cleanPixelSet(v: unknown): PixelCheck[] | string {
    if (!Array.isArray(v) || v.length > 3) return "the enter game pixels have the wrong shape";
    const out: PixelCheck[] = [];
    for (const p of v) {
        if (!isObject(p) || !onlyKeys(p, ["at", "rgb"]) || !isObject(p.at) || !onlyKeys(p.at, ["x", "y"])) return "the enter game pixels have the wrong shape";
        if (!isPercent(p.at.x) || !isPercent(p.at.y)) return "an enter game pixel is outside the window";
        if (typeof p.rgb !== "string" || !/^#[0-9a-f]{6}$/i.test(p.rgb)) return "an enter game pixel has a bad color";
        out.push({ at: { x: p.at.x, y: p.at.y }, rgb: p.rgb });
    }
    return out;
}

// Builds a fresh object key by key, so nothing the input carries besides the known keys gets through
function cleanShared(raw: unknown, keys: string[]): Omit<Preset, "measured"> | string {
    if (!isObject(raw)) return "it is not a preset";
    if (!onlyKeys(raw, keys)) return "it has unknown fields";
    const { name, client, monitor, scale, spots, enterGame } = raw;
    if (typeof name !== "string" || !name.trim() || name.length > 40) return "the name must be 1 to 40 characters";
    if (!isObject(client) || !onlyKeys(client, ["w", "h"])) return "the window size has the wrong shape";
    if (!realSize(client)) return "the window size is not a real size";
    const { w, h } = client;
    if (!isObject(spots) || !onlyKeys(spots, LAYOUT_KEYS)) return "the points have unknown fields";
    const clean = {} as Record<LayoutKey, Spot | Area>;
    for (const key of LAYOUT_KEYS) {
        if (!(key in spots)) return `${key} is missing`;
        const v = cleanSpot(key, spots[key]);
        if (typeof v === "string") return v;
        clean[key] = v;
    }
    const out: Omit<Preset, "measured"> = { name: name.trim(), client: { w, h }, spots: clean };
    if (realSize(monitor)) out.monitor = { w: monitor.w, h: monitor.h };
    if (realScale(scale)) out.scale = scale;
    if (enterGame !== undefined) {
        if (!isObject(enterGame) || !onlyKeys(enterGame, ["play", "inGame"])) return "the enter game pixels have the wrong shape";
        const play = cleanPixelSet(enterGame.play), inGame = cleanPixelSet(enterGame.inGame);
        if (typeof play === "string") return play;
        if (typeof inGame === "string") return inGame;
        out.enterGame = { play, inGame };
    }
    return out;
}

/** A stored custom preset, or why it is refused. */
export function cleanCustomPreset(raw: unknown): CustomPreset | string {
    const base = cleanShared(raw, STORED_KEYS);
    if (typeof base === "string") return base;
    const { id, created, inUse, measured, setUp } = raw as Record<string, unknown>;
    if (typeof id !== "string" || !id) return "it has no id";
    return {
        ...base,
        id,
        created: typeof created === "number" && Number.isFinite(created) ? created : 0,
        inUse: inUse === true && setUp !== false,
        setUp: setUp !== false,
        measured: typeof measured === "string" ? measured.slice(0, 200) : "",
    };
}

export const newPresetId = () => `custom-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

/** A code another player can paste into Import. */
export function toShareCode(p: Preset): string {
    const body: Omit<Preset, "measured"> = { name: p.name, client: p.client, spots: p.spots };
    if (p.monitor) body.monitor = p.monitor;
    if (p.scale) body.scale = p.scale;
    if (p.enterGame) body.enterGame = p.enterGame;
    const bytes = new TextEncoder().encode(JSON.stringify(body));
    return SHARE_PREFIX + btoa(String.fromCharCode(...bytes));
}

/** The preset in a share code, not in use yet, or why it is refused. */
export function fromShareCode(code: string): CustomPreset | string {
    const text = code.trim();
    if (!text.startsWith(SHARE_PREFIX)) return "This is not a layout preset code.";
    if (text.length > MAX_CODE) return "The code is too long.";
    let raw: unknown;
    try {
        const bytes = Uint8Array.from(atob(text.slice(SHARE_PREFIX.length)), c => c.charCodeAt(0));
        raw = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    } catch {
        return "The code is damaged. Copy it again.";
    }
    const base = cleanShared(raw, SHARE_KEYS);
    if (typeof base === "string") return `The code is refused: ${base}.`;
    return { ...base, id: newPresetId(), created: Date.now(), inUse: false, setUp: true, measured: "" };
}

/** The preset in use for each size. */
export function inUsePresets(list: CustomPreset[]): CustomPreset[] {
    return list.filter(p => p.inUse && p.setUp);
}

/** A new preset for this size, not set up yet, starting from the points estimated for the size. */
export function blankPreset(name: string, size: Size, spots: Record<LayoutKey, Spot | Area>, monitor: Monitor): CustomPreset {
    return { id: newPresetId(), created: Date.now(), inUse: false, setUp: false, name, client: { w: size.w, h: size.h }, monitor: { w: monitor.w, h: monitor.h }, ...monitor.scale && { scale: monitor.scale }, spots, measured: "" };
}

/** The monitor size as a name, "2560x1440", then "2560x1440 (2)" and up when it is taken. */
export function nextBlankName(list: { name: string; }[], monitor: Size): string {
    const base = `${monitor.w}x${monitor.h}`;
    if (!list.some(p => p.name === base)) return base;
    for (let n = 2; ; n++) if (!list.some(p => p.name === `${base} (${n})`)) return `${base} (${n})`;
}

/**
 * Whether `p` is for the monitor `m`. Roblox is maximized before a routine, so the window size now does not count.
 * An old preset without a monitor goes with a monitor as wide as its window and at least as tall.
 */
export function onMonitor(p: Preset, m: Size): boolean {
    if (p.monitor) return !sizeMismatch(p.monitor, m);
    return Math.abs(p.client.w - m.w) <= 2 && p.client.h <= m.h;
}

/** A copy of `p` to change, not in use. */
export function copyOf(p: Preset): CustomPreset {
    return { id: newPresetId(), created: Date.now(), inUse: false, setUp: true, name: `Copy of ${p.name}`.slice(0, 40), client: { ...p.client }, ...p.monitor && { monitor: { ...p.monitor } }, ...p.scale && { scale: p.scale }, spots: structuredClone(p.spots), enterGame: p.enterGame && structuredClone(p.enterGame), measured: "" };
}

const sameMonitor = (a: Preset, b: Preset) => a.monitor && b.monitor ? !sizeMismatch(a.monitor, b.monitor) : !sizeMismatch(a.client, b.client);

/** The list with `p` added or replaced. With `use`, it becomes the one in use for its monitor and the others for that monitor stop. */
export function withSaved(list: CustomPreset[], p: CustomPreset, use: boolean): CustomPreset[] {
    const old = list.find(x => x.id === p.id);
    const saved = { ...p, inUse: use || (old?.inUse ?? false) };
    const others = list.map(x => use && x.id !== p.id && x.inUse && sameMonitor(x, p) ? { ...x, inUse: false } : x);
    return old ? others.map(x => x.id === p.id ? saved : x) : [...others, saved];
}

export function withoutPreset(list: CustomPreset[], id: string): CustomPreset[] {
    return list.filter(p => p.id !== id);
}

type HandLayout = { pickedAt: Size; spots: Partial<Record<LayoutKey, Spot | Area>>; };
type HandEnter = { play: PixelCheck[]; inGame: PixelCheck[]; pickedAt: Size; };

/**
 * Turns points and enter pixels picked by hand into an own preset in use for their size, so presets are the only place to edit.
 * What cannot make a whole preset, because no preset gives the missing points, stays where it is.
 */
export function adoptHandPicked(list: CustomPreset[], layout: HandLayout | null, enterGame: HandEnter | undefined, presetFor: (size: Size) => Preset | null): { list: CustomPreset[]; layout: HandLayout | null; enterGame: HandEnter | undefined; } {
    let out = { list, layout, enterGame };
    const enterAt = enterGame && enterGame.play.length && enterGame.inGame.length ? (enterGame.pickedAt.w && enterGame.pickedAt.h ? enterGame.pickedAt : { w: 1920, h: 1009 }) : null;
    // Named after the monitor when a shipped preset tells it
    const adopt = (size: Size, spots: Record<LayoutKey, Spot | Area>, enter: Preset["enterGame"], shipped: Preset | null) => {
        const p: CustomPreset = { id: newPresetId(), created: Date.now(), inUse: true, setUp: true, name: shipped?.monitor ? `${shipped.monitor.w}x${shipped.monitor.h}` : `${size.w}x${size.h}`, client: { w: size.w, h: size.h }, spots, measured: "" };
        if (shipped?.monitor) p.monitor = { ...shipped.monitor };
        if (shipped?.scale) p.scale = shipped.scale;
        if (enter) p.enterGame = enter;
        out = { ...out, list: withSaved(out.list, p, true) };
    };
    const ownEnter = (size: Size) => enterAt && !sizeMismatch(enterAt, size) ? { play: enterGame!.play, inGame: enterGame!.inGame } : null;

    if (layout && Object.keys(layout.spots).length) {
        const shipped = presetFor(layout.pickedAt);
        if (LAYOUT_KEYS.every(k => layout.spots[k] || shipped)) {
            const enter = ownEnter(layout.pickedAt);
            adopt(layout.pickedAt, { ...shipped?.spots, ...layout.spots } as Record<LayoutKey, Spot | Area>, enter ?? shipped?.enterGame, shipped);
            out = { ...out, layout: null, enterGame: enter ? undefined : out.enterGame };
        }
    }
    if (out.enterGame && enterAt) {
        const shipped = presetFor(enterAt);
        if (shipped) {
            adopt(enterAt, structuredClone(shipped.spots), ownEnter(enterAt)!, shipped);
            out = { ...out, enterGame: undefined };
        }
    }
    return out;
}
