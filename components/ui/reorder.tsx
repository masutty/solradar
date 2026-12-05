/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { React } from "@webpack/common";

const SLIDE = "transform 150ms cubic-bezier(0.2, 0, 0, 1)";

/**
 * Slides the rows of a list to their new place when `order` changes. Give every row `data-flip-key` with its key.
 * Put the returned ref on the rows' container. Nothing slides when the user prefers reduced motion.
 */
export function useFlip<E extends HTMLElement>(order: string[]) {
    const ref = React.useRef<E>(null);
    const last = React.useRef({ order: "", tops: new Map<string, number>() });

    React.useLayoutEffect(() => {
        const box = ref.current;
        if (!box) return;
        const rows = [...box.querySelectorAll<HTMLElement>("[data-flip-key]")];
        const tops = new Map(rows.map(r => [r.dataset.flipKey!, r.offsetTop]));
        const before = last.current;
        last.current = { order: order.join(), tops };
        if (last.current.order === before.order || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

        for (const row of rows) {
            const was = before.tops.get(row.dataset.flipKey!);
            if (was === undefined || was === row.offsetTop) continue;
            row.style.transition = "none";
            row.style.transform = `translateY(${was - row.offsetTop}px)`;
            void row.offsetHeight;
            row.style.transition = SLIDE;
            row.style.transform = "";
            row.addEventListener("transitionend", () => { row.style.transition = ""; }, { once: true });
        }
    });

    return ref;
}

/** Where a dragged row will land: `top` or `bottom` edge of its slot. */
export type DropEdge = "top" | "bottom";

/** The look of the row that is being dragged: lifted, see-through and grabbed. Add `position: relative` to every row. */
export const draggedRow: React.CSSProperties = {
    position: "relative",
    zIndex: 1,
    opacity: 0.6,
    cursor: "grabbing",
    borderRadius: 6,
    background: "var(--background-mod-strong)",
    boxShadow: "0 4px 14px rgba(0, 0, 0, 0.35)",
};

/** The 2px line on the edge of the dragged row. It is drawn over the gap between rows, so nothing shifts. */
export function DropLine({ edge }: { edge: DropEdge; }) {
    return <span aria-hidden style={{ position: "absolute", left: 0, right: 0, [edge]: -5, height: 2, borderRadius: 1, background: "var(--brand-500)", pointerEvents: "none" }} />;
}
