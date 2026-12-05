/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import type { Item } from "../../stores/AutomationStore";
import { COLORS } from "../ui/styles";

/** The buff icon of an item, or a flask when it has none. */
export function ItemIcon({ item, size = 32 }: { item?: Pick<Item, "icon">; size?: number; }) {
    const box = { width: size, height: size, borderRadius: 8, flexShrink: 0 } as const;

    if (item?.icon) {
        return <img src={`data:image/png;base64,${item.icon}`} style={{ ...box, objectFit: "contain", imageRendering: "pixelated", background: "var(--background-mod-strong)" }} />;
    }

    return (
        <span style={{ ...box, display: "flex", alignItems: "center", justifyContent: "center", background: "var(--background-mod-strong)", color: COLORS.muted }}>
            <svg width={size * 0.56} height={size * 0.56} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M9 3h6M10 3v6L4.5 19a1.5 1.5 0 0 0 1.3 2h12.4a1.5 1.5 0 0 0 1.3-2L14 9V3" />
            </svg>
        </span>
    );
}
