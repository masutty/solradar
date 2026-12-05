/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import type { Item } from "../../stores/AutomationStore";

// Background and flask color pairs, picked from the name so an item keeps its color
const TINTS: [string, string][] = [
    ["#2f2752", "#b9a6ff"],
    ["#16384a", "#7fd3ff"],
    ["#4a3a14", "#ffd36b"],
    ["#1d4028", "#86e39e"],
    ["#4a1f1f", "#ff9c8f"],
    ["#123f3a", "#7fe6d4"],
    ["#3a1f4a", "#e3a6ff"],
];

function tintOf(name: string): [string, string] {
    let h = 0;
    for (const c of name.toLowerCase()) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    return TINTS[h % TINTS.length];
}

// A flask in a color of the item's own. The buff picture is only for finding the buff, it reads badly at this size.
export function ItemIcon({ item, size = 32 }: { item?: Pick<Item, "name">; size?: number; }) {
    const [bg, fg] = tintOf(item?.name ?? "");
    return (
        <span style={{ width: size, height: size, borderRadius: 8, flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center", background: bg, color: fg }}>
            <svg width={size * 0.56} height={size * 0.56} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M9 3h6M10 3v6L4.5 19a1.5 1.5 0 0 0 1.3 2h12.4a1.5 1.5 0 0 0 1.3-2L14 9V3" />
            </svg>
        </span>
    );
}
