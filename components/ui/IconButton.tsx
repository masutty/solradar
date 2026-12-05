/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import "./iconButton.css";

import { Button } from "@components/Button";
import { Tooltip } from "@webpack/common";
import type { ReactNode } from "react";

// `danger` is for a remove button: its icon and border turn red on hover
export function SmallIconButton({ tooltip, children, danger, onClick }: { tooltip: string; children: ReactNode; danger?: boolean; onClick: () => void; }) {
    return (
        <Tooltip text={tooltip}>
            {props => (
                <Button {...props} className={danger ? "vc-sora-icon-danger" : undefined} size="small" variant="secondary" style={{ minWidth: 30, width: 30, padding: 0 }} aria-label={tooltip} onClick={onClick}>
                    {children}
                </Button>
            )}
        </Tooltip>
    );
}

const icon = { width: 16, height: 16, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2.4, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true } as const;

export const CloseGlyph = () => <svg {...icon}><path d="M6 6l12 12M18 6L6 18" /></svg>;
export const TrashGlyph = () => <svg {...icon} strokeWidth={2}><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6" /></svg>;
