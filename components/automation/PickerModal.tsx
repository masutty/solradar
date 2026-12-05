/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import "../ui/modal.css";
import "./picker.css";

import { Button } from "@components/Button";
import { Heading } from "@components/Heading";
import { React } from "@webpack/common";

import { armDisengage } from "../../services/automation/disengage";
import { Area, call, isStop, Spot } from "../../services/automation/helper";
import { NAME_VARIANTS } from "../../services/automation/match";
import { findRobloxWindow } from "../../services/WindowsAutoPlay";
import { ModalContent, ModalFooter, ModalHeader, ModalProps, ModalRoot, ModalSize, openModal } from "../ui/LegacyModal";
import { descriptionText } from "../ui/styles";

type Mode = "spot" | "area" | "picture" | "color";

export type PickResult =
    | { spot: Spot; }
    | { area: Area; reads?: string[]; }
    | { area: Area; png: string; }
    | { spot: Spot; rgb: string; };

interface Opts { mode: Mode; title: string; initial?: Spot | Area; }

interface Frame { w: number; h: number; png: string; }

const MIN_ZOOM = 1;
const MAX_ZOOM = 12;
const PREVIEW_TEMPLATE = "picker-preview";

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const round2 = (n: number) => Math.round(n * 100) / 100;

const HELP: Record<Mode, string> = {
    spot: "Click the spot.",
    area: "Drag a box around the text to read.",
    picture: "Drag a box around the picture to find later.",
    color: "Click the pixel to read."
};

function cropPng(frame: Frame, area: Area): Promise<string> {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => {
            const sx = Math.round(area.x / 100 * frame.w);
            const sy = Math.round(area.y / 100 * frame.h);
            const sw = Math.max(1, Math.round(area.w / 100 * frame.w));
            const sh = Math.max(1, Math.round(area.h / 100 * frame.h));
            const canvas = document.createElement("canvas");
            canvas.width = sw;
            canvas.height = sh;
            canvas.getContext("2d")!.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
            resolve(canvas.toDataURL("image/png").split(",")[1]);
        };
        img.onerror = () => reject(new Error("Could not read the snapshot"));
        img.src = `data:image/png;base64,${frame.png}`;
    });
}

const grow = (a: Area, by: number): Area => {
    const x = Math.max(0, a.x - by), y = Math.max(0, a.y - by);
    return { x, y, w: Math.min(100, a.x + a.w + by) - x, h: Math.min(100, a.y + a.h + by) - y };
};



