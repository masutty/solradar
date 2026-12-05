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

function normalizeDescribe(s: string): string {
    return s.toLowerCase().replace(/[l1|]/g, "i").replace(/[^a-z0-9]/g, " ").replace(/\s+/g, " ").trim();
}

/** True when some read equals the expected description after folding OCR look-alikes. No substring match, so "5 minutes" never passes for "1 minute". */
export function describeMatches(reads: string[], expected: string): boolean {
    const want = normalizeDescribe(expected);
    if (!want) return false;
    return reads.some(read => normalizeDescribe(read) === want);
}

/** The number most OCR variants agree on, such as 105025 from "x105025", or null when none reads one. */
export function readCount(reads: string[]): number | null {
    const tally = new Map<number, number>();
    for (const read of reads) {
        const digits = read.replace(/[,.\s]/g, "").match(/\d+/);
        if (digits) tally.set(Number(digits[0]), (tally.get(Number(digits[0])) ?? 0) + 1);
    }
    let best: number | null = null, votes = 0;
    for (const [n, v] of tally) if (v > votes) { best = n; votes = v; }
    return best;
}

export function amountMatches(reads: string[], n: number): boolean {
    if (n < 10) return false;
    return reads.some(read => read.replace(/\s+/g, "") === String(n));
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

export function planRound(items: { itemId: string; left: number; perUse: number; out: boolean; }[]): { itemId: string; amount: number; }[] {
    return items
        .filter(item => item.left > 0 && !item.out)
        .map(item => ({ itemId: item.itemId, amount: Math.min(item.perUse, item.left) }));
}

/** The index of the first slot whose OCR reads (one list per slot, one read per variant) match the name, or -1. */
export function firstSlotMatching(reads: string[][], expected: string): number {
    return reads.findIndex(slot => nameMatches(slot, expected));
}

/** Moves a spot or area to slot `index`, counted from 0. */
export function atSlot<T extends { x: number; }>(p: T, pitchX: number, index: number): T {
    return { ...p, x: p.x + pitchX * index };
}

/** A lone digit must score high and beat every other taught digit. Without a score for `n` it never wins. */
export function digitWins(scores: Partial<Record<string, number>>, n: number, min = 0.95): boolean {
    const own = scores[String(n)];
    if (own === undefined || own < min) return false;
    return Object.entries(scores).every(([d, score]) => d === String(n) || score === undefined || own > score);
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

/** Width and height of a base64 PNG, read from its header. Null when it is not a PNG. */
export function pngSize(base64: string): { w: number; h: number; } | null {
    const bytes = atob(base64.slice(0, 44));
    if (!bytes.startsWith("\x89PNG")) return null;
    const at = (i: number) => (bytes.charCodeAt(i) << 24 | bytes.charCodeAt(i + 1) << 16 | bytes.charCodeAt(i + 2) << 8 | bytes.charCodeAt(i + 3)) >>> 0;
    return { w: at(16), h: at(20) };
}

// The only items a test or a digit teaching may select, since a wrong click would spend them
const TEST_ITEM_NAMES = ["Speed Potion", "Fortune Potion III", "Lucky Potion"];

export const TEST_ITEMS_NOTE = "Only Speed Potion, Fortune Potion III or Lucky Potion can be test items";

/** True when the name the game shows is exactly one of the approved test items. */
export function isTestItemName(readName: string): boolean {
    const got = normalizeName(readName);
    return !!got && TEST_ITEM_NAMES.some(name => normalizeName(name) === got);
}

export const GONE_HOLD_MS = 2000;

/** Folds one probe into "the icon has been gone since". It counts as gone only once every probe for `holdMs` agreed. */
export function settleGone(since: number | null, gone: boolean, now: number, holdMs = GONE_HOLD_MS): { since: number | null; settled: boolean; } {
    if (!gone) return { since: null, settled: false };
    const from = since ?? now;
    return { since: from, settled: now - from >= holdMs };
}

/** The amounts below 10 that using `total` in steps of `perUse` types, each of which needs its digit taught. */
export function singleDigitAmounts(total: number, perUse: number): number[] {
    if (perUse < 1 || total < 1) return [];
    const amounts = new Set<number>();
    if (total >= perUse) amounts.add(perUse);
    if (total % perUse) amounts.add(total % perUse);
    return [...amounts].filter(n => n < 10).sort((a, b) => a - b);
}
