/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Button } from "@components/Button";
import { Paragraph } from "@components/Paragraph";
import { Alerts, React } from "@webpack/common";

import { call, isStop } from "../../../services/automation/helper";
import { lastTour, runGuidedSetup, saveTourPictures } from "../../../services/automation/guide/tour";
import { MIN_BUFFS } from "../../../services/automation/guide/tourSteps";
import { editPointsOnScreen } from "../../../services/automation/overlay";
import { applyPick, LAYOUT_POINTS, layoutProblem, NO_PRESET, ResolvedLayout, resolveLayout } from "../../../services/automation/layout";
import { TEMPLATE_ROUTINE_ID } from "../../../services/automation/template";
import { findRobloxWindow } from "../../../services/WindowsAutoPlay";
import { Area, AutomationStore, LayoutKey, Spot, useAutomation } from "../../../stores/AutomationStore";
import { isTester } from "../../../utils";
import { openPicker } from "../../automation/PickerModal";
import { CustomPresetList } from "./CustomPresetList";
import { card, COLORS, descriptionText, labelText } from "../../ui/styles";

const GROUPS: { title: string; hint: string; keys: LayoutKey[]; }[] = [
    { title: "Inventory", hint: "Be in the game with the inventory closed, so the button shows. Open it on the Items tab to pick the rest of this group.", keys: ["INVENTORY_BUTTON", "INVENTORY_TITLE", "ITEMS_TAB", "SEARCH"] },
    { title: "Item slots", hint: "Open your inventory on the Items tab. Put any two items next to each other in the first two slots.", keys: ["SLOT_CLICK", "SLOT_NAME", "SLOT_SECOND", "SELECTED_INFO"] },
    { title: "Using", hint: "Open your inventory on the Items tab and click an item, so its amount box and Use button show.", keys: ["AMOUNT_CLICK", "AMOUNT_AREA", "USE"] },
    { title: "Bottom bar", hint: "Be in the game. The Roll and Auto roll buttons are at the bottom of the screen.", keys: ["ROLL_AREA", "AUTO_ROLL_AREA"] },
    { title: "Buffs", hint: "Have a potion active, so a buff shows in the bar. Drag over the whole rightmost buff tile, edge to edge: its width also sets the spacing of the other buffs. If the bar shows a + with more buffs hidden, open it first.", keys: ["BUFF_BAR", "BUFF_FIRST", "BUFF_PLUS_AREA"] },
];

const MAXIMIZE_HINT = "Maximize Roblox first, routines always run maximized.";
const fix = (n: number) => String(Math.round(n * 100) / 100);

function describe(p: Spot | Area): string {
    return "w" in p ? `${fix(p.x)}%, ${fix(p.y)}% · ${fix(p.w)} by ${fix(p.h)}` : `${fix(p.x)}%, ${fix(p.y)}%`;
}

// Looks only: finds the window and reads its size, never focuses, maximizes or clicks
async function readWindowSize(): Promise<{ w: number; h: number; }> {
    const pid = await findRobloxWindow("", { logInfo() { }, logWarn() { } });
    if (pid === null) throw { stop: "Roblox is not running" };
    const info = await call<{ w: number; h: number; minimized?: boolean; }>({ op: "info", pid });
    if (info.minimized) throw { stop: "Roblox is minimized. Restore it first." };
    return { w: info.w, h: info.h };
}

/** What the layout uses at the current window size, for headers. */
export function layoutTitle({ source, preset, pickedAt }: ResolvedLayout): string {
    if (source === "preset") return `Preset ${preset}`;
    if (source === "user") return `Set up for ${pickedAt.w}x${pickedAt.h}`;
    return NO_PRESET;
}

const reason = (err: unknown) => isStop(err) ? err.stop : String(err);

function confirmReset(): void {
    Alerts.show({
        title: "Reset game layout",
        body: <Paragraph>Remove your picked points? The preset for your window size is used instead.</Paragraph>,
        confirmText: "Reset",
        cancelText: "Cancel",
        onConfirm: () => AutomationStore.resetLayout(),
    });
}

