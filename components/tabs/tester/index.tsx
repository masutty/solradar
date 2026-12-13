/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { card, COLORS, descriptionText, sectionTitle, tabColumn } from "../../ui/styles";
import { GitChangelog } from "../developer/GitPanel";

export function TesterTab() {
    return (
        <div style={tabColumn}>
            <div style={{ ...card, display: "flex", flexDirection: "column", alignItems: "center", gap: 4, padding: 16, textAlign: "center" }}>
                <span style={{ fontSize: 16, fontWeight: 700, color: COLORS.text }}>Thanks for testing!</span>
                <span style={descriptionText}>You get the new builds first. If something breaks, send a screenshot of what happened.</span>
                <span style={{ fontSize: 18, marginTop: 4 }}>🧪🐛🔧</span>
            </div>

            <p style={sectionTitle}>Changelog from git</p>
            <GitChangelog />
        </div>
    );
}
