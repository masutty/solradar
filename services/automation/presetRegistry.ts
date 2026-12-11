/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { type Preset, PRESETS } from "./presets";

let custom: Preset[] = [];

/** The custom presets in use, one per size. They win over the shipped presets. */
export function setCustomPresets(list: Preset[]) {
    custom = list;
}

/** Every preset a lookup may use: custom first, then the shipped ones. */
export function allPresets(): Preset[] {
    return custom.length ? [...custom, ...PRESETS] : PRESETS;
}
