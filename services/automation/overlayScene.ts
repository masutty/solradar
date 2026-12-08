/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// No Vencord imports here, so the node tests can load this file
import type { Area, EnterGame, Spot } from "../../stores/AutomationStore";
import { LAYOUT_POINTS, type ResolvedLayout } from "./layout";

/** What the overlay draws. Every place is in percent of the Roblox client area. */
export interface OverlayScene {
    points: { label: string; x: number; y: number; w?: number; h?: number; }[];
    pixels: { label: string; x: number; y: number; rgb: string; }[];
    /** What the current step reads. w and h are 0 for a single pixel. */
    target: { x: number; y: number; w: number; h: number; title: string; read: string; } | null;
    click: { x: number; y: number; label: string; } | null;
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

export type Seen = { target: NonNullable<OverlayScene["target"]>; } | { click: NonNullable<OverlayScene["click"]>; } | null;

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

export interface SceneInput {
    layers: OverlayLayers;
    layout: ResolvedLayout | null;
    enter: EnterGame | null;
    target: OverlayScene["target"];
    click: OverlayScene["click"];
    status: OverlayScene["status"];
}

/** The scene with only the layers that are on. */
export function buildScene({ layers, layout, enter, target, click, status }: SceneInput): OverlayScene {
    const points = layers.points && layout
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
        target: layers.target ? target : null,
        click: layers.clicks ? click : null,
        status: layers.status ? status : null,
    };
}
