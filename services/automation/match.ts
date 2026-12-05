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
