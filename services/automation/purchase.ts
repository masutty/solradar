/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { showNotification } from "@api/Notifications";

import { Logger } from "../../logger";
import { purchaseCard } from "./cards";
import { claimPurchaseReport } from "./disengage";
import { lookShot, noPictureNote, post, wantsPicture } from "./report";

const logger = new Logger("SolRadar.Purchase");

/**
 * Tells the user that a Roblox purchase window stopped the automation: a desktop notification now, and a webhook message
 * with a picture when a webhook URL is set. The webhook ignores its toggles for this. Never throws.
 */
export async function reportPurchase(pid: number | undefined, sub?: string): Promise<void> {
    if (!claimPurchaseReport()) return;
    try {
        void showNotification({
            title: "A Roblox purchase window is open",
            body: "Nothing was clicked. Close it yourself.",
            permanent: true,
        });
    } catch (err) {
        logger.warn(`Could not show the notification: ${(err as Error).message}`);
    }

    // A look sends no input, so it is allowed while the latch is set
    const shot = pid && wantsPicture("purchaseBlocked") ? await lookShot(pid) : {};
    post("purchaseBlocked", { jpg: shot.jpg, card: purchaseCard({ sub, noPicture: noPictureNote(shot) }) });
}
