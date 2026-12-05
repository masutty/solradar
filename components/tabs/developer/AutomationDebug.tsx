/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Button } from "@components/Button";
import { React, TextInput } from "@webpack/common";

import { stopRoutineRun, testRoutineOnce, useRoutineRun } from "../../../services/automation/AutomationRunner";
import { armDisengage } from "../../../services/automation/disengage";
import { call, isStop } from "../../../services/automation/helper";
import { TEMPLATE_ROUTINE_ID } from "../../../services/automation/template";
import { AutomationStore, Item } from "../../../stores/AutomationStore";
import { Native } from "../../../utils";
import { openPicker } from "../../automation/PickerModal";
import { DropSelect } from "../../ui/DropSelect";
import { descriptionText, labelText, rowCard } from "../../ui/styles";

interface IdleInfo { lastRealInputAt: number; userBack: boolean; hookAlive: boolean; }

async function newestRobloxPid(): Promise<number> {
    const found = await Native.findRobloxProcesses();
    if (!found.ok) throw { stop: found.error };
    const pid = [...found.processes].sort((a, b) => b.startedAt - a.startedAt)[0]?.pid;
    if (pid === undefined) throw { stop: "Roblox is not running" };
    return pid;
}

function pngFromClipboard(e: React.ClipboardEvent): Promise<string | null> {
    const file = [...e.clipboardData.items].find(i => i.type === "image/png")?.getAsFile();
    if (!file) return Promise.resolve(null);
    return new Promise(resolve => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(",")[1]);
        reader.readAsDataURL(file);
    });
}

const fieldStyle = { width: 64 };

