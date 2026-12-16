/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// No Vencord imports here, so the node tests can load this file
import { redactUserPaths } from "../paths";

/** A log line with nothing that opens an account, a server or a webhook: no links, no Roblox command line, no user folder. */
export function cleanLine(text: string): string {
    return redactUserPaths(text)
        .replace(/\(command line:[^)]*\)?/gi, "(command line hidden)")
        .replace(/\b(?:https?|roblox|roblox-player|roblox-studio):\S+/gi, "[link]")
        .replace(/\b(linkCode|code|accessCode|gameinfo|ticket)=\S+/gi, "$1=[hidden]");
}
