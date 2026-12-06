/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import "./TriggerPill.css";

import { Tooltip } from "@webpack/common";

import type { Trigger } from "../../stores/TriggerStore";
import { TriggerIcon } from "../tabs/stats/parts";

function LayersIcon() {
    return (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M12 3l9 5-9 5-9-5 9-5z" />
            <path d="M3 13l9 5 9-5" />
        </svg>
    );
}

function ChevronIcon() {
    return (
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M6 9l6 6 6-6" />
        </svg>
    );
}

interface TriggerPillProps {
    /** The picked triggers. None shows `emptyLabel`. */
    triggers: Trigger[];
    emptyLabel: string;
    clearLabel: string;
    onOpen: (e: React.MouseEvent) => void;
    onClear: () => void;
    style?: React.CSSProperties;
}

/** A button that shows the picked triggers as stacked icons and a name, and opens a trigger menu. Hover lists the names, the X clears them. */
export function TriggerPill({ triggers, emptyLabel, clearLabel, onOpen, onClear, style }: TriggerPillProps) {
    const names = triggers.map(t => t.name);

    return (
        <Tooltip text={names.join(", ")} shouldShow={names.length > 0}>
            {tipProps => (
                <button
                    {...tipProps}
                    type="button"
                    className={`vc-sora-tpill ${names.length ? "vc-sora-tpill-on" : "vc-sora-tpill-empty"}`}
                    aria-haspopup="menu"
                    style={style}
                    onClick={e => { e.stopPropagation(); onOpen(e); }}
                >
                    {names.length ? (
                        <>
                            <span className="vc-sora-tpill-stack">
                                {triggers.slice(0, 3).map(t => <TriggerIcon key={t.id} src={t.iconUrl} size={16} />)}
                            </span>
                            <span className="vc-sora-tpill-label">{names.length === 1 ? names[0] : `${names.length} triggers`}</span>
                            <span
                                role="button"
                                aria-label={clearLabel}
                                className="vc-sora-tpill-x"
                                onClick={e => { e.stopPropagation(); onClear(); }}
                            >
                                <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" aria-hidden>
                                    <path d="M6 6l12 12M18 6L6 18" />
                                </svg>
                            </span>
                        </>
                    ) : (
                        <>
                            <LayersIcon />
                            <span>{emptyLabel}</span>
                            <ChevronIcon />
                        </>
                    )}
                </button>
            )}
        </Tooltip>
    );
}
