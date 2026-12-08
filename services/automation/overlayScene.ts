/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// No Vencord imports here, so the node tests can load this file
import type { Area, EnterGame, GameLayout, LayoutKey, Spot } from "../../stores/AutomationStore";
import { LAYOUT_KEYS, LAYOUT_POINTS, type ResolvedLayout } from "./layout";

/** What the overlay draws. Every place is in percent of the Roblox client area. */
export interface OverlayScene {
    points: { label: string; x: number; y: number; w?: number; h?: number; }[];
    pixels: { label: string; x: number; y: number; rgb: string; }[];
    /** What the current step reads. w and h are 0 for a single pixel. `name` is the layout point it is, if any. */
    target: { x: number; y: number; w: number; h: number; name: string; title: string; read: string; } | null;
    click: { x: number; y: number; name: string; label: string; } | null;
    status: { state: "idle" | "running"; title: string; step: string; meta: string; } | null;
}

export interface OverlayLayers { points: boolean; target: boolean; clicks: boolean; enter: boolean; status: boolean; }

/** A command the runner sent, as far as the overlay cares. */
export type SeenCommand =
    | { op: "readText"; areas: Area[]; }
    | { op: "findImage"; area: Area; }
    | { op: "frameDiff"; area: Area; }
    | { op: "pixel"; at: Spot; }
    | { op: "click"; fx: number; fy: number; }
    | { op: string; };

export type Seen = { target: Omit<NonNullable<OverlayScene["target"]>, "name">; } | { click: Omit<NonNullable<OverlayScene["click"]>, "name">; } | null;

const quote = (texts: string[] | undefined) => texts?.length ? texts.map(t => `"${t}"`).join(" / ") : "nothing";

/** Turns a command and its answer into what the overlay shows. `step` is what the routine says it is doing. */
export function seenOf(cmd: SeenCommand, res: any, step: string): Seen {
    switch (cmd.op) {
        case "readText": {
            const { areas } = cmd as { areas: Area[]; };
            if (!areas.length) return null;
            return { target: { ...box(areas[0]), title: step, read: `read ${quote(res?.texts?.[0])}` } };
        }
        case "findImage":
            return { target: { ...box((cmd as { area: Area; }).area), title: step, read: `picture match ${num(res?.score)}` } };
        case "frameDiff":
            return { target: { ...box((cmd as { area: Area; }).area), title: step, read: `change ${num(res?.diff)}` } };
        case "pixel": {
            const { at } = cmd as { at: Spot; };
            return { target: { x: at.x, y: at.y, w: 0, h: 0, title: step, read: `color ${res?.rgb ?? "?"}` } };
        }
        case "click": {
            const { fx, fy } = cmd as { fx: number; fy: number; };
            return { click: { x: fx, y: fy, label: step || "Click" } };
        }
        default:
            return null;
    }
}

const box = (a: Area) => ({ x: a.x, y: a.y, w: a.w, h: a.h });
const num = (n: unknown) => typeof n === "number" ? n.toFixed(2) : "?";

const near = (a: number, b: number | undefined) => b !== undefined && Math.abs(a - b) < 0.01;

/** The name of the layout point at this place, or "" when none is there. Slot points moved to another slot have no name. */
export function pointName(layout: ResolvedLayout | null, p: { x: number; y: number; w?: number; h?: number; }): string {
    if (!layout) return "";
    const isArea = !!p.w;
    const key = LAYOUT_KEYS.find(k => {
        const v = layout.spots[k];
        if (!v || ("w" in v) !== isArea || !near(p.x, v.x) || !near(p.y, v.y)) return false;
        return !isArea || ("w" in v && near(p.w!, v.w) && near(p.h!, v.h));
    });
    return key ? LAYOUT_POINTS[key].label : "";
}

const samePoint = (a: Spot | Area, b: Spot | Area | undefined) =>
    !!b && near(a.x, b.x) && near(a.y, b.y) && ("w" in a ? "w" in b && near(a.w, b.w) && near(a.h, b.h) : !("w" in b));

/**
 * What to store after the points were edited on screen at `size`. Only points that differ from the preset are kept, so the rest follow preset updates.
 * `guessed` are the stand-ins shown for points never picked at this size: one left where it was is not a pick, so it stays missing.
 * Null means nothing differs from the preset, so the user's points can go.
 */
export function layoutFromEdit(edited: Partial<Record<LayoutKey, Spot | Area>>, preset: Partial<Record<LayoutKey, Spot | Area>> | null, size: { w: number; h: number; }, guessed: Partial<Record<LayoutKey, Spot | Area>> = {}): GameLayout | null {
    const spots: GameLayout["spots"] = {};
    for (const key of LAYOUT_KEYS) {
        const v = edited[key];
        if (!v) continue;
        if (preset && samePoint(v, preset[key])) continue;
        if (samePoint(v, guessed[key])) continue;
        spots[key] = "w" in v ? { x: v.x, y: v.y, w: v.w, h: v.h } : { x: v.x, y: v.y };
    }
    return Object.keys(spots).length ? { pickedAt: size, spots } : null;
}

export interface SceneInput {
    layers: OverlayLayers;
    /** A routine runs, so only what it uses right now shows. */
    running: boolean;
    layout: ResolvedLayout | null;
    enter: EnterGame | null;
    target: Omit<NonNullable<OverlayScene["target"]>, "name"> | null;
    click: Omit<NonNullable<OverlayScene["click"]>, "name"> | null;
    status: OverlayScene["status"];
}

/** The scene with only the layers that are on. While a routine runs, only the place it uses right now shows. */
export function buildScene({ layers, running, layout, enter, target, click, status }: SceneInput): OverlayScene {
    const points = layers.points && layout && !running
        ? Object.entries(layout.spots).map(([key, p]) => ({ label: LAYOUT_POINTS[key as keyof typeof LAYOUT_POINTS].label, ...("w" in p ? { x: p.x, y: p.y, w: p.w, h: p.h } : { x: p.x, y: p.y }) }))
        : [];
    const pixels = layers.enter && enter
        ? [
            ...enter.play.map((p, i) => ({ label: `Play ${i + 1}`, x: p.at.x, y: p.at.y, rgb: p.rgb })),
            ...enter.inGame.map((p, i) => ({ label: `In game ${i + 1}`, x: p.at.x, y: p.at.y, rgb: p.rgb })),
        ]
        : [];
    return {
        points,
        pixels,
        target: layers.target && target ? { ...target, name: pointName(layout, target) } : null,
        click: layers.clicks && click ? { ...click, name: pointName(layout, click) } : null,
        status: layers.status ? status : null,
    };
}
