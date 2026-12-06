/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Menu, React } from "@webpack/common";

import { useTriggers } from "../../../stores/TriggerStore";
import { openTriggerMenu, TriggerMenu } from "../../ui/TriggerMenu";
import { TriggerPill } from "../../ui/TriggerPill";
import { Selection, tickState, toggleNames } from "./pick";

function PickerMenu({ initial, counts, onChange, onClose }: { initial: Selection; counts: Map<string, number>; onChange: (s: Selection) => void; onClose: () => void; }) {
    const triggers = useTriggers();
    const [selection, setSelection] = React.useState<Selection>(initial);

    const allNames = triggers.map(t => t.name);
    const change = (names: string[]) => {
        const next = toggleNames(selection, names, allNames);
        setSelection(next);
        onChange(next);
    };
    const clear = () => { setSelection(null); onChange(null); };

    return (
        <TriggerMenu
            idPrefix="vc-sora-stats"
            label="Triggers"
            triggers={triggers}
            header={(
                <>
                    <Menu.MenuCheckboxItem id="vc-sora-stats-trigger-all" label="All triggers" checked={selection === null} action={clear} />
                    <Menu.MenuSeparator />
                </>
            )}
            keyOf={t => t.name}
            tick={names => tickState(selection, names)}
            onToggle={change}
            note={t => <span className="vc-sora-stats-pick-count">{counts.get(t.name) ?? 0}</span>}
            onClose={onClose}
        />
    );
}

function openMenu(e: React.MouseEvent, selection: Selection, counts: Map<string, number>, onChange: (s: Selection) => void) {
    openTriggerMenu(e, onClose => <PickerMenu initial={selection} counts={counts} onChange={onChange} onClose={onClose} />);
}

/** A dropdown for which triggers and folders the whole Stats tab shows. No selection means all triggers. */
export function TriggerPicker({ selection, counts, onChange }: { selection: Selection; counts: Map<string, number>; onChange: (s: Selection) => void; }) {
    const picked = useTriggers().filter(t => selection?.has(t.name));

    return (
        <TriggerPill
            triggers={picked}
            emptyLabel="All triggers"
            clearLabel="Show all triggers"
            onOpen={e => openMenu(e, selection, counts, onChange)}
            onClear={() => onChange(null)}
        />
    );
}
