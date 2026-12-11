/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Button } from "@components/Button";
import { Paragraph } from "@components/Paragraph";
import { copyToClipboard } from "@utils/clipboard";
import { chooseFile, saveFile } from "@utils/web";
import { Alerts, React, TextInput } from "@webpack/common";

import { type CustomPreset, fromShareCode, toShareCode } from "../../../services/automation/customPresets";
import { pickedSize } from "../../../services/automation/enterPixels";
import { sizeMismatch } from "../../../services/automation/match";
import { allPresets } from "../../../services/automation/presetRegistry";
import { PRESETS } from "../../../services/automation/presets";
import { AutomationStore, useAutomation } from "../../../stores/AutomationStore";
import { showToast } from "../../../utils";
import { card, chip, COLORS, descriptionText, labelText } from "../../ui/styles";

type Size = { w: number; h: number; };
const sizeText = ({ w, h }: Size) => `${w}x${h}`;
const shippedFor = (size: Size) => PRESETS.find(p => !sizeMismatch(size, p.client))?.name ?? null;

// What a size uses now, before a change: a custom preset in use, else the shipped one
function currentFor(size: Size): string {
    return allPresets().find(p => !sizeMismatch(size, p.client))?.name ?? "no preset";
}

// The sentence about points picked by hand that a preset in use would clear, or an empty string
function handPickedNote(size: Size): string {
    const { layout, enterGame } = AutomationStore.get();
    const points = !!layout && !sizeMismatch(layout.pickedAt, size);
    const pixels = !!enterGame && (enterGame.play.length > 0 || enterGame.inGame.length > 0) && !sizeMismatch(pickedSize(enterGame), size);
    if (!points && !pixels) return "";
    const what = points && pixels ? "Points and Play pixels" : points ? "Points" : "Play pixels";
    return ` ${what} you picked by hand at ${sizeText(size)} are cleared.`;
}

function confirm(title: string, body: string, confirmText: string, onConfirm: () => void): void {
    Alerts.show({ title, body: <Paragraph>{body}</Paragraph>, confirmText, cancelText: "Cancel", onConfirm });
}

/** Asks, then uses a preset for its size. Shared by Use, Import and the guided setup. */
export function confirmUsePreset(p: CustomPreset, isNew: boolean, onDone?: () => void): void {
    const size = sizeText(p.client);
    const current = currentFor(p.client);
    const keeps = AutomationStore.customPresetFor(p.client) ? ` ${current} stays in the list.` : "";
    const body = isNew
        ? `${p.name} is used for ${size} instead of ${current}.${keeps}${handPickedNote(p.client)}`
        : `Routines at ${size} use ${p.name} instead of ${current}.${handPickedNote(p.client)}`;
    confirm(isNew ? "Import preset" : "Use preset", body, isNew ? "Import and use" : "Use", () => {
        AutomationStore.saveCustomPreset(p, { use: true });
        onDone?.();
    });
}

function confirmDelete(p: CustomPreset): void {
    const fallback = shippedFor(p.client) ?? "No preset";
    const body = p.inUse
        ? `Delete ${p.name}? ${fallback} is used for ${sizeText(p.client)} instead.`
        : `Delete ${p.name}? It is not in use, so nothing else changes.`;
    confirm("Delete preset", body, "Delete", () => AutomationStore.deleteCustomPreset(p.id));
}

function copyCode(p: CustomPreset): void {
    copyToClipboard(toShareCode(p));
    showToast({ text: "Share code copied", variant: "success" });
}

function saveCode(p: CustomPreset): void {
    const safe = p.name.replace(/[^\w.-]+/g, "-").slice(0, 40) || "preset";
    saveFile(new File([toShareCode(p)], `${safe}-${sizeText(p.client)}.txt`, { type: "text/plain" }));
}

function PresetRow({ p }: { p: CustomPreset; }) {
    return (
        <div style={{ display: "flex", alignItems: "center", gap: 8, minHeight: 34, flexWrap: "wrap" }}>
            <span style={{ ...labelText, fontSize: 13, flex: 1, minWidth: 120, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{p.name}</span>
            <span style={{ ...descriptionText, fontFamily: "var(--font-code)" }}>{sizeText(p.client)}</span>
            {p.inUse
                ? <span style={chip(COLORS.positive)}>In use</span>
                : <Button size="small" variant="secondary" onClick={() => confirmUsePreset(p, false)}>Use</Button>}
            <Button size="small" variant="secondary" onClick={() => copyCode(p)}>Copy code</Button>
            <Button size="small" variant="secondary" onClick={() => saveCode(p)}>Save file</Button>
            <Button size="small" variant="dangerSecondary" onClick={() => confirmDelete(p)}>Delete</Button>
        </div>
    );
}

export function CustomPresetList() {
    const { customPresets } = useAutomation();
    const [code, setCode] = React.useState("");
    const [error, setError] = React.useState<string | null>(null);

    const importCode = (text: string) => {
        const p = fromShareCode(text);
        if (typeof p === "string") {
            setError(p);
            return;
        }
        setError(null);
        confirmUsePreset(p, true, () => setCode(""));
    };

    const importFile = async () => {
        const file = await chooseFile("text/plain,.txt");
        if (!file) return;
        if (file.size > 40000) {
            setError("The file is too big to be a preset.");
            return;
        }
        importCode(await file.text());
    };

    return (
        <div style={{ ...card, display: "flex", flexDirection: "column", gap: 8 }}>
            <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                <span style={labelText}>Your presets</span>
                <span style={descriptionText}>Presets you made or imported. The one in use for a window size wins over the built-in preset. Share one with Copy code, and paste a code below to import it.</span>
            </div>
            {customPresets.length === 0
                ? <span style={descriptionText}>No presets yet.</span>
                : customPresets.map(p => <PresetRow key={p.id} p={p} />)}
            <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <div style={{ flex: 1 }}>
                    <TextInput value={code} onChange={(v: string) => { setCode(v); setError(null); }} placeholder="Paste a share code (layout-preset-1:...)" />
                </div>
                <Button size="small" variant="secondary" disabled={!code.trim()} onClick={() => importCode(code)}>Import</Button>
                <Button size="small" variant="secondary" onClick={importFile}>Import file</Button>
            </div>
            {error && <span style={{ ...descriptionText, color: COLORS.danger }}>{error}</span>}
        </div>
    );
}
