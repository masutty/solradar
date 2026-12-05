/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import type { Area, ImageRef, OnFail, Step, TextRef } from "../../stores/AutomationStore";
import { BUILTIN_PICTURES } from "../../services/automation/template";

export type Block = "before" | "guards" | "perItem" | "afterRound";
export type Kind = Step["kind"];

export const BLOCKS: { id: Block; title: string; hint: string; }[] = [
    { id: "before", title: "Before", hint: "Runs once when the run starts." },
    { id: "guards", title: "Guards", hint: "Checked at the start of every round. A failed guard stops the run." },
    { id: "perItem", title: "Per item", hint: "Runs once for each item that has some left, in every round." },
    { id: "afterRound", title: "After round", hint: "Runs once per round, after every item was used." },
];

const COMMON: Kind[] = ["click", "clickIfSeen", "type", "key", "wait", "waitText", "checkText", "checkColor", "waitImage", "waitChange"];

// findSlot only makes sense per item, and guards only hold checks
export const KINDS_BY_BLOCK: Record<Block, Kind[]> = {
    before: COMMON,
    guards: ["checkText", "checkColor"],
    perItem: [...COMMON, "findSlot"],
    afterRound: COMMON,
};

export const KIND_LABEL: Record<Kind, string> = {
    click: "Click",
    clickIfSeen: "Click if seen",
    type: "Type",
    key: "Press key",
    wait: "Wait",
    waitText: "Wait for text",
    checkText: "Check text",
    checkColor: "Check color",
    waitImage: "Wait for picture",
    waitChange: "Wait for change",
    findSlot: "Find item slot",
};

const AREA: Area = { x: 40, y: 40, w: 10, h: 5 };
const STOP: OnFail = { action: "stop", reason: "" };

export function newStep(kind: Kind): Step {
    const text: TextRef = { literal: "" };
    switch (kind) {
        case "click": return { kind, spot: { x: 50, y: 50 }, afterMs: 300 };
        case "clickIfSeen": return { kind, area: AREA, image: { templateId: crypto.randomUUID() }, minScore: 0.8 };
        case "type": return { kind, text, clearFirst: false, enterAfter: false };
        case "key": return { kind, key: "Escape" };
        case "wait": return { kind, ms: 500 };
        case "waitText": return { kind, area: AREA, text, timeoutMs: 10_000, onFail: STOP };
        case "checkText": return { kind, area: AREA, text, onFail: STOP };
        case "checkColor": return { kind, point: { x: 50, y: 50 }, color: "#ffffff", tolerance: 24, onFail: STOP };
        case "waitImage": return { kind, area: AREA, image: { templateId: crypto.randomUUID() }, until: "seen", minScore: 0.8, timeoutMs: 5000, onFail: STOP };
        case "waitChange": return { kind, area: AREA, timeoutMs: 3000, onFail: STOP };
        case "findSlot": return { kind, nameArea: AREA, clickSpot: { x: 50, y: 50 }, pitchX: 5, count: 6, text: { item: "name" }, timeoutMs: 10_000, onFail: { action: "skip", reason: "Out of the item" } };
    }
}

const lacksPng = (ref?: ImageRef) => !!ref && "templateId" in ref && !ref.png && !BUILTIN_PICTURES[ref.templateId];

export const needsPicture = (step: Step) => lacksPng("image" in step ? step.image : undefined) || lacksPng(step.when?.image);

const textLabel = (t: TextRef) => "literal" in t ? `"${t.literal}"` : `the item ${t.item}`;

/** One short line for the step list. */
export function describeStep(step: Step): string {
    switch (step.kind) {
        case "click": return `${Math.round(step.spot.x)}%, ${Math.round(step.spot.y)}%`;
        case "clickIfSeen": return "a picture";
        case "type": return textLabel(step.text);
        case "key": return step.key;
        case "wait": return `${step.ms} ms`;
        case "waitText": case "checkText": return textLabel(step.text);
        case "checkColor": return step.color;
        case "waitImage": return step.until === "seen" ? "until seen" : "until gone";
        case "waitChange": return "the area changes";
        case "findSlot": return textLabel(step.text);
    }
}
