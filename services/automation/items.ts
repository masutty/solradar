/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import type { Item, Plan } from "../../stores/AutomationStore";
import { BUILTIN_ITEMS } from "./builtinItems";

const FIELDS = ["name", "search", "readName", "icon", "iconTilePx", "lasts", "durationSec", "describe", "testItem"] as const;

const norm = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();

/** True when the id belongs to a built-in item. */
export const isBuiltinId = (id: string, builtins: readonly Item[] = BUILTIN_ITEMS) => builtins.some(b => b.id === id);

/** True when the item holds nothing that the built-in item of its id does not. */
export function sameAsBuiltin(item: Item, builtins: readonly Item[] = BUILTIN_ITEMS): boolean {
    const b = builtins.find(x => x.id === item.id);
    return !!b && FIELDS.every(k => item[k] === b[k]);
}

/** The built-in items first, each replaced by the stored item of the same id, then the other stored items. */
export function mergeItems(own: Item[], builtins: readonly Item[] = BUILTIN_ITEMS): Item[] {
    const byId = new Map(own.map(i => [i.id, i]));
    return [
        ...builtins.map((b): Item => {
            const mine = byId.get(b.id);
            return mine ? { ...mine, origin: "changed" } : { ...b, origin: "builtin" };
        }),
        ...own.filter(i => !isBuiltinId(i.id, builtins)),
    ];
}

/** Drops `origin`, which is only set on the merged list. */
export function storedItem({ origin, ...item }: Item): Item {
    return item;
}

/**
 * Stored items with the name of a built-in item become that item: kept as the user's version of it when they differ, else dropped.
 * The steps of the routines move to the built-in id. `adopted` lists the names that moved.
 */
export function adoptBuiltins(own: Item[], plans: Plan[], builtins: readonly Item[] = BUILTIN_ITEMS): { items: Item[]; plans: Plan[]; adopted: string[]; } {
    const moved = new Map<string, string>();
    const taken = new Set(own.filter(i => isBuiltinId(i.id, builtins)).map(i => i.id));
    const items: Item[] = [];
    for (const item of own) {
        const b = isBuiltinId(item.id, builtins) ? undefined : builtins.find(x => !taken.has(x.id) && norm(x.readName) === norm(item.readName));
        if (!b) {
            items.push(item);
            continue;
        }
        moved.set(item.id, b.id);
        taken.add(b.id);
        const mine = { ...item, id: b.id };
        if (!sameAsBuiltin(mine, builtins)) items.push(mine);
    }
    if (!moved.size) return { items: own, plans, adopted: [] };
    const remap = (p: Plan): Plan => ({
        ...p,
        steps: p.steps.map(s => "itemId" in s && moved.has(s.itemId) ? { ...s, itemId: moved.get(s.itemId)! } : s),
    });
    return { items, plans: plans.map(remap), adopted: own.filter(i => moved.has(i.id)).map(i => i.name) };
}
