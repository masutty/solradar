/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import type { CSSProperties } from "react";

// Shared look for every tab, so they all match the Settings tab.
// Text always uses Discord's own font; only versions and IDs use var(--font-code).

export const COLORS = {
    positive: "var(--status-positive)",
    danger: "var(--status-danger)",
    warning: "var(--status-warning)",
    brand: "var(--text-brand)",
    text: "var(--text-default)",
    label: "var(--control-secondary-text-default)",
    muted: "var(--text-muted)",
};

export const sectionTitle: CSSProperties = {
    color: COLORS.muted,
    fontSize: 11,
    fontWeight: 700,
    textTransform: "uppercase",
    letterSpacing: "0.06em",
    margin: "12px 0 0",
};

export const card: CSSProperties = {
    padding: "10px 14px",
    borderRadius: 8,
    background: "var(--background-mod-subtle)",
};

export const rowCard: CSSProperties = {
    ...card,
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
};

export const labelText: CSSProperties = {
    color: COLORS.label,
    fontSize: 14,
    fontWeight: 500,
};

export const descriptionText: CSSProperties = {
    color: COLORS.muted,
    fontSize: 12,
    lineHeight: 1.4,
};

/** A round numbered badge. `done` turns it green. */
export const badge = (done = false): CSSProperties => ({
    width: 26,
    height: 26,
    borderRadius: "50%",
    flexShrink: 0,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    fontSize: 13,
    fontWeight: 700,
    color: "white",
    background: done ? COLORS.positive : "var(--brand-500)",
});

/** A small rounded label. `color` is the text color. */
export const chip = (color: string): CSSProperties => ({
    fontSize: 11,
    fontWeight: 600,
    color,
    background: "var(--background-mod-strong)",
    borderRadius: 999,
    padding: "2px 8px",
    whiteSpace: "nowrap",
});

export const tabColumn: CSSProperties = {
    display: "flex",
    flexDirection: "column",
    gap: 8,
    paddingBottom: 20,
};