/** Tries snapshot, pixel, image search and typing against the real Roblox window. */
function CaptureDebug() {
    const [frame, setFrame] = React.useState<string | null>(null);
    const [result, setResult] = React.useState("No command run yet");
    const [area, setArea] = React.useState({ x: "0", y: "0", w: "100", h: "100" });
    const [grid, setGrid] = React.useState({ x: "0", pitch: "5", cells: "0" });
    const [spot, setSpot] = React.useState({ x: "50", y: "50" });
    const [text, setText] = React.useState("");
    const [hasTemplate, setHasTemplate] = React.useState(false);

    const run = async (fn: () => Promise<string>) => {
        try {
            setResult(await fn());
        } catch (err) {
            setResult(isStop(err) ? `Stopped: ${err.stop}` : String(err));
        }
    };

    const snapshot = () => run(async () => {
        const res = await call<{ frameId: number; w: number; h: number; png: string; }>({ op: "snapshot", pid: await newestRobloxPid(), save: true, look: true });
        setFrame(`data:image/png;base64,${res.png}`);
        return `Frame ${res.frameId}, ${res.w}x${res.h}`;
    });

    const find = () => run(async () => {
        const rect = { x: +area.x, y: +area.y, w: +area.w, h: +area.h };
        const cells = +grid.cells;
        const res = await call<{ score: number; at: { x: number; y: number; }; }>({
            op: "findImage",
            templateId: "debug",
            area: rect,
            grid: cells > 0 ? { first: { x: +grid.x, y: rect.y }, pitchX: +grid.pitch, cells } : undefined,
        });
        return `Score ${res.score} at ${res.at.x}%, ${res.at.y}%`;
    });

    const pixel = () => run(async () => {
        const res = await call<{ rgb: string; }>({ op: "pixel", at: { x: +spot.x, y: +spot.y } });
        return `Pixel ${res.rgb}`;
    });

    const type = () => run(async () => {
        stopRoutineRun("stopped by a debug action");
        await call({ op: "type", pid: await newestRobloxPid(), text, clear: true, enter: false });
        return "Typed";
    });

    const ocrStatus = () => run(async () => {
        const res = await call<{ ready: boolean; language: string | null; error: string | null; }>({ op: "ocrStatus" });
        return res.ready ? `OCR ready (${res.language})` : `OCR not ready: ${res.error}`;
    });

    const purchaseCheck = () => run(async () => {
        const res = await call<{ shown: boolean; text: string; detail: string; ms: number; }>({ op: "purchaseCheck", pid: await newestRobloxPid() });
        return `${res.shown ? "A purchase window shows" : "No purchase window"} (${res.ms} ms): ${res.detail}. Read: "${res.text}"`;
    });

    const readArea = () => run(async () => {
        const variants = [
            { prep: "none", scale: 2 },
            { prep: "invert", scale: 4 },
            { prep: "stretch", scale: 4 },
        ] as const;
        const start = performance.now();
        const res = await call<{ texts: string[][]; }>({
            op: "readText",
            areas: [{ x: +area.x, y: +area.y, w: +area.w, h: +area.h }],
            variants: [...variants],
        });
        const ms = Math.round(performance.now() - start);
        return `${variants.map((v, i) => `${v.prep} x${v.scale}: "${res.texts[0][i]}"`).join(" | ")} (${ms} ms)`;
    });

    const paste = async (e: React.ClipboardEvent) => {
        const png = await pngFromClipboard(e);
        if (!png) return setResult("The clipboard has no PNG image");
        run(async () => {
            await call({ op: "loadTemplate", templateId: "debug", png });
            setHasTemplate(true);
            return "Template loaded";
        });
    };

    const numberField = (value: string, onChange: (v: string) => void, label: string) => (
        <TextInput style={fieldStyle} value={value} onChange={onChange} placeholder={label} title={label} />
    );

    return (
        <div style={{ ...rowCard, flexDirection: "column", alignItems: "stretch", gap: 8 }}>
            <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                <span style={labelText}>Capture, find, read and type</span>
                <span style={descriptionText}>{result}</span>
            </div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                <Button size="small" variant="secondary" onClick={snapshot}>Snapshot</Button>
                <div tabIndex={0} onPaste={paste} style={{ ...descriptionText, border: "1px dashed currentColor", borderRadius: 4, padding: "4px 8px" }}>
                    {hasTemplate ? "Template loaded, paste to replace" : "Click here and paste a template"}
                </div>
            </div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                {numberField(area.x, x => setArea({ ...area, x }), "Area x %")}
                {numberField(area.y, y => setArea({ ...area, y }), "Area y %")}
                {numberField(area.w, w => setArea({ ...area, w }), "Area w %")}
                {numberField(area.h, h => setArea({ ...area, h }), "Area h %")}
                {numberField(grid.x, x => setGrid({ ...grid, x }), "Grid first x %")}
                {numberField(grid.pitch, pitch => setGrid({ ...grid, pitch }), "Grid pitch x %")}
                {numberField(grid.cells, cells => setGrid({ ...grid, cells }), "Grid cells (0 = no grid)")}
                <Button size="small" variant="secondary" disabled={!hasTemplate} onClick={find}>Find</Button>
                <Button size="small" variant="secondary" onClick={readArea}>Read area</Button>
                <Button size="small" variant="secondary" onClick={ocrStatus}>OCR status</Button>
                <Button size="small" variant="secondary" onClick={purchaseCheck}>Check for a purchase window</Button>
            </div>
            <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                {numberField(spot.x, x => setSpot({ ...spot, x }), "Pixel x %")}
                {numberField(spot.y, y => setSpot({ ...spot, y }), "Pixel y %")}
                <Button size="small" variant="secondary" onClick={pixel}>Pixel</Button>
            </div>
            <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <TextInput style={{ flex: 1 }} value={text} onChange={setText} placeholder="Text to type into Roblox (clears the box first)" />
                <Button size="small" variant="secondary" onClick={type}>Type</Button>
            </div>
            {frame && <img src={frame} style={{ maxWidth: "100%", borderRadius: 4 }} />}
        </div>
    );
}

const TEST_ITEM_ID = "debug-lucky-potion";

const TEST_ITEM: Item = {
    id: TEST_ITEM_ID,
    name: "Lucky Potion",
    search: "lucky potion",
    readName: "Lucky Potion",
    lasts: "timer",
    durationSec: 60,
    testItem: true,
};

