/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Button } from "@components/Button";
import { Heading } from "@components/Heading";
import { Paragraph } from "@components/Paragraph";
import { openUserProfile } from "@utils/discord";
import type { ReactNode } from "react";

import { ModalContent, ModalFooter, ModalHeader, ModalProps, ModalRoot, ModalSize, openModal } from "../../ui/LegacyModal";
import { COLORS } from "../../ui/styles";
import type { CreditEntry } from "./index";

function CreditModal({ modalProps, entry, avatar, role }: { modalProps: ModalProps; entry: CreditEntry; avatar: ReactNode; role: ReactNode; }) {
    const { discordId } = entry;
    return (
        <ModalRoot {...modalProps} size={ModalSize.SMALL}>
            <ModalHeader className="vc-sora-modal-header vc-sora-modal-header-tall">
                <div style={{ display: "flex", alignItems: "center", gap: 12, minWidth: 0, flex: 1 }}>
                    {avatar}
                    <div style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
                        <Heading tag="h2" className="vc-sora-modal-title" style={{ margin: 0 }}>{entry.name}</Heading>
                        {role}
                    </div>
                </div>
            </ModalHeader>
            <ModalContent>
                <div style={{ display: "flex", flexDirection: "column", gap: 10, padding: "14px 0 18px" }}>
                    {entry.about?.map(text => <Paragraph key={text} style={{ color: COLORS.text, lineHeight: 1.5, textWrap: "pretty" }}>{text}</Paragraph>)}
                </div>
            </ModalContent>
            <ModalFooter className="vc-sora-modal-footer">
                <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, width: "100%" }}>
                    {discordId && (
                        <Button size="small" variant="secondary" onClick={() => { modalProps.onClose(); void openUserProfile(discordId); }}>Discord profile</Button>
                    )}
                    {entry.link && (
                        <Button size="small" variant="secondary" onClick={() => VencordNative.native.openExternal(entry.link!.url)}>{entry.link.label}</Button>
                    )}
                    <Button size="small" onClick={modalProps.onClose}>Close</Button>
                </div>
            </ModalFooter>
        </ModalRoot>
    );
}

export function openCredit(entry: CreditEntry, avatar: ReactNode, role: ReactNode): void {
    openModal(p => <CreditModal modalProps={p} entry={entry} avatar={avatar} role={role} />);
}
