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
import { routineRun } from "../../services/automation/RoutineRunState";
import { buffTilePx, layoutProblem } from "../../services/automation/layout";
import { buffGrid, COVERED, effectiveLayout } from "../../services/automation/teach";
import { findRobloxWindow } from "../../services/WindowsAutoPlay";
import { AutomationStore } from "../../stores/AutomationStore";
import { ModalContent, ModalFooter, ModalHeader, ModalProps, ModalRoot, ModalSize, openModal } from "../ui/LegacyModal";
import { COLORS, descriptionText } from "../ui/styles";

const RETAKE = () => <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 12a8 8 0 1 1-2.34-5.66M20 4v5h-5" stroke="currentColor" strokeWidth="2.2" fill="none" strokeLinecap="round" strokeLinejoin="round" /></svg>;

interface Cell { index: number; view: string; strip: string; }
type Picked = { png: string; tilePx: number; };

const HINT = "Use one of the item yourself first, so its buff shows in the bar. If the bar shows a + with more buffs hidden, open it first.";

async function cutCells(frame: Frame): Promise<Cell[]> {
    const { first, pitchX, cells } = buffGrid();
    const width = Math.abs(pitchX);
    const { buffCellView, buffStrip } = effectiveLayout();
    const out: Cell[] = [];
    for (let i = 0; i < cells; i++) {
        const start = first.x + i * pitchX;
        const view = { x: start + buffCellView.dx, y: buffCellView.y, w: width, h: buffCellView.h };
        if (view.x < 0 || view.x + view.w > 100 || view.y + view.h > 100) continue;
        const strip = { x: start + buffStrip.dx, y: buffStrip.y, w: buffStrip.w, h: buffStrip.h };
        out.push({ index: i, view: await cropPng(frame, view), strip: await cropPng(frame, strip) });
    }
    // Cell 0 is the rightmost, the gallery reads left to right as on screen
    return out.reverse();
}

function BuffPickerModal({ modalProps, done }: { modalProps: ModalProps; done: (picked: Picked | null) => void; }) {
    const [cells, setCells] = React.useState<Cell[]>([]);
    const [tilePx, setTilePx] = React.useState(0);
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
            AutomationStore.noteSize(size);
            const blocked = layoutProblem(AutomationStore.layout(), size);
            if (blocked) return setError(blocked);
            const res = await call<Frame & { visible?: boolean; }>({ op: "snapshot", pid, look: true, save: true });
            if (!res.visible) return setError(COVERED);
            setCells(await cutCells(res));
            setTilePx(buffTilePx(AutomationStore.layout(), size));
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
                    <span style={{ ...descriptionText, fontSize: 13, color: COLORS.label, fontWeight: 600 }}>{busy ?? "Click the buff you want."}</span>
                    <div style={{ height: 36, overflowY: "auto", color: COLORS.danger, fontSize: 13 }}>{error}</div>

                    <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignContent: "flex-start", height: 350, overflowY: "auto", padding: 5, margin: -5 }}>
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
                <div style={{ display: "flex", alignItems: "center", gap: 8, width: "100%" }}>
                    <Button size="small" variant="secondary" disabled={!!busy} onClick={take}>
                        <span style={{ display: "flex", alignItems: "center", gap: 6 }}><RETAKE />Take again</span>
                    </Button>
                    <span style={{ flex: 1 }} />
                    <Button size="small" variant="secondary" onClick={modalProps.onClose}>Cancel</Button>
                    <Button
                        size="small"
                        variant="primary"
                        disabled={!chosen}
                        onClick={() => {
                            done({ png: chosen!.strip, tilePx });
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

/** Opens a gallery of the buff bar cells from one Roblox snapshot. Resolves with the icon strip as base64 PNG and the buff tile height in pixels at that size, or null when the user cancels. */
export function openBuffPicker(): Promise<Picked | null> {
    return new Promise(resolve => {
        let settled = false;
        const finish = (r: Picked | null) => {
            if (settled) return;
            settled = true;
            resolve(r);
        };
        openModal(p => <BuffPickerModal modalProps={p} done={finish} />, { onCloseCallback: () => finish(null) });
    });
}