function PickerModal({ modalProps, opts, done }: { modalProps: ModalProps; opts: Opts; done: (r: PickResult | null) => void; }) {
    const { mode } = opts;
    const isArea = mode !== "spot" && mode !== "color";
    const initial = opts.initial;

    const [frame, setFrame] = React.useState<Frame | null>(null);
    const [busy, setBusy] = React.useState<string | null>(null);
    const [error, setError] = React.useState<string | null>(null);
    const [area, setArea] = React.useState<Area | null>(isArea && initial && "w" in initial ? initial : null);
    const [spot, setSpot] = React.useState<Spot | null>(!isArea && initial && !("w" in initial) ? initial : null);
    const [view, setView] = React.useState({ zoom: 1, x: 0, y: 0 });
    const [panning, setPanning] = React.useState(false);
    const [live, setLive] = React.useState<{ reads?: string[]; score?: number; rgb?: string; } | null>(null);

    const viewRef = React.useRef<HTMLDivElement>(null);
    const layerRef = React.useRef<HTMLDivElement>(null);
    const drag = React.useRef<{ kind: "pan" | "select"; start: Spot; px: number; py: number; vx: number; vy: number; } | null>(null);
    const space = React.useRef(false);
    const seq = React.useRef(0);

    const fail = (err: unknown) => setError(isStop(err) ? err.stop : String(err));

    const takeSnapshot = async () => {
        setError(null);
        setLive(null);
        try {
            const pid = await findRobloxWindow("", { logInfo() { }, logWarn() { } });
            if (pid === null) throw { stop: "Roblox is not running" };
            await call({ op: "focus", pid });
            for (let n = 3; n > 0; n--) {
                setBusy(`Taking the snapshot in ${n}. Do not touch the mouse.`);
                await new Promise(r => setTimeout(r, 1000));
            }
            // A fresh latch, so an older run that ended on "user is back" does not refuse this snapshot
            await armDisengage();
            const res = await call<Frame & { frameId: number; }>({ op: "snapshot", pid, save: true });
            setFrame({ w: res.w, h: res.h, png: res.png });
            setView({ zoom: 1, x: 0, y: 0 });
        } catch (err) {
            fail(err);
        } finally {
            setBusy(null);
            window.focus();
        }
    };

    React.useEffect(() => {
        const key = (down: boolean) => (e: KeyboardEvent) => {
            if (e.code !== "Space") return;
            const tag = (e.target as HTMLElement | null)?.tagName;
            if (tag === "INPUT" || tag === "TEXTAREA") return;
            space.current = down;
            if (down) e.preventDefault();
        };
        const onDown = key(true), onUp = key(false);
        window.addEventListener("keydown", onDown);
        window.addEventListener("keyup", onUp);
        return () => {
            window.removeEventListener("keydown", onDown);
            window.removeEventListener("keyup", onUp);
        };
    }, []);

    // React's onWheel is passive, so the page would scroll while zooming
    React.useEffect(() => {
        const el = viewRef.current;
        if (!el || !frame) return;
        const onWheel = (e: WheelEvent) => {
            e.preventDefault();
            const rect = el.getBoundingClientRect();
            const cx = e.clientX - rect.left, cy = e.clientY - rect.top;
            setView(v => {
                const zoom = clamp(v.zoom * (e.deltaY < 0 ? 1.2 : 1 / 1.2), MIN_ZOOM, MAX_ZOOM);
                const k = zoom / v.zoom;
                const x = cx - (cx - v.x) * k, y = cy - (cy - v.y) * k;
                // Keep the image covering the view
                return { zoom, x: clamp(x, rect.width * (1 - zoom), 0), y: clamp(y, rect.height * (1 - zoom), 0) };
            });
        };
        el.addEventListener("wheel", onWheel, { passive: false });
        return () => el.removeEventListener("wheel", onWheel);
    }, [frame]);

    const toPercent = (e: React.PointerEvent): Spot => {
        const rect = layerRef.current!.getBoundingClientRect();
        return {
            x: round2(clamp((e.clientX - rect.left) / rect.width * 100, 0, 100)),
            y: round2(clamp((e.clientY - rect.top) / rect.height * 100, 0, 100))
        };
    };

    const onPointerDown = (e: React.PointerEvent) => {
        if (!frame) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        if (e.button === 1 || space.current) {
            e.preventDefault();
            drag.current = { kind: "pan", start: { x: 0, y: 0 }, px: e.clientX, py: e.clientY, vx: view.x, vy: view.y };
            setPanning(true);
            return;
        }
        if (e.button !== 0) return;
        const start = toPercent(e);
        drag.current = { kind: "select", start, px: 0, py: 0, vx: 0, vy: 0 };
        if (isArea) setArea({ ...start, w: 0, h: 0 });
        else setSpot(start);
    };

    const onPointerMove = (e: React.PointerEvent) => {
        const d = drag.current;
        if (!d) return;
        if (d.kind === "pan") {
            const rect = viewRef.current!.getBoundingClientRect();
            setView(v => ({
                ...v,
                x: clamp(d.vx + e.clientX - d.px, rect.width * (1 - v.zoom), 0),
                y: clamp(d.vy + e.clientY - d.py, rect.height * (1 - v.zoom), 0)
            }));
            return;
        }
        const p = toPercent(e);
        if (isArea) {
            const x = Math.min(d.start.x, p.x), y = Math.min(d.start.y, p.y);
            setArea({ x, y, w: round2(Math.abs(p.x - d.start.x)), h: round2(Math.abs(p.y - d.start.y)) });
        } else setSpot(p);
    };

    const onPointerUp = () => {
        drag.current = null;
        setPanning(false);
    };

    const usable = isArea ? !!area && area.w > 0.1 && area.h > 0.1 : !!spot;

    // Live result, a little after the selection stops changing
    React.useEffect(() => {
        if (!frame || !usable || mode === "spot") return;
        const mine = ++seq.current;
        const timer = setTimeout(async () => {
            try {
                if (mode === "area") {
                    const res = await call<{ texts: string[][]; }>({ op: "readText", areas: [area!], variants: NAME_VARIANTS });
                    if (mine === seq.current) setLive({ reads: res.texts[0] });
                } else if (mode === "picture") {
                    await call({ op: "loadTemplate", templateId: PREVIEW_TEMPLATE, png: await cropPng(frame, area!) });
                    const res = await call<{ score: number; }>({ op: "findImage", templateId: PREVIEW_TEMPLATE, area: grow(area!, 2) });
                    if (mine === seq.current) setLive({ score: res.score });
                } else {
                    const res = await call<{ rgb: string; }>({ op: "pixel", at: spot! });
                    if (mine === seq.current) setLive({ rgb: res.rgb });
                }
                if (mine === seq.current) setError(null);
            } catch (err) {
                if (mine === seq.current) fail(err);
            }
        }, 300);
        return () => clearTimeout(timer);
    }, [frame, area, spot, mode]);

    const confirm = async () => {
        if (!usable || !frame) return;
        try {
            if (mode === "spot") done({ spot: spot! });
            else if (mode === "area") done({ area: area!, reads: live?.reads });
            else if (mode === "picture") done({ area: area!, png: await cropPng(frame, area!) });
            else done({ spot: spot!, rgb: live?.rgb ?? (await call<{ rgb: string; }>({ op: "pixel", at: spot! })).rgb });
            modalProps.onClose();
        } catch (err) {
            fail(err);
        }
    };

    const status = () => {
        if (!usable) return null;
        if (mode === "spot") return `Spot ${spot!.x}%, ${spot!.y}%`;
        if (mode === "color") return live?.rgb ? <><i className="vc-sora-pk-swatch" style={{ background: live.rgb }} />{live.rgb}</> : "Reading the color";
        const where = `Area ${area!.x}%, ${area!.y}% size ${area!.w}% by ${area!.h}%`;
        if (mode === "picture") return <>{where}<br />{live?.score !== undefined ? `Match score ${live.score.toFixed(2)} (0.90 or more is a good picture)` : "Checking the match"}</>;
        return <>{where}{live?.reads?.map((t, i) => <div key={i}>{NAME_VARIANTS[i].prep} x{NAME_VARIANTS[i].scale}: "{t}"</div>) ?? <div>Reading the text</div>}</>;
    };

    return (
        <ModalRoot {...modalProps} size={ModalSize.LARGE}>
            <ModalHeader className="vc-sora-modal-header vc-sora-modal-header-tall">
                <Heading tag="h2" className="vc-sora-modal-title" style={{ margin: 0, flex: 1 }}>{opts.title}</Heading>
            </ModalHeader>

            <ModalContent>
                <div className="vc-sora-pk">
                    <div className="vc-sora-pk-bar">
                        <Button size="small" variant="secondary" disabled={!!busy} onClick={takeSnapshot}>
                            {frame ? "Take a new snapshot" : "Take a snapshot"}
                        </Button>
                        <span style={{ ...descriptionText, fontSize: 13 }}>{busy ?? HELP[mode]}</span>
                    </div>

                    {error && <span style={{ color: "var(--status-danger)", fontSize: 13 }}>{error}</span>}

                    {frame ? (
                        <>
                            <div
                                ref={viewRef}
                                className="vc-sora-pk-view"
                                data-pan={panning}
                                style={{ aspectRatio: `${frame.w} / ${frame.h}` }}
                                onPointerDown={onPointerDown}
                                onPointerMove={onPointerMove}
                                onPointerUp={onPointerUp}
                                onPointerCancel={onPointerUp}
                                onAuxClick={e => e.preventDefault()}
                            >
                                <div
                                    ref={layerRef}
                                    className="vc-sora-pk-layer"
                                    style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})` }}
                                >
                                    <img className="vc-sora-pk-img" src={`data:image/png;base64,${frame.png}`} draggable={false} />
                                    {isArea && area && (
                                        <div className="vc-sora-pk-box" style={{ left: `${area.x}%`, top: `${area.y}%`, width: `${area.w}%`, height: `${area.h}%`, borderWidth: 2 / view.zoom }} />
                                    )}
                                    {!isArea && spot && <div className="vc-sora-pk-dot" style={{ left: `${spot.x}%`, top: `${spot.y}%`, transform: `scale(${1 / view.zoom})` }} />}
                                </div>
                            </div>
                            <span className="vc-sora-pk-hint">Scroll to zoom. Hold Space or use the middle button to move the picture. Snapshot is {frame.w} by {frame.h}.</span>
                        </>
                    ) : (
                        <div className="vc-sora-pk-empty">
                            Put Roblox where you want it, then take a snapshot. SolRadar brings Roblox to the front, waits 3 seconds, captures it and comes back here.
                        </div>
                    )}

                    {usable && frame && <div className="vc-sora-pk-result">{status()}</div>}
                </div>
            </ModalContent>

            <ModalFooter className="vc-sora-modal-footer">
                <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, width: "100%" }}>
                    <Button size="small" variant="secondary" onClick={modalProps.onClose}>Cancel</Button>
                    <Button size="small" variant="primary" disabled={!usable || !frame} onClick={confirm}>Use this</Button>
                </div>
            </ModalFooter>
        </ModalRoot>
    );
}

/** Opens the picker on a Roblox snapshot. Resolves with the pick, or null when the user cancels. */
export function openPicker(opts: Opts): Promise<PickResult | null> {
    return new Promise(resolve => {
        let settled = false;
        const finish = (r: PickResult | null) => {
            if (settled) return;
            settled = true;
            resolve(r);
        };
        openModal(p => <PickerModal modalProps={p} opts={opts} done={finish} />, { onCloseCallback: () => finish(null) });
    });
}