function confirmGuided(onStart: () => void): void {
    Alerts.show({
        title: "Guided setup",
        body: (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                <Paragraph>It draws over Roblox and asks you to box 4 parts of the game, one screen at a time: the game, the inventory, the buff bar closed and open, and the main menu.</Paragraph>
                <Paragraph>Before you start: join the game, maximize Roblox (not full screen) and keep it so until the end. Have at least {MIN_BUFFS} buffs on.</Paragraph>
                <Paragraph>It only looks at the game. It never clicks, never uses an item. Nothing is saved until you press Save at the end.</Paragraph>
            </div>
        ),
        confirmText: "Start",
        cancelText: "Cancel",
        onConfirm: onStart,
    });
}

function confirmReplacePictures(onReplace: () => void, folder: string): void {
    Alerts.show({
        title: "Replace the pictures?",
        body: <Paragraph>{folder} Its files with the same names are replaced.</Paragraph>,
        confirmText: "Replace",
        cancelText: "Cancel",
        onConfirm: onReplace,
    });
}

function PointRow({ id, value, busy, onPick }: { id: LayoutKey; value: Spot | Area | null; busy: boolean; onPick: () => void; }) {
    return (
        <div style={{ display: "flex", alignItems: "center", gap: 10, minHeight: 32 }}>
            <span style={{ ...labelText, fontSize: 13, flex: 1, minWidth: 0 }}>{LAYOUT_POINTS[id].label}</span>
            <span style={{ ...descriptionText, fontFamily: "var(--font-code)", color: value ? COLORS.muted : COLORS.warning, flexShrink: 0 }}>
                {value ? describe(value) : "Not picked"}
            </span>
            <Button size="small" variant="secondary" disabled={busy} onClick={onPick}>Pick</Button>
        </div>
    );
}

