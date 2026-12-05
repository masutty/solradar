/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { showNotification } from "@api/Notifications";

import { Logger } from "../../logger";
import { claimPurchaseReport } from "./disengage";
import { call } from "./helper";
import { PURCHASE_OPEN, PURCHASE_TITLE } from "./history";
import { automationWebhookUrl, sendAutomationEvent } from "./webhook";

const logger = new Logger("SolRadar.Purchase");

/**
 * Tells the user that a Roblox purchase window stopped the automation: a desktop notification now, and a webhook message
 * with a picture when a webhook URL is set. The webhook ignores its toggles for this. Never throws.
 */
export async function reportPurchase(pid: number | undefined, lines: string[] = []): Promise<void> {
    if (!claimPurchaseReport()) return;
    try {
        void showNotification({
            title: "SolRadar: a purchase window is open",
            body: `${PURCHASE_OPEN}. Close it yourself.`,
            permanent: true,
        });
    } catch (err) {
        logger.warn(`Could not show the notification: ${(err as Error).message}`);
    }

    if (!automationWebhookUrl()) return;
    try {
        // A look sends no input, so it is allowed while the latch is set
        const png = pid
            ? await call<{ png?: string; visible?: boolean; }>({ op: "snapshot", pid, save: true, look: true }).then(r => r.visible ? r.png : undefined, () => undefined)
            : undefined;
        await sendAutomationEvent("purchaseBlocked", { title: PURCHASE_TITLE, lines: [...lines, `Reason: ${PURCHASE_OPEN}`], png });
    } catch (err) {
        logger.warn(`Webhook failed: ${(err as Error).message}`);
    }
}
