/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Button } from "@components/Button";
import { React } from "@webpack/common";

import { readEnterGame, saveEnterGame, seesPixels } from "../../../services/automation/enterGame";
import { pickedSize, resolveEnterGame } from "../../../services/automation/enterPixels";
import { call, isStop } from "../../../services/automation/helper";
import { presetFor } from "../../../services/automation/layout";
import { colorNear, PIXEL_TOLERANCE, sizeMismatch } from "../../../services/automation/match";
import { COVERED } from "../../../services/automation/teach";
import { findRobloxWindow } from "../../../services/WindowsAutoPlay";
import { AutomationStore, EnterGame, PixelCheck, Spot, useAutomation } from "../../../stores/AutomationStore";
import { openPicker } from "../../automation/PickerModal";
import { CloseGlyph, SmallIconButton } from "../../ui/IconButton";
import { card, COLORS, descriptionText, labelText } from "../../ui/styles";

const MAX_POINTS = 3;
const NONE: EnterGame = { play: [], inGame: [], pickedAt: { w: 0, h: 0 } };

type Which = "play" | "inGame";

function PointSet({ title, help, points, onAdd, onRemove }: {
    title: string; help: string; points: PixelCheck[]; onAdd: () => void; onRemove: (i: number) => void;
}) {
    return (
        <div style={{ ...card, display: "flex", flexDirection: "column", gap: 10 }}>
            <div style={{ display: "flex", alignItems: "flex-start", gap: 12 }}>
                <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 2 }}>
                    <span style={labelText}>{title}</span>
                    <span style={descriptionText}>{help}</span>
                </div>
                <Button size="small" variant="secondary" disabled={points.length >= MAX_POINTS} onClick={onAdd}>
                    {points.length ? "Add a point" : "Pick it"}
                </Button>
            </div>
            {points.length > 0 && <div role="separator" style={divider} />}
            {points.map((p, i) => (
                <div key={i} style={{ display: "flex", alignItems: "center", gap: 10, minHeight: 30 }}>
                    <span style={{ width: 16, height: 16, borderRadius: 4, background: p.rgb, boxShadow: "inset 0 0 0 1px rgba(255, 255, 255, 0.15)", flexShrink: 0 }} />
                    <span style={{ ...labelText, fontSize: 13, width: 56, flexShrink: 0 }}>{`Point ${i + 1}`}</span>
                    <span style={{ ...descriptionText, flex: 1, minWidth: 0, fontFamily: "var(--font-code)" }}>{`${p.rgb} · ${p.at.x}%, ${p.at.y}%`}</span>
                    <SmallIconButton danger tooltip={`Remove point ${i + 1}`} onClick={() => onRemove(i)}><CloseGlyph /></SmallIconButton>
                </div>
            ))}
        </div>
    );
}

// Inside the card padding, so it never reaches the card edges
const divider: React.CSSProperties = { height: 1, background: "var(--background-mod-normal)", margin: "0 4px" };

function verdict(inGame: boolean, play: boolean): string {
    return inGame ? "In the game" : play ? "Play button visible" : "Neither";
}

export function EnterGameSetup() {
    const { enterGame } = useAutomation();
    const enter = enterGame ?? NONE;
    const size = AutomationStore.currentSize();
    const preset = resolveEnterGame(enterGame, size)?.source === "preset" ? presetFor(size) : null;
    const [checking, setChecking] = React.useState(false);
    const [result, setResult] = React.useState<{ title: string; detail: string; } | null>(null);
    const [notice, setNotice] = React.useState<string | null>(null);

    const add = async (set: Which) => {
        const res = await openPicker({
            mode: "color",
            title: set === "play" ? "Pick the Play button" : "Pick something that shows only in the game"
        });
        if (!res || !("rgb" in res)) return;
        // Points from another size would be taken as points for this size, so they start again
        const stale = !!enterGame && sizeMismatch(pickedSize(enterGame), res.size);
        const current = enterGame && !stale ? enterGame : NONE;
        if (current[set].length >= MAX_POINTS) return;
        saveEnterGame({ ...current, [set]: [...current[set], { at: res.spot as Spot, rgb: res.rgb }], pickedAt: res.size });
        setNotice(stale && (enterGame.play.length || enterGame.inGame.length) ? `Your window is now ${res.size.w}x${res.size.h}. Points from another size were cleared; pick all of them again.` : null);
        setResult(null);
    };

    const remove = (set: Which, i: number) => {
        saveEnterGame({ ...enter, [set]: enter[set].filter((_, j) => j !== i) });
        setResult(null);
    };

    // A look only copies the screen, so it is safe while you use the PC
    const checkNow = async () => {
        setChecking(true);
        setResult(null);
        try {
            const pid = await findRobloxWindow("", { logInfo() { }, logWarn() { } });
            if (pid === null) throw { stop: "Roblox is not running" };
            const info = await call<{ minimized?: boolean; w: number; h: number; }>({ op: "info", pid });
            if (info.minimized) throw { stop: "Roblox is minimized. Restore it first." };
            AutomationStore.noteSize(info);
            const look = await call<{ visible?: boolean; }>({ op: "snapshot", pid, look: true });
            if (!look.visible) throw { stop: COVERED };

            // The set a run would use at this size, else the picked points as they are
            const used = resolveEnterGame(enterGame, info) ?? enter;
            const reads = await readEnterGame(call, used);
            const list = (set: Which) => used[set].length
                ? used[set].map((p, i) => `${i + 1} ${colorNear(reads[set][i], p.rgb, PIXEL_TOLERANCE) ? "yes" : "no"}`).join(", ")
                : "none picked";
            setResult({
                title: verdict(seesPixels(reads.inGame, used.inGame), seesPixels(reads.play, used.play)),
                detail: `Play button points: ${list("play")}. Game points: ${list("inGame")}.`
            });
        } catch (err) {
            setResult({ title: "Could not check", detail: isStop(err) ? err.stop : String(err) });
        } finally {
            setChecking(false);
        }
    };

    return (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {preset && <div style={{ ...card, display: "flex", flexDirection: "column", gap: 2 }}>
                <span style={labelText}>{`Preset ${preset.name}`}</span>
                <span style={descriptionText}>{`Used at ${size.w}x${size.h}. Points you pick at this size take its place.`}</span>
            </div>}
            {notice && <div style={{ ...card, color: COLORS.warning, fontSize: 13 }}>{notice}</div>}
            <PointSet
                title="Pick the Play button"
                help="Open Roblox on its title screen and maximize it. Pick a point on the Play button, which is also where it clicks."
                points={enter.play}
                onAdd={() => add("play")}
                onRemove={i => remove("play", i)}
            />
            <PointSet
                title="Pick something that shows only in the game"
                help="Be in the game, then pick a point on something that never shows on the title screen. The Roll button is a good choice."
                points={enter.inGame}
                onAdd={() => add("inGame")}
                onRemove={i => remove("inGame", i)}
            />
            <div style={{ ...card, display: "flex", alignItems: "center", gap: 12 }}>
                <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 2, minHeight: 34 }}>
                    <span style={{ ...labelText, color: result?.title === "Could not check" ? COLORS.warning : COLORS.label }}>{result?.title ?? "Check what Roblox shows now"}</span>
                    <span style={descriptionText}>{result?.detail ?? "Only looks at the window. It does not click or move the mouse."}</span>
                </div>
                <Button size="small" variant="secondary" disabled={checking || !(preset || enter.play.length || enter.inGame.length)} onClick={checkNow}>Check now</Button>
            </div>
        </div>
    );
}
