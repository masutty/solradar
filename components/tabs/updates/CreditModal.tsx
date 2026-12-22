/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Button } from "@components/Button";
import { Heading } from "@components/Heading";
import { GithubIcon, WebsiteIcon } from "@components/Icons";
import { Paragraph } from "@components/Paragraph";
import { openUserProfile } from "@utils/discord";
import type { ReactNode } from "react";

import { ModalContent, ModalFooter, ModalHeader, ModalProps, ModalRoot, ModalSize, openModal } from "../../ui/LegacyModal";
import { COLORS } from "../../ui/styles";
import type { CreditEntry } from "./index";

function DiscordIcon() {
    return (
        <svg width={16} height={16} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M20.317 4.37a19.791 19.791 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028 14.09 14.09 0 0 0 1.226-1.994.076.076 0 0 0-.041-.106 13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128 10.2 10.2 0 0 0 .372-.292.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.077.077 0 0 1-.006.127 12.299 12.299 0 0 1-1.873.892.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.03zM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.946 2.418-2.157 2.418z" />
        </svg>
    );
}

function CreditModal({ modalProps, entry, avatar, role }: { modalProps: ModalProps; entry: CreditEntry; avatar: ReactNode; role: ReactNode; }) {
    const { discordId } = entry;
    const author = entry.role === "Author";
    const openProfile = () => { modalProps.onClose(); void openUserProfile(discordId!); };
    return (
        <ModalRoot {...modalProps} size={ModalSize.SMALL}>
            <ModalHeader className="vc-sora-modal-header vc-sora-modal-header-tall">
                <div style={{ display: "flex", alignItems: "center", gap: 12, minWidth: 0, flex: 1 }}>
                    {avatar}
                    <div style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
                        <Heading tag="h2" className="vc-sora-modal-title" style={{ margin: 0 }}>{entry.name}</Heading>
                        {role}
                    </div>
                    <div style={{ display: "flex", gap: 6, marginLeft: "auto", flexShrink: 0 }}>
                        {entry.link && (
                            <button type="button" className="vc-sora-credit-pill" onClick={() => VencordNative.native.openExternal(entry.link!.url)}>
                                {entry.link.url.startsWith("https://github.com/") ? <GithubIcon width={16} height={16} /> : <WebsiteIcon width={16} height={16} />}
                                {entry.link.label}
                            </button>
                        )}
                        {/* The author has a bigger one below */}
                        {discordId && !author && (
                            <button type="button" className="vc-sora-credit-pill vc-sora-credit-pill-discord" onClick={openProfile}>
                                <DiscordIcon />
                                Profile
                            </button>
                        )}
                    </div>
                </div>
            </ModalHeader>
            <ModalContent>
                <div style={{ display: "flex", flexDirection: "column", gap: 10, padding: "14px 0 18px" }}>
                    {entry.about.map(text => <Paragraph key={text} style={{ color: COLORS.text, lineHeight: 1.5, textWrap: "pretty" }}>{text}</Paragraph>)}
                    {entry.dedication && (
                        <figure className="vc-sora-credit-quote">
                            <figcaption>A note from {entry.name}</figcaption>
                            <blockquote>
                                {entry.dedication.map(part => typeof part === "string" ? part : (
                                    <a key={part.url} href={part.url} onClick={e => { e.preventDefault(); VencordNative.native.openExternal(part.url); }}>{part.text}</a>
                                ))}
                            </blockquote>
                        </figure>
                    )}
                    {author && <Button className="vc-sora-credit-profile" onClick={openProfile}>👋 Visit my Discord profile</Button>}
                </div>
            </ModalContent>
            <ModalFooter className="vc-sora-modal-footer">
                <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, width: "100%" }}>
                    <Button size="small" variant="secondary" onClick={modalProps.onClose}>Close</Button>
                </div>
            </ModalFooter>
        </ModalRoot>
    );
}

export function openCredit(entry: CreditEntry, avatar: ReactNode, role: ReactNode): void {
    openModal(p => <CreditModal modalProps={p} entry={entry} avatar={avatar} role={role} />);
}
