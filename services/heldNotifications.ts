/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { showNotification as show } from "@api/Notifications";

import { routineRun } from "./automation/RoutineRunState";

type NotificationData = Parameters<typeof show>[0];

// A desktop notification can cover the Roblox buff bar, and a covered buff icon reads as gone, so notifications wait while a routine runs
const held: NotificationData[] = [];

routineRun.subscribe(state => {
    if (state.status === "running") return;
    for (const data of held.splice(0)) void show(data);
});

/** Shows a notification now, or when the item routine ends if one is running. */
export function showNotification(data: NotificationData): void {
    if (routineRun.get().status === "running") held.push(data);
    else void show(data);
}
