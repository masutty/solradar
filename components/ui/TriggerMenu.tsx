/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import "./triggerMenu.css";

import { ContextMenuApi, Menu, React } from "@webpack/common";

import { getLayout, Trigger, useFolders } from "../../stores/TriggerStore";
import { pickGroups } from "../tabs/stats/pick";
import { TriggerIcon } from "../tabs/stats/parts";
import { FolderGlyph } from "../tabs/triggers/folders";

export type Tick = "on" | "part" | "off";

function TickBox({ state }: { state: Tick; }) {
    return (
        <span className={`vc-sora-stats-pick-box${state === "off" ? "" : " on"}`} aria-hidden>
            {state !== "off" && (
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round">
                    <path d={state === "on" ? "M5 12.5l4.5 4.5L19 7.5" : "M6 12h12"} />
                </svg>
            )}
        </span>
    );
}

interface TriggerMenuProps {
    /** Ids start with this, so two menus never share one */
    idPrefix: string;
    label: string;
    triggers: Trigger[];
    /** Items above the folders */
    header?: React.ReactNode;
    keyOf: (t: Trigger) => string;
    tick: (keys: string[]) => Tick;
    onToggle: (keys: string[]) => void;
    /** Shown at the end of a trigger's row */
    note?: (t: Trigger) => React.ReactNode;
    /** A trigger that cannot be picked */
    disabled?: (t: Trigger) => boolean;
    onClose: () => void;
}

/** A Discord menu of triggers: folders are submenus that tick all their triggers, loose triggers sit between them. */
export function TriggerMenu({ idPrefix, label, triggers, header, keyOf, tick, onToggle, note, disabled, onClose }: TriggerMenuProps) {
    const folders = useFolders();
    const groups = pickGroups(triggers, folders, getLayout());
    const byId = new Map(triggers.map(t => [t.id, t]));
    const keysOf = (g: { triggers: { id: string; }[]; }) => g.triggers.map(t => keyOf(byId.get(t.id)!));

    // Discord closes the menu when a row with a submenu is clicked, so a click on a folder row is caught before React sees it
    const keysOfRef = React.useRef(keysOf);
    keysOfRef.current = keysOf;
    const toggleRef = React.useRef(onToggle);
    toggleRef.current = onToggle;
    const groupsRef = React.useRef(groups);
    groupsRef.current = groups;
    React.useEffect(() => {
        const onClick = (e: MouseEvent) => {
            const row = (e.target as Element | null)?.closest?.("[role=menuitem]");
            const id = row?.querySelector<HTMLElement>("[data-sora-folder]")?.dataset.soraFolder;
            const group = id && groupsRef.current.find(g => g.folder?.id === id);
            if (!group) return;
            e.stopPropagation();
            e.preventDefault();
            toggleRef.current(keysOfRef.current(group));
        };
        document.addEventListener("click", onClick, true);
        return () => document.removeEventListener("click", onClick, true);
    }, []);

    return (
        <Menu.Menu navId={`${idPrefix}-triggers`} onClose={onClose} aria-label={label}>
            {header}
            {groups.map((g, i) => {
                const keys = keysOf(g);
                const items = g.triggers.map(pt => {
                    const t = byId.get(pt.id)!;
                    return (
                        <Menu.MenuCheckboxItem
                            key={t.id}
                            id={`${idPrefix}-trigger-${g.folder?.id ?? "loose"}-${keyOf(t)}`}
                            label={(
                                <span className="vc-sora-stats-pick-row">
                                    <TriggerIcon src={t.iconUrl} size={18} />
                                    <span className="vc-sora-stats-pick-name">{t.name}</span>
                                    {note?.(t)}
                                </span>
                            ) as unknown as string}
                            disabled={disabled?.(t)}
                            checked={tick([keyOf(t)]) === "on"}
                            action={() => onToggle([keyOf(t)])}
                        />
                    );
                });
                return (
                    <React.Fragment key={g.folder?.id ?? `loose-${i}`}>
                        {!g.folder && i > 0 && <Menu.MenuSeparator />}
                        {g.folder
                            ? (
                                // Hover opens the folder's triggers; a click ticks them all (see the click listener above), Enter runs action and closes the menu
                                <Menu.MenuItem
                                    id={`${idPrefix}-folder-${g.folder.id}`}
                                    label={(
                                        <span className="vc-sora-stats-pick-row" data-sora-folder={g.folder.id}>
                                            <span className="vc-sora-stats-pick-folder" style={{ "--sora-fc": folders.find(f => f.id === g.folder!.id)?.color } as React.CSSProperties}>
                                                <FolderGlyph size={18} />
                                            </span>
                                            <span className="vc-sora-stats-pick-name">{g.folder.name}</span>
                                            <TickBox state={tick(keys)} />
                                        </span>
                                    ) as unknown as string}
                                    action={() => onToggle(keys)}
                                >
                                    {items}
                                </Menu.MenuItem>
                            )
                            : items}
                    </React.Fragment>
                );
            })}
        </Menu.Menu>
    );
}

/** Opens a trigger menu under the click. It closes with the window resizing too. */
export function openTriggerMenu(e: React.MouseEvent, menu: (onClose: () => void) => React.ReactNode): void {
    const onResize = () => ContextMenuApi.closeContextMenu();
    window.addEventListener("resize", onResize);
    const onClose = () => { window.removeEventListener("resize", onResize); ContextMenuApi.closeContextMenu(); };

    ContextMenuApi.openContextMenu(e, () => <>{menu(onClose)}</>);
}