/** Runs one round of the template routine with Lucky Potion, the approved test item. */
function RoutineDebug() {
    const run = useRoutineRun();
    const [busy, setBusy] = React.useState(false);

    const test = async () => {
        AutomationStore.saveItem(TEST_ITEM);
        setBusy(true);
        try {
            await testRoutineOnce(TEMPLATE_ROUTINE_ID, TEST_ITEM_ID);
        } finally {
            setBusy(false);
        }
    };

    const line = run.status === "running"
        ? `Running ${run.routineName}: ${run.step}`
        : run.endedBecause ? `Idle, last run ended: ${run.endedBecause}` : "Idle";

    return (
        <div style={rowCard}>
            <div style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
                <span style={labelText}>Routine</span>
                <span style={descriptionText}>{line}</span>
            </div>
            <div style={{ display: "flex", gap: 8 }}>
                <Button size="small" variant="secondary" onClick={() => AutomationStore.saveItem(TEST_ITEM)}>Set test item</Button>
                <Button size="small" variant="secondary" disabled={busy} onClick={test}>Test once</Button>
                <Button size="small" variant="dangerPrimary" onClick={() => stopRoutineRun("stopped by you")}>Stop</Button>
            </div>
        </div>
    );
}

/** Opens the picker in each mode and shows what it returns. */
function PickerDebug() {
    const [mode, setMode] = React.useState<"spot" | "area" | "picture" | "color">("area");
    const [result, setResult] = React.useState("Nothing picked yet");

    const open = async () => {
        const res = await openPicker({ mode, title: `Pick: ${mode}` });
        // The picture PNG is long, so only its size is shown
        setResult(res ? JSON.stringify(res, (k, v) => k === "png" ? `${String(v).length} base64 chars` : v) : "Cancelled");
    };

    return (
        <div style={rowCard}>
            <div style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
                <span style={labelText}>Picker</span>
                <span style={{ ...descriptionText, wordBreak: "break-all" }}>{result}</span>
            </div>
            <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <div style={{ width: 170 }}>
                    <DropSelect
                        value={mode}
                        options={[{ value: "spot", label: "Spot" }, { value: "area", label: "Area to read" }, { value: "picture", label: "Picture" }, { value: "color", label: "Color" }]}
                        onChange={setMode}
                    />
                </div>
                <Button size="small" variant="secondary" onClick={open}>Open</Button>
            </div>
        </div>
    );
}

/** Shows what the input hook sees, to check that real input is detected and injected input is not. */
export function AutomationDebug() {
    const [watching, setWatching] = React.useState(false);
    const [info, setInfo] = React.useState<IdleInfo | null>(null);
    const [error, setError] = React.useState<string | null>(null);
    const [, tick] = React.useState(0);

    React.useEffect(() => {
        if (!watching) return;
        let stopped = false;
        const poll = async () => {
            const res = await Native.winInput({ op: "idleInfo" });
            if (stopped) return;
            if (res.ok) { setInfo(res); setError(null); } else setError(res.error);
            tick(n => n + 1);
        };
        poll();
        const id = setInterval(poll, 1000);
        return () => { stopped = true; clearInterval(id); };
    }, [watching]);

    const age = info?.lastRealInputAt ? `${Math.round((Date.now() - info.lastRealInputAt) / 1000)} s ago` : "none yet";
    const detail = error ?? (info ? `last real input: ${age} · userBack: ${info.userBack} · hookAlive: ${info.hookAlive}` : "Not watching");

    return (
        <>
            <div style={rowCard}>
                <div style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
                    <span style={labelText}>Watch input</span>
                    <span style={descriptionText}>{detail}</span>
                </div>
                <div style={{ display: "flex", gap: 8 }}>
                    <Button size="small" variant="secondary" onClick={() => { stopRoutineRun("stopped by a debug action"); void armDisengage(); }}>Arm</Button>
                    <Button size="small" variant={watching ? "dangerPrimary" : "secondary"} onClick={() => setWatching(w => !w)}>
                        {watching ? "Stop" : "Watch"}
                    </Button>
                </div>
            </div>
            <PickerDebug />
            <RoutineDebug />
            <CaptureDebug />
        </>
    );
}
