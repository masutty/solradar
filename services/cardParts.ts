/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// No Vencord imports here, so the node tests can load this file

// Components V2 pieces shared by every webhook message

export const COMPONENTS_V2_FLAG = 1 << 15;

export const escapeMd = (s: string) => s.replace(/([\\*_`~|[\]<>])/g, "\\$1");

export const text = (content: string) => ({ type: 10, content });
export const separator = () => ({ type: 14, divider: true, spacing: 1 });
export const container = (components: object[], color: number) => ({ type: 17, accent_color: color, components });
export const mediaGallery = (url: string) => ({ type: 12, items: [{ media: { url } }] });

/** Webhooks that do not belong to an app only send components when the URL asks for them */
export function withComponents(url: string): string {
    try {
        const parsed = new URL(url);
        parsed.searchParams.set("with_components", "true");
        return parsed.toString();
    } catch {
        return url;
    }
}
