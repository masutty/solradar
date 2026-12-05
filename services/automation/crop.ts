/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import type { Area } from "./helper";

export interface Frame { w: number; h: number; png: string; }

/** Cuts `area` (percent of the frame) out of a base64 PNG frame and returns it as a base64 PNG. */
export function cropPng(frame: Frame, area: Area): Promise<string> {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => {
            const sx = Math.round(area.x / 100 * frame.w);
            const sy = Math.round(area.y / 100 * frame.h);
            const sw = Math.max(1, Math.round(area.w / 100 * frame.w));
            const sh = Math.max(1, Math.round(area.h / 100 * frame.h));
            const canvas = document.createElement("canvas");
            canvas.width = sw;
            canvas.height = sh;
            canvas.getContext("2d")!.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
            resolve(canvas.toDataURL("image/png").split(",")[1]);
        };
        img.onerror = () => reject(new Error("Could not read the snapshot"));
        img.src = `data:image/png;base64,${frame.png}`;
    });
}
