/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// No Vencord imports here, so the node tests can load this file

type Box = { x: number; y: number; w: number; h: number; };
type Size = { w: number; h: number; };

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);

/** The part of the frame to zoom on around `area` (percent), and the corner to draw it in, both in pixels. The corner is the one far from the mark. */
export function insetFor(area: Box, size: Size): { from: Box; to: Box; } {
    const w = clamp(Math.max(area.w * 1.3, 24), 0, 100) / 100 * size.w;
    const h = clamp(Math.max(area.h * 2.5, 15), 0, 100) / 100 * size.h;
    const cx = (area.x + area.w / 2) / 100 * size.w;
    const cy = (area.y + area.h / 2) / 100 * size.h;
    const from = { x: clamp(cx - w / 2, 0, size.w - w), y: clamp(cy - h / 2, 0, size.h - h), w, h };

    const scale = Math.min(size.w * 0.48 / w, size.h * 0.4 / h);
    const pad = size.w * 0.02;
    const to = { w: w * scale, h: h * scale, x: 0, y: 0 };
    to.x = cx < size.w / 2 ? size.w - to.w - pad : pad;
    to.y = cy < size.h / 2 ? size.h - to.h - pad : pad;
    return { from, to };
}

/** Draws where the bot looked or clicked on a base64 JPEG of the game, with a zoom in a corner. An area with no size is a click. */
export async function markPicture(jpg: string, area: Box): Promise<string> {
    const img = new Image();
    img.src = `data:image/jpeg;base64,${jpg}`;
    await img.decode();
    const size = { w: img.naturalWidth, h: img.naturalHeight };
    const canvas = document.createElement("canvas");
    canvas.width = size.w;
    canvas.height = size.h;
    const g = canvas.getContext("2d")!;
    g.drawImage(img, 0, 0);

    const line = Math.max(2, size.w / 480);
    const stroke = (draw: () => void) => {
        // A dark edge keeps the mark visible on any background
        for (const [color, width] of [["#000", line * 2], ["#fa3c42", line]] as const) {
            g.strokeStyle = color;
            g.lineWidth = width;
            g.beginPath();
            draw();
            g.stroke();
        }
    };
    const x = area.x / 100 * size.w, y = area.y / 100 * size.h;
    if (area.w && area.h) stroke(() => g.rect(x - line * 2, y - line * 2, area.w / 100 * size.w + line * 4, area.h / 100 * size.h + line * 4));
    else {
        const r = size.w * 0.0115;
        stroke(() => {
            g.arc(x, y, r, 0, Math.PI * 2);
            for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
                g.moveTo(x + dx * r * 0.7, y + dy * r * 0.7);
                g.lineTo(x + dx * r * 1.6, y + dy * r * 1.6);
            }
        });
    }

    const { from, to } = insetFor(area, size);
    g.drawImage(canvas, from.x, from.y, from.w, from.h, to.x, to.y, to.w, to.h);
    g.strokeStyle = "#fff";
    g.lineWidth = line;
    g.strokeRect(to.x, to.y, to.w, to.h);
    return canvas.toDataURL("image/jpeg", 0.85).split(",")[1];
}