export function GameLayoutSetup() {
    const { layout, routines } = useAutomation();
    const [busy, setBusy] = React.useState(false);
    const [notice, setNotice] = React.useState<string | null>(null);
    const [seen, setSeen] = React.useState<{ title: string; detail: string; bad: boolean; } | null>(null);

    const resolved = resolveLayout(layout, AutomationStore.currentSize());
    const edited = !!routines.find(r => r.id === TEMPLATE_ROUTINE_ID)?.edited;

    const check = async () => {
        setBusy(true);
        setSeen(null);
        try {
            const size = await readWindowSize();
            AutomationStore.noteSize(size);
            const problem = layoutProblem(AutomationStore.layout(), size);
            setSeen({ title: `Your Roblox window is ${size.w}x${size.h}. ${problem ?? "It matches."}`, detail: MAXIMIZE_HINT, bad: !!problem });
        } catch (err) {
            setSeen({ title: "Could not check", detail: reason(err), bad: true });
        } finally {
            setBusy(false);
        }
    };

    const editOnScreen = async () => {
        setBusy(true);
        setSeen(null);
        try {
            setNotice(await editPointsOnScreen());
        } catch (err) {
            setNotice(`Could not edit on screen: ${reason(err)}`);
        } finally {
            setBusy(false);
        }
    };

    const [pictures, setPictures] = React.useState(false);

    const guided = () => confirmGuided(async () => {
        setBusy(true);
        setSeen(null);
        try {
            const res = await runGuidedSetup();
            setNotice(res.message);
            setPictures(isTester() && Object.keys(res.shots).length > 0);
        } catch (err) {
            setNotice(`The guided setup failed: ${reason(err)}`);
        } finally {
            setBusy(false);
        }
    });

    const savePictures = async (replace = false) => {
        const res = await saveTourPictures(replace);
        if (res.ok) setNotice(`Saved the pictures in ${res.folder}. Send that folder to the developer.`);
        else if (res.exists) confirmReplacePictures(() => void savePictures(true), res.error);
        else setNotice(`Could not save the pictures: ${res.error}`);
    };

    const pick = async (key: LayoutKey) => {
        const { kind, label } = LAYOUT_POINTS[key];
        setBusy(true);
        try {
            const res = await openPicker({ mode: kind, title: `Pick ${label.toLowerCase()}`, initial: resolved.missing.includes(key) ? undefined : resolved.spots[key] });
            if (!res) return;
            const value = kind === "spot" ? ("spot" in res ? res.spot : null) : ("area" in res ? res.area : null);
            if (!value) return;
            const size = await readWindowSize();
            AutomationStore.noteSize(size);
            const out = applyPick(AutomationStore.layout(), key, value, size);
            AutomationStore.saveLayout(out.layout);
            setNotice(out.cleared ? `Your window is now ${size.w}x${size.h}. Points from another size were cleared; pick all of them again.` : null);
            setSeen(null);
        } catch (err) {
            setNotice(`Could not save the point: ${reason(err)}`);
        } finally {
            setBusy(false);
        }
    };

    return (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <div style={{ ...card, display: "flex", alignItems: "center", gap: 12, minHeight: 56 }}>
                <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 2 }}>
                    <span style={{ ...labelText, color: (seen ? seen.bad : resolved.source === "none") ? COLORS.warning : COLORS.label }}>{seen?.title ?? layoutTitle(resolved)}</span>
                    <span style={descriptionText}>{seen?.detail ?? `${MAXIMIZE_HINT} Only looks at the window. It does not click or move the mouse.`}</span>
                </div>
                <Button size="small" variant="secondary" disabled={busy} onClick={check}>Check my window</Button>
            </div>
            <div style={{ ...card, display: "flex", alignItems: "center", gap: 12 }}>
                <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 2 }}>
                    <span style={labelText}>{resolved.source === "none" ? "Set up this window size" : "Guided setup"}</span>
                    <span style={descriptionText}>
                        {resolved.source === "none"
                            ? "No preset fits your window. Guided: box 4 parts of the game over Roblox, about 2 minutes, and save them as a preset you can share. By hand: drag every point yourself."
                            : "Box 4 parts of the game over Roblox and save them as a preset for your window size, to share or to fix a preset that is off."}
                    </span>
                </div>
                <div style={{ display: "flex", gap: 8, flexShrink: 0 }}>
                    <Button size="small" variant={resolved.source === "none" ? "primary" : "secondary"} disabled={busy} onClick={guided}>{resolved.source === "none" ? "Guided (recommended)" : "Run guided setup"}</Button>
                    {resolved.source === "none" && <Button size="small" variant="secondary" disabled={busy} onClick={editOnScreen}>By hand</Button>}
                </div>
            </div>
            {pictures && lastTour() && (
                <div style={{ ...card, display: "flex", alignItems: "center", gap: 12 }}>
                    <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 2 }}>
                        <span style={labelText}>Pictures for the developer</span>
                        <span style={descriptionText}>Saves the 5 screens of this setup and the preset into a folder in Downloads, so the next version can ship this preset.</span>
                    </div>
                    <Button size="small" variant="secondary" onClick={() => void savePictures()}>Save pictures</Button>
                </div>
            )}
            <div style={{ ...card, display: "flex", alignItems: "center", gap: 12 }}>
                <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 2 }}>
                    <span style={labelText}>Edit on screen</span>
                    <span style={descriptionText}>Shows every point over Roblox. Drag them and pull a corner to resize, then Save. Esc or Cancel closes without saving. If a snipe starts, it closes before anything is clicked.</span>
                </div>
                <Button size="small" variant="secondary" disabled={busy} onClick={editOnScreen}>Edit on screen</Button>
            </div>
            {notice && <div style={{ ...card, color: COLORS.warning, fontSize: 13 }}>{notice}</div>}
            <CustomPresetList />
            {edited && <div style={{ ...card, ...descriptionText }}>You edited the click path by hand, so it keeps its own positions. Change them in Advanced, under How the game is clicked.</div>}
            {GROUPS.map(group => (
                <div key={group.title} style={{ ...card, display: "flex", flexDirection: "column", gap: 6 }}>
                    <div style={{ display: "flex", flexDirection: "column", gap: 2, marginBottom: 4 }}>
                        <span style={labelText}>{group.title}</span>
                        <span style={descriptionText}>{group.hint}</span>
                    </div>
                    {group.keys.map(key => (
                        <PointRow key={key} id={key} busy={busy} onPick={() => pick(key)} value={resolved.missing.includes(key) ? null : resolved.spots[key]} />
                    ))}
                </div>
            ))}
            <div>
                <Button size="small" variant="dangerSecondary" disabled={!layout} onClick={confirmReset}>Reset to the built-in layout</Button>
            </div>
        </div>
    );
}
