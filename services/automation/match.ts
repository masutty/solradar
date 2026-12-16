/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

export interface OcrVariant {
    prep: "none" | "invert" | "stretch";
    scale: number;
}

export const NAME_VARIANTS: OcrVariant[] = [
    { prep: "invert", scale: 4 },
    { prep: "stretch", scale: 3 },
    { prep: "none", scale: 3 }
];

// OCR cannot tell I, l, 1 and | apart, so fold them before comparing. Case-sensitive on purpose: only then does "Ill" equal "III"
export function normalizeName(s: string): string {
    return s.replace(/[l1|]/g, "I").toLowerCase().replace(/\s+/g, " ").trim();
}

export function nameMatches(reads: string[], expected: string): boolean {
    const want = normalizeName(expected);
    if (!want) return false;
    return reads.some(read => normalizeName(read) === want);
}

/** True when every non-empty read of the amount box is the wanted whole number, and at least one is. Look-alikes of 1 fold to 1. A read with any other digit never matches, so 10 never passes for 1. */
export function amountReadMatches(reads: string[], amount: number): boolean {
    const seen = reads.map(r => r.replace(/[l|I]/g, "1").replace(/\s+/g, "")).filter(r => r !== "");
    return seen.length > 0 && seen.every(r => r === String(amount));
}

/**
 * Whether the amount box holds `amount`. OCR often reads a lone digit as nothing, so an empty read counts when this run
 * itself put `known` in the box with no input since. A read of anything else never counts.
 */
export function amountHolds(reads: string[], amount: number, known: number | null): boolean {
    if (amountReadMatches(reads, amount)) return true;
    return known === amount && reads.every(r => r.trim() === "");
}

export function normalizeDescribe(s: string): string {
    return s.toLowerCase().replace(/[l1|]/g, "i").replace(/[^a-z0-9]/g, " ").replace(/\s+/g, " ").trim();
}

/** True when some read equals the expected description after folding OCR look-alikes. No substring match, so "5 minutes" never passes for "1 minute". */
export function describeMatches(reads: string[], expected: string): boolean {
    const want = normalizeDescribe(expected);
    if (!want) return false;
    return reads.some(read => normalizeDescribe(read) === want);
}

function levenshtein(a: string, b: string): number {
    let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
        const row = [i];
        for (let j = 1; j <= b.length; j++) {
            row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        }
        prev = row;
    }
    return prev[b.length];
}

export function looksLike(read: string, expected: string): boolean {
    const letters = (s: string) => s.toLowerCase().replace(/[^a-z]/g, "");
    const want = letters(expected);
    return levenshtein(letters(read), want) <= Math.max(2, want.length / 4);
}

/**
 * The text that finds this item alone in the game's inventory search, which reads patterns: "$" leaves out "Lucky Potion XL" for "Lucky Potion".
 * A symbol becomes ".", which fits any character. No "^" at the start: many keyboards have it as an accent key, so it would join the next letter.
 */
export const exactSearch = (name: string) => `${name.trim().replace(/[^a-z0-9 ]/gi, ".")}$`;

/** The index of the first slot whose OCR reads (one list per slot, one read per variant) match the name, or -1. */
export function firstSlotMatching(reads: string[][], expected: string): number {
    return reads.findIndex(slot => nameMatches(slot, expected));
}

/** True when some read of the bottom of the screen has the word "Roll", which only shows inside the game. */
export function readsRoll(reads: string[]): boolean {
    return reads.some(read => /\bro[li1|]{2}(?![a-z])/i.test(read));
}

/** Moves a spot or area to slot `index`, counted from 0. */
export function atSlot<T extends { x: number; }>(p: T, pitchX: number, index: number): T {
    return { ...p, x: p.x + pitchX * index };
}

export function sizeMismatch(a: { w: number; h: number; }, b: { w: number; h: number; }, tolerance = 2): boolean {
    return Math.abs(a.w - b.w) > tolerance || Math.abs(a.h - b.h) > tolerance;
}

/** True when a "#rrggbb" color is within `tolerance` on every channel. */
export function colorNear(read: string, want: string, tolerance: number): boolean {
    const channels = (hex: string) => /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex.trim())?.slice(1).map(v => parseInt(v, 16));
    const a = channels(read), b = channels(want);
    return !!a && !!b && a.every((v, i) => Math.abs(v - b[i]) <= tolerance);
}

// How far each color channel may be from the picked color, for the Play and in-game pixels
export const PIXEL_TOLERANCE = 30;

/** True when there is one read per check and every read is near its check's color. An empty set never matches. */
export function pixelsMatch(reads: string[], checks: { rgb: string; }[], tolerance: number): boolean {
    return checks.length > 0 && reads.length === checks.length && checks.every((c, i) => colorNear(reads[i], c.rgb, tolerance));
}

/** True when some color around a point differs from the point's own. White text on a button does, a screen that flashes white does not. */
export function standsOut(around: string[], rgb: string): boolean {
    return around.some(c => !colorNear(c, rgb, PIXEL_TOLERANCE));
}

/** Width and height of a base64 PNG, read from its header. Null when it is not a PNG. */
export function pngSize(base64: string): { w: number; h: number; } | null {
    const bytes = atob(base64.slice(0, 44));
    if (!bytes.startsWith("\x89PNG")) return null;
    const at = (i: number) => (bytes.charCodeAt(i) << 24 | bytes.charCodeAt(i + 1) << 16 | bytes.charCodeAt(i + 2) << 8 | bytes.charCodeAt(i + 3)) >>> 0;
    return { w: at(16), h: at(20) };
}

// The only items a test may select, since a wrong click would spend them
const TEST_ITEM_NAMES = ["Speed Potion", "Fortune Potion III", "Lucky Potion"];

export const TEST_ITEMS_NOTE = "Only Speed Potion, Fortune Potion III or Lucky Potion can be test items";

/** True when the name the game shows is exactly one of the approved test items. */
export function isTestItemName(readName: string): boolean {
    const got = normalizeName(readName);
    return !!got && TEST_ITEM_NAMES.some(name => normalizeName(name) === got);
}

// Longer than a Windows toast (about 5 s), which can cover the buff bar and is not held like SolRadar notifications
export const GONE_HOLD_MS = 6000;

/** Folds one probe into "the icon has been gone since". It counts as gone only once every probe for `holdMs` agreed. */
export function settleGone(since: number | null, gone: boolean, now: number, holdMs = GONE_HOLD_MS): { since: number | null; settled: boolean; } {
    if (!gone) return { since: null, settled: false };
    const from = since ?? now;
    return { since: from, settled: now - from >= holdMs };
}
