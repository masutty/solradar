/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import "../ui/modal.css";

import { Button } from "@components/Button";
import { Heading } from "@components/Heading";
import { React } from "@webpack/common";

import { cropPng, Frame } from "../../services/automation/crop";
import { call, isStop } from "../../services/automation/helper";
import { sizeMismatch } from "../../services/automation/match";
import { routineRun } from "../../services/automation/RoutineRunState";
import { buffGrid, COVERED, pickedAtSize } from "../../services/automation/teach";
import { BUFF_CELL_VIEW, BUFF_ICON_STRIP } from "../../services/automation/template";
import { findRobloxWindow } from "../../services/WindowsAutoPlay";
import { ModalContent, ModalFooter, ModalHeader, ModalProps, ModalRoot, ModalSize, openModal } from "../ui/LegacyModal";
import { COLORS, descriptionText } from "../ui/styles";

interface Cell { index: number; view: string; strip: string; }

const HINT = "Use one of the item yourself first, so its buff shows in the bar. If the bar shows a + with more buffs hidden, open it first.";

async function cutCells(frame: Frame): Promise<Cell[]> {
    const { first, pitchX, cells } = buffGrid();
    const width = Math.abs(pitchX);
    const out: Cell[] = [];
    for (let i = 0; i < cells; i++) {
        const start = first.x + i * pitchX;
        const view = { x: start + BUFF_CELL_VIEW.dx, y: BUFF_CELL_VIEW.y, w: width, h: BUFF_CELL_VIEW.h };
        if (view.x < 0 || view.x + view.w > 100 || view.y + view.h > 100) continue;
        const strip = { x: start + BUFF_ICON_STRIP.dx, y: BUFF_ICON_STRIP.y, w: BUFF_ICON_STRIP.w, h: BUFF_ICON_STRIP.h };
        out.push({ index: i, view: await cropPng(frame, view), strip: await cropPng(frame, strip) });
    }
    // Cell 0 is the rightmost, the gallery reads left to right as on screen
    return out.reverse();
}

function BuffPickerModal({ modalProps, done }: { modalProps: ModalProps; done: (png: string | null) => void; }) {
    const [cells, setCells] = React.useState<Cell[]>([]);
    const [busy, setBusy] = React.useState<string | null>(null);
    const [error, setError] = React.useState<string | null>(null);
    const [selected, setSelected] = React.useState<number | null>(null);

    const take = async () => {
        setError(null);
        setSelected(null);
        setBusy("Taking the snapshot...");
        if (routineRun.get().status === "running") {
            setBusy(null);
            return setError("A routine is running, stop it first.");
        }
        try {
            const pid = await findRobloxWindow("", { logInfo() { }, logWarn() { } });
            if (pid === null) throw { stop: "Roblox is not running" };
            const size = await call<{ w: number; h: number; minimized?: boolean; }>({ op: "info", pid });
            if (size.minimized) return setError("Roblox is minimized. Restore it first.");
            const pickedAt = pickedAtSize();
            if (sizeMismatch(size, pickedAt)) return setError(`Roblox is ${size.w}x${size.h}, but the spots were set up for ${pickedAt.w}x${pickedAt.h}. Maximize the window.`);
            const res = await call<Frame & { visible?: boolean; }>({ op: "snapshot", pid, look: true, save: true });
            if (!res.visible) return setError(COVERED);
            setCells(await cutCells(res));
        } catch (err) {
            setError(isStop(err) ? err.stop : String(err));
        } finally {
            setBusy(null);
        }
    };

    React.useEffect(() => { take(); }, []);

    const chosen = cells.find(c => c.index === selected);

    return (
        <ModalRoot {...modalProps} size={ModalSize.LARGE}>
            <ModalHeader className="vc-sora-modal-header vc-sora-modal-header-tall">
                <Heading tag="h2" className="vc-sora-modal-title" style={{ margin: 0, flex: 1 }}>Pick the buff icon</Heading>
            </ModalHeader>

            <ModalContent>
                <div style={{ display: "flex", flexDirection: "column", gap: 10, padding: "12px 0 16px" }}>
                    <span style={{ ...descriptionText, fontSize: 13 }}>{HINT}</span>
                    <div style={{ display: "flex", alignItems: "center", gap: 10, minHeight: 32 }}>
                        <Button size="small" variant="secondary" disabled={!!busy} onClick={take}>Take again</Button>
                        <span style={{ ...descriptionText, fontSize: 13 }}>{busy ?? "Click the buff you want."}</span>
                    </div>
                    <div style={{ height: 36, overflowY: "auto", color: COLORS.danger, fontSize: 13 }}>{error}</div>

                    <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignContent: "flex-start", height: 350, overflowY: "auto" }}>
                        {cells.map(c => (
                            <img
                                key={c.index}
                                src={`data:image/png;base64,${c.view}`}
                                onClick={() => setSelected(c.index)}
                                draggable={false}
                                style={{
                                    cursor: "pointer",
                                    imageRendering: "pixelated",
                                    borderRadius: 4,
                                    boxSizing: "border-box",
                                    width: 108,
                                    height: 108,
                                    outline: c.index === selected ? `3px solid ${COLORS.brand}` : "3px solid transparent",
                                    outlineOffset: 1,
                                    background: "var(--background-mod-subtle)"
                                }}
                            />
                        ))}
                    </div>

                    <div style={{ display: "flex", alignItems: "center", gap: 12, height: 60 }}>
                        <span style={{ ...descriptionText, fontSize: 13 }}>Stored icon</span>
                        {chosen && <img src={`data:image/png;base64,${chosen.strip}`} style={{ height: 44, imageRendering: "pixelated", borderRadius: 4 }} />}
                    </div>
                </div>
            </ModalContent>

            <ModalFooter className="vc-sora-modal-footer">
                <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, width: "100%" }}>
                    <Button size="small" variant="secondary" onClick={modalProps.onClose}>Cancel</Button>
                    <Button
                        size="small"
                        variant="primary"
                        disabled={!chosen}
                        onClick={() => {
                            done(chosen!.strip);
                            modalProps.onClose();
                        }}
                    >
                        Use this icon
                    </Button>
                </div>
            </ModalFooter>
        </ModalRoot>
    );
}

/** Opens a gallery of the buff bar cells from one Roblox snapshot. Resolves with the icon strip as base64 PNG, or null when the user cancels. */
export function openBuffPicker(): Promise<string | null> {
    return new Promise(resolve => {
        let settled = false;
        const finish = (r: string | null) => {
            if (settled) return;
            settled = true;
            resolve(r);
        };
        openModal(p => <BuffPickerModal modalProps={p} done={finish} />, { onCloseCallback: () => finish(null) });
    });
}
