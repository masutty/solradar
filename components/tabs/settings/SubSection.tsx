/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { React } from "@webpack/common";

import { COLORS, descriptionText } from "../../ui/styles";
import { Chevron } from "./Block";

// A foldable box inside a Block. `forceOpen` keeps it open regardless of the user's fold, for search hits.
export function SubSection({ title, subtitle, defaultOpen = false, forceOpen = false, children }: {
    title: string;
    subtitle?: string;
    defaultOpen?: boolean;
    forceOpen?: boolean;
    children: React.ReactNode;
}) {
    const [open, setOpen] = React.useState(defaultOpen);
    const expanded = open || forceOpen;
    const toggle = () => setOpen(o => !o);

    return (
        <div style={{ marginLeft: 8, borderRadius: 8, background: "var(--background-mod-normal)" }}>
            <div
                role="button"
                tabIndex={0}
                aria-expanded={expanded}
                onClick={toggle}
                onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(); } }}
                style={{ display: "flex", alignItems: "center", gap: 12, padding: "10px 14px", cursor: "pointer" }}
            >
                <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 2 }}>
                    <span style={{ color: COLORS.label, fontSize: 14, fontWeight: 600 }}>{title}</span>
                    {subtitle && <span style={descriptionText}>{subtitle}</span>}
                </div>
                <span style={{ display: "grid", placeItems: "center", width: 24, height: 24, flexShrink: 0, color: COLORS.muted }}>
                    <Chevron expanded={expanded} />
                </span>
            </div>
            {expanded && (
                <div style={{ display: "flex", flexDirection: "column", gap: 4, padding: "0 8px 8px" }}>
                    {children}
                </div>
            )}
        </div>
    );
}
