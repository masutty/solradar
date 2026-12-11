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
}

export const SHARE_PREFIX = "layout-preset-1:";
const MAX_CODE = 20000;
const SHARE_KEYS = ["name", "client", "spots", "enterGame"];
const STORED_KEYS = [...SHARE_KEYS, "id", "created", "inUse", "measured"];

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const isPercent = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 100;
const onlyKeys = (v: Record<string, unknown>, keys: string[]) => Object.keys(v).every(k => keys.includes(k));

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
    const { name, client, spots, enterGame } = raw;
    if (typeof name !== "string" || !name.trim() || name.length > 40) return "the name must be 1 to 40 characters";
    if (!isObject(client) || !onlyKeys(client, ["w", "h"])) return "the window size has the wrong shape";
    const { w, h } = client;
    if (typeof w !== "number" || typeof h !== "number" || !Number.isInteger(w) || !Number.isInteger(h) || w < 640 || w > 7680 || h < 360 || h > 4320) return "the window size is not a real size";
    if (!isObject(spots) || !onlyKeys(spots, LAYOUT_KEYS)) return "the points have unknown fields";
    const clean = {} as Record<LayoutKey, Spot | Area>;
    for (const key of LAYOUT_KEYS) {
        if (!(key in spots)) return `${key} is missing`;
        const v = cleanSpot(key, spots[key]);
        if (typeof v === "string") return v;
        clean[key] = v;
    }
    const out: Omit<Preset, "measured"> = { name: name.trim(), client: { w, h }, spots: clean };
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
    const { id, created, inUse, measured } = raw as Record<string, unknown>;
    if (typeof id !== "string" || !id) return "it has no id";
    return {
        ...base,
        id,
        created: typeof created === "number" && Number.isFinite(created) ? created : 0,
        inUse: inUse === true,
        measured: typeof measured === "string" ? measured.slice(0, 200) : "",
    };
}

export const newPresetId = () => `custom-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

/** A code another player can paste into Import. */
export function toShareCode(p: Preset): string {
    const body: Omit<Preset, "measured"> = { name: p.name, client: p.client, spots: p.spots };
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
    return { ...base, id: newPresetId(), created: Date.now(), inUse: false, measured: "" };
}

/** The preset in use for each size. */
export function inUsePresets(list: CustomPreset[]): CustomPreset[] {
    return list.filter(p => p.inUse);
}

/** The list with `p` added or replaced. With `use`, it becomes the one in use for its size and the others for that size stop. */
export function withSaved(list: CustomPreset[], p: CustomPreset, use: boolean): CustomPreset[] {
    const old = list.find(x => x.id === p.id);
    const saved = { ...p, inUse: use || (old?.inUse ?? false) };
    const others = list.map(x => use && x.id !== p.id && x.inUse && !sizeMismatch(x.client, p.client) ? { ...x, inUse: false } : x);
    return old ? others.map(x => x.id === p.id ? saved : x) : [...others, saved];
}

export function withoutPreset(list: CustomPreset[], id: string): CustomPreset[] {
    return list.filter(p => p.id !== id);
}
