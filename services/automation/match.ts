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
