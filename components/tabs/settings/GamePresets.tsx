/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import "../../ui/modal.css";

import { Button } from "@components/Button";
import { Heading } from "@components/Heading";
import { Paragraph } from "@components/Paragraph";
import { copyToClipboard } from "@utils/clipboard";
import { chooseFile, saveFile } from "@utils/web";
import { Alerts, ContextMenuApi, Menu, React, TextInput, Tooltip } from "@webpack/common";

import { type CustomPreset, fromShareCode, type Monitor, onMonitor, toShareCode } from "../../../services/automation/customPresets";
import { readEnterGame, seesGame, seesPixels } from "../../../services/automation/enterGame";
import { runGuidedSetup, setupServer } from "../../../services/automation/guide/tour";
import { MIN_BUFFS } from "../../../services/automation/guide/tourSteps";
import { call, isStop } from "../../../services/automation/helper";
import { LAYOUT_KEYS, LAYOUT_POINTS, POINT_INFO } from "../../../services/automation/layout";
import { colorNear, PIXEL_TOLERANCE } from "../../../services/automation/match";
import { editPointsOnScreen } from "../../../services/automation/overlay";
import { driftNote, fitsWindow, isRobloxApp, presetForWindow, windowDrift } from "../../../services/automation/presetRegistry";
import { type Preset, PRESETS } from "../../../services/automation/presets";
import { COVERED } from "../../../services/automation/teach";
import { findRobloxWindow } from "../../../services/WindowsAutoPlay";
import { AutomationStore, type LayoutKey, useAutomation } from "../../../stores/AutomationStore";
import { UIState } from "../../../stores/UIStateStore";
import { Native, showToast } from "../../../utils";
import { ModalContent, ModalFooter, ModalHeader, type ModalProps, ModalRoot, ModalSize, openModal } from "../../ui/LegacyModal";
import { COLORS, descriptionText } from "../../ui/styles";

type Size = { w: number; h: number; };
const sizeText = ({ w, h }: Size) => `${w}x${h}`;

const tagText = (monitor: Size, scale?: number) => `${sizeText(monitor)}${scale ? ` ${scale}%` : ""}`;
/** The monitor and the Windows scale a preset was made on, like "2560x1440 100%". Both decide where things are on the screen. */
export const madeOn = (p: Preset) => tagText(p.monitor ?? p.client, p.scale);

function MonitorTag({ monitor, scale, warn, title }: { monitor: Size; scale?: number; warn?: boolean; title: string; }) {
    return <span title={title} style={{ flexShrink: 0, fontSize: 12, fontWeight: 600, padding: "1px 6px", borderRadius: 4, whiteSpace: "nowrap", background: "var(--background-mod-strong)", color: warn ? COLORS.warning : "var(--text-default)", fontVariantNumeric: "tabular-nums" }}>{tagText(monitor, scale)}</span>;
}

const reason = (err: unknown) => isStop(err) ? err.stop : String(err);
const builtinFor = (size: Size) => presetForWindow(PRESETS, size);

/** The small line under the page title. */
export function GameIntro() {
    return <span style={{ ...descriptionText, fontSize: 13, display: "block" }}>Where things are on the Roblox screen: buttons routines click, and text and buffs they read.</span>;
}

function confirm(title: string, body: string, confirmText: string, onConfirm: () => void): void {
    Alerts.show({ title, body: <Paragraph>{body}</Paragraph>, confirmText, cancelText: "Cancel", onConfirm });
}

// What a size uses now: an own preset in use, else the built-in one
function usedName(size: Size): string {
    return AutomationStore.customPresetFor(size)?.name ?? builtinFor(size)?.name ?? "no preset";
}

function confirmUse(p: CustomPreset | null, size: Size): void {
    const current = usedName(size);
    const name = p?.name ?? builtinFor(size)?.name ?? "the built-in preset";
    confirm("Use preset", `Routines on this monitor use ${name} instead of ${current}. ${current} stays in the list.`, "Use", () => {
        if (p) AutomationStore.useCustomPreset(p.id);
        else AutomationStore.useBuiltin(size);
    });
}

function confirmDelete(p: CustomPreset): void {
    const fallback = builtinFor(p.client)?.name ?? "No preset";
    const body = p.inUse
        ? `Delete ${p.name}? ${fallback} is used instead. Its share code stops working only if nobody saved it.`
        : `Delete ${p.name}? It is not in use, so nothing else changes.`;
    confirm("Delete preset", body, "Delete", () => AutomationStore.deleteCustomPreset(p.id));
}

function copyCode(p: Preset): void {
    copyToClipboard(toShareCode(p));
    showToast({ text: "Share code copied", variant: "success" });
}

function saveCode(p: Preset): void {
    const safe = p.name.replace(/[^\w.-]+/g, "-").slice(0, 40) || "preset";
    saveFile(new File([toShareCode(p)], `${safe}-${sizeText(p.monitor ?? p.client)}.txt`, { type: "text/plain" }));
}

function addImported(text: string): string | null {
    const p = fromShareCode(text);
    if (typeof p === "string") return p;
    AutomationStore.saveCustomPreset(p, { use: false });
    showToast({ text: `Imported ${p.name}. Pick it to use it.`, variant: "success" });
    return null;
}

function ImportCodeBody({ value }: { value: { current: string; }; }) {
    const [code, setCode] = React.useState("");
    return <TextInput autoFocus value={code} onChange={(v: string) => { setCode(v); value.current = v; }} placeholder="layout-preset-1:..." />;
}

function importCode(): void {
    const value = { current: "" };
    Alerts.show({
        title: "Import a preset",
        body: <div style={{ display: "flex", flexDirection: "column", gap: 8 }}><Paragraph>Paste the code someone shared. It is added to your presets, nothing else changes.</Paragraph><ImportCodeBody value={value} /></div>,
        confirmText: "Import",
        cancelText: "Cancel",
        onConfirm: () => {
            const error = addImported(value.current);
            if (error) showToast({ text: error, variant: "critical" });
        },
    });
}

async function importFile(): Promise<void> {
    const file = await chooseFile("text/plain,.txt");
    if (!file) return;
    const error = file.size > 40000 ? "The file is too big to be a preset." : addImported(await file.text());
    if (error) showToast({ text: error, variant: "critical" });
}

// A look only copies the screen, so it is safe while you use the PC
async function checkRoblox(p: CustomPreset): Promise<string> {
    const pid = await findRobloxWindow("", { logInfo() { }, logWarn() { } });
    if (pid === null) return "Roblox is not running.";
    const info = await call<{ minimized?: boolean; maximized?: boolean; w: number; h: number; }>({ op: "info", pid });
    if (info.minimized) return "Roblox is minimized. Restore it first.";
    if (!info.maximized) return "Maximize Roblox first. Routines run on the maximized window.";
    AutomationStore.noteSize(info);
    const note = driftNote(p, info);
    const result = await checkPixels(p, pid);
    return note ? `${note} ${result}` : result;
}

async function checkPixels(p: CustomPreset, pid: number): Promise<string> {
    if (!p.enterGame) return `Roblox matches ${p.name}. It has no Play pixels to check.`;
    const look = await call<{ visible?: boolean; }>({ op: "snapshot", pid, look: true });
    if (!look.visible) return COVERED;
    const set = { ...p.enterGame, pickedAt: p.client };
    const reads = await readEnterGame(call, set);
    const seen = await seesGame(call, reads, set) ? "the game" : seesPixels(reads.play, set.play) ? "the Play menu" : "neither the game nor the Play menu";
    const hits = (k: "play" | "inGame") => set[k].filter((q, i) => colorNear(reads[k][i], q.rgb, PIXEL_TOLERANCE)).length;
    return `Roblox matches ${p.name} and shows ${seen}. Play pixels ${hits("play")} of ${set.play.length}, game pixels ${hits("inGame")} of ${set.inGame.length}.`;
}

function GuidedStart({ modalProps, p, onStart }: { modalProps: ModalProps; p: CustomPreset; onStart: () => void; }) {
    const start = () => { modalProps.onClose(); onStart(); };
    const [open, setOpen] = React.useState<boolean | null>(null);
    React.useEffect(() => {
        void Native.findRobloxProcesses().then(r => setOpen(r.ok && r.processes.length > 0), () => setOpen(false));
    }, []);
    return (
        <ModalRoot {...modalProps} size={ModalSize.SMALL}>
            <ModalHeader className="vc-sora-modal-header vc-sora-modal-header-tall">
                <Heading tag="h2" className="vc-sora-modal-title" style={{ margin: 0, flex: 1 }}>Guided setup for {p.name}</Heading>
            </ModalHeader>
            <ModalContent>
                <div style={{ display: "flex", flexDirection: "column", gap: 8, padding: "12px 0 16px" }}>
                    <Paragraph>{open
                        ? "Your game is open, so it relaunches to start on the start screen."
                        : `Roblox opens in ${setupServer()}.`} The window maximizes itself.</Paragraph>
                    <Paragraph>Have at least {MIN_BUFFS} buffs on, for the button that expands and collapses them.{p.setUp && ` Saving at the end replaces every point in ${p.name}.`}</Paragraph>
                </div>
            </ModalContent>
            <ModalFooter className="vc-sora-modal-footer">
                <div style={{ display: "flex", justifyContent: "flex-end", flexWrap: "wrap", gap: 8, width: "100%" }}>
                    <Button size="small" variant="secondary" onClick={modalProps.onClose}>Cancel</Button>
                    <Button size="small" variant="primary" disabled={open === null} onClick={start}>{open ? "Reopen and start" : "Start"}</Button>
                </div>
            </ModalFooter>
        </ModalRoot>
    );
}

function confirmGuided(p: CustomPreset, onStart: () => void): void {
    openModal(props => <GuidedStart modalProps={props} p={p} onStart={onStart} />);
}

const CHEVRON = ({ closed }: { closed?: boolean; }) => <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true" style={{ flexShrink: 0, transform: closed ? "rotate(-90deg)" : undefined, transition: "transform .15s" }}><path d="M6 9l6 6 6-6" stroke="currentColor" strokeWidth="2.5" fill="none" strokeLinecap="round" /></svg>;
const DOTS = () => <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="2" fill="currentColor" /><circle cx="12" cy="12" r="2" fill="currentColor" /><circle cx="19" cy="12" r="2" fill="currentColor" /></svg>;
const PENCIL = () => <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16v4z" stroke="currentColor" strokeWidth="2" fill="none" strokeLinejoin="round" /></svg>;

const plain: React.CSSProperties = { background: "transparent", border: 0, padding: 0, cursor: "pointer", color: "var(--text-muted)", display: "flex", alignItems: "center", justifyContent: "center", borderRadius: 4 };

const groupTitle: React.CSSProperties = { color: "var(--text-muted)", fontSize: 12, fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.02em" };

function Radio({ on, disabled, label, onClick }: { on: boolean; disabled?: boolean; label: string; onClick: () => void; }) {
    return (
        <button
            role="radio"
            aria-checked={on}
            aria-label={label}
            disabled={disabled}
            onClick={onClick}
            style={{ ...plain, flexShrink: 0, width: 20, height: 20, borderRadius: "50%", boxSizing: "border-box", border: `2px solid ${on ? "var(--brand-500)" : "var(--text-muted)"}`, opacity: disabled ? 0.4 : 1, cursor: disabled ? "not-allowed" : "pointer" }}
        >
            {on && <span style={{ width: 10, height: 10, borderRadius: "50%", background: "var(--brand-500)" }} />}
        </button>
    );
}

function Name({ p }: { p: Preset & { id?: string; }; }) {
    const [editing, setEditing] = React.useState(false);
    const [hover, setHover] = React.useState(false);
    const text: React.CSSProperties = { color: "var(--text-default)", fontSize: 15, fontWeight: 500, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" };
    if (!p.id) return <span style={text}>{p.name}</span>;
    if (editing) {
        const done = (v: string) => { AutomationStore.renamePreset(p.id!, v); setEditing(false); };
        return (
            <input
                autoFocus
                defaultValue={p.name}
                maxLength={40}
                aria-label="Preset name"
                onBlur={e => done(e.currentTarget.value)}
                onKeyDown={e => { if (e.key === "Enter") e.currentTarget.blur(); if (e.key === "Escape") setEditing(false); }}
                style={{ height: 28, width: 260, padding: "0 8px", borderRadius: 4, border: 0, outline: "2px solid var(--text-link)", background: "var(--background-mod-strong)", color: "var(--text-default)", fontSize: 15 }}
            />
        );
    }
    return (
        <button onClick={() => setEditing(true)} onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)} title="Rename" style={{ ...plain, justifyContent: "flex-start", gap: 6, maxWidth: "100%", minWidth: 0 }}>
            <span style={text}>{p.name}</span>
            <span style={{ color: "var(--text-muted)", opacity: hover ? 1 : 0, display: "flex" }}><PENCIL /></span>
        </button>
    );
}

type Actions = { guided: (p: CustomPreset) => void; adjust: (p: CustomPreset, single?: LayoutKey) => void; colors: (p: CustomPreset, set: "play" | "inGame") => void; check: (p: CustomPreset) => void; };

function openConfigure(e: React.MouseEvent, p: CustomPreset, a: Actions) {
    const groups = [...new Set(LAYOUT_KEYS.map(k => POINT_INFO[k].group))];
    ContextMenuApi.openContextMenu(e, () => (
        <Menu.Menu navId="vc-sora-preset-configure" onClose={ContextMenuApi.closeContextMenu} aria-label={`Configure ${p.name}`}>
            <Menu.MenuItem id="vc-sora-preset-guided" label="Guided setup" subtext="Opens the game and walks you through it" action={() => a.guided(p)} />
            <Menu.MenuItem id="vc-sora-preset-adjust" label="Adjust on screen" subtext="Drag every point" action={() => a.adjust(p)} />
            <Menu.MenuSeparator />
            <Menu.MenuItem id="vc-sora-preset-one" label="Fix one point">
                {groups.map(g => (
                    <Menu.MenuGroup key={g} label={g}>
                        {LAYOUT_KEYS.filter(k => POINT_INFO[k].group === g).map(k => (
                            <Menu.MenuItem key={k} id={`vc-sora-preset-one-${k}`} label={LAYOUT_POINTS[k].label} action={() => a.adjust(p, k)} />
                        ))}
                    </Menu.MenuGroup>
                ))}
                <Menu.MenuGroup label="Entering the game">
                    <Menu.MenuItem id="vc-sora-preset-one-play" label="Play colors" subtext="Read on the game menu" disabled={!p.setUp} action={() => a.colors(p, "play")} />
                    <Menu.MenuItem id="vc-sora-preset-one-ingame" label="Game colors" subtext="Read in the game" disabled={!p.setUp} action={() => a.colors(p, "inGame")} />
                </Menu.MenuGroup>
            </Menu.MenuItem>
            <Menu.MenuItem id="vc-sora-preset-check" label="Check Roblox now" action={() => a.check(p)} />
        </Menu.Menu>
    ));
}

function openMore(e: React.MouseEvent, p: Preset, own: CustomPreset | null) {
    ContextMenuApi.openContextMenu(e, () => (
        <Menu.Menu navId="vc-sora-preset-more" onClose={ContextMenuApi.closeContextMenu} aria-label={`More for ${p.name}`}>
            {own && <Menu.MenuItem id="vc-sora-preset-share" label="Share code" action={() => copyCode(own)} disabled={!own.setUp} />}
            {own && <Menu.MenuItem id="vc-sora-preset-file" label="Save to file" action={() => saveCode(own)} disabled={!own.setUp} />}
            <Menu.MenuItem id="vc-sora-preset-dup" label="Duplicate" action={() => { AutomationStore.duplicatePreset(p); }} />
            {own && <Menu.MenuItem id="vc-sora-preset-delete" label="Delete" color="danger" action={() => confirmDelete(own)} />}
        </Menu.Menu>
    ));
}

function openNewMenu(e: React.MouseEvent, size: Size, monitor: Monitor) {
    ContextMenuApi.openContextMenu(e, () => (
        <Menu.Menu navId="vc-sora-preset-new" onClose={ContextMenuApi.closeContextMenu} aria-label="New preset">
            <Menu.MenuItem id="vc-sora-preset-blank" label="Blank preset" action={() => { AutomationStore.createBlankPreset(size, monitor); }} />
            <Menu.MenuItem id="vc-sora-preset-import-code" label="Import a code" action={importCode} />
            <Menu.MenuItem id="vc-sora-preset-import-file" label="Import a file" action={() => void importFile()} />
        </Menu.Menu>
    ));
}

function Row({ p, own, inUse, size, busy, actions, mine, blocked, scale, live }: { p: Preset; own: CustomPreset | null; inUse: boolean; size: Size; busy: boolean; actions: Actions; /** Whether it is for the monitor Roblox is on. Only those can be picked. */ mine: boolean; /** Why it cannot be picked although it is for this monitor. */ blocked?: string; scale?: number; /** The maximized window as it is now, or null when it was not read. */ live: Size | null; }) {
    const shown = own ?? p;
    const otherScale = mine && !!shown.scale && !!scale && shown.scale !== scale;
    const drifted = inUse && !!own?.setUp && !!live && !!windowDrift(own, live);
    // Routines refuse it then, so this says more than a drift
    const misfit = inUse && !!own?.setUp && !!live && !fitsWindow(own, live);
    const sub = [
        own && !own.setUp && "Not set up yet",
        !mine && "For another monitor",
        otherScale && `Made at ${shown.scale}%, yours is ${scale}%`,
        !own && !p.confirmed && "Inferred",
        misfit ? "Does not fit your Roblox window, run the guided setup" : drifted && "Made on another window size. If a click misses, set it up again",
    ].filter(Boolean).join(" · ");
    const radio = <Radio on={inUse} disabled={busy || !mine || !!blocked || !!own && !own.setUp} label={`Use ${p.name}`} onClick={() => { if (!inUse) confirmUse(own, size); }} />;
    return (
        <div style={{ display: "flex", alignItems: "center", gap: 12, minHeight: 56, borderBottom: "1px solid var(--background-mod-normal)" }}>
            {!mine || blocked || own && !own.setUp
                ? <Tooltip text={mine && blocked ? blocked : mine ? "Set it up first: Configure, then Guided setup" : "Made for another monitor size"}>{props => <span {...props}>{radio}</span>}</Tooltip>
                : radio}
            <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 2, alignItems: "flex-start" }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8, maxWidth: "100%", minWidth: 0 }}>
                    <Name p={own ?? p} />
                    <MonitorTag monitor={shown.monitor ?? shown.client} scale={shown.scale} warn={otherScale} title="The monitor and Windows scale it was made on" />
                </div>
                {sub && <span style={{ ...descriptionText, fontSize: 13, color: own && !own.setUp || otherScale || drifted || misfit ? COLORS.warning : COLORS.muted }}>{sub}</span>}
            </div>
            {own && (
                <Button size="small" variant="secondary" disabled={busy} onClick={e => openConfigure(e, own, actions)}>
                    <span style={{ display: "flex", alignItems: "center", gap: 6 }}>Configure <CHEVRON /></span>
                </Button>
            )}
            <Button size="small" variant="secondary" aria-label={`More for ${p.name}`} onClick={e => openMore(e, p, own)} style={{ minWidth: 0, width: 32, padding: 0 }}><DOTS /></Button>
        </div>
    );
}

// The last monitor read, so the tab opens on it again at once instead of on the window size first
let lastMonitor: Monitor | null = null;

/** Every preset, the ones for the monitor Roblox is on first: pick the one in use, make, configure, share and import them. */
export function GamePresets() {
    const { customPresets } = useAutomation();
    const [size, setSize] = React.useState(AutomationStore.currentSize());
    const [builtinsOpen, setBuiltinsOpen] = React.useState(() => UIState.get("settingsBlocks").builtinPresets ?? true);
    const toggleBuiltins = () => {
        setBuiltinsOpen(!builtinsOpen);
        UIState.set("settingsBlocks", { builtinPresets: !builtinsOpen });
    };
    const [live, setLive] = React.useState<Size | null>(null);
    const [monitor, setMonitor] = React.useState<Monitor | null>(lastMonitor);
    // False until the monitor is read or the read failed, so the window size never shows in its place
    const [known, setKnown] = React.useState(lastMonitor !== null);
    const [busy, setBusy] = React.useState(false);
    const [notice, setNotice] = React.useState<string | null>(null);

    // Reads the monitor Roblox is on, else the main one. It never focuses Roblox, clicks or moves the mouse.
    // Routines maximize Roblox first, so only a maximized window tells the size the points are for.
    React.useEffect(() => {
        void (async () => {
            const pid = await findRobloxWindow("", { logInfo() { }, logWarn() { } }).catch(() => null);
            const info = pid === null ? null : await call<{ x: number; y: number; w: number; h: number; minimized?: boolean; maximized?: boolean; }>({ op: "info", pid }).catch(() => null);
            const seen = info && !info.minimized ? info : null;
            const read = await Native.monitorAt(seen ? seen.x + 1 : 1, seen ? seen.y + 1 : 1).catch(() => null);
            if (read) lastMonitor = read;
            setMonitor(read ?? lastMonitor);
            setKnown(true);
            if (!seen?.maximized || read && isRobloxApp(seen.y, read.top)) return;
            AutomationStore.noteSize(seen);
            setSize({ w: seen.w, h: seen.h });
            setLive({ w: seen.w, h: seen.h });
        })();
    }, []);

    const run = async (fn: () => Promise<string>) => {
        setBusy(true);
        setNotice(null);
        try {
            setNotice(await fn());
        } catch (err) {
            setNotice(`It failed: ${reason(err)}`);
        } finally {
            setBusy(false);
        }
    };

    const actions: Actions = {
        guided: p => confirmGuided(p, () => void run(async () => {
            const res = await runGuidedSetup({ id: p.id, name: p.name }, { say: setNotice });
            if (res.preset) showToast({ text: res.preset.inUse ? `Saved ${res.preset.name}.` : `Saved ${res.preset.name}. Select it to use it.`, variant: "success" });
            if (res.size) { setSize(res.size); setLive(res.size); }
            return res.message;
        })),
        adjust: (p, single) => void run(() => editPointsOnScreen(p.id, single)),
        colors: (p, set) => void run(async () => (await runGuidedSetup({ id: p.id, name: p.name }, { only: set })).message),
        check: p => void run(() => checkRoblox(p)),
    };

    const builtinsHere = monitor ? PRESETS.filter(p => onMonitor(p, monitor)) : [];
    // A routine takes the one nearest to the window. With no window read yet, the Windows scale tells which that will be.
    const builtin = live && builtinFor(live) || builtinsHere.find(p => p.scale === monitor?.scale) || builtinsHere[0] || (monitor ? null : builtinFor(size));
    const fits = (p: CustomPreset) => !monitor || onMonitor(p, monitor);
    const shown = monitor ?? size;
    const here = customPresets.filter(fits);
    const elsewhere = customPresets.filter(p => !fits(p));
    const otherBuiltins = [...builtinsHere, ...PRESETS.filter(p => !builtinsHere.includes(p))].filter(p => p !== builtin);
    // The same pick a routine makes, in case an older version left two in use
    const inUse = here.filter(p => p.inUse && p.setUp);
    const usedOwn = presetForWindow(inUse, size) ?? inUse[0] ?? null;

    return (
        <div style={{ display: "flex", flexDirection: "column" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 12, marginBottom: 8 }}>
                <span style={groupTitle}>Your presets</span>
                {known && <MonitorTag monitor={shown} scale={monitor?.scale} title="Your monitor and its Windows scale" />}
                <span style={{ flex: 1 }} />
                {/* Two buttons joined, sized like Configure. The chevron drops the small button's 60px minimum width. */}
                <div style={{ display: "flex", gap: 1 }}>
                    <Button size="small" variant="primary" disabled={busy} style={{ borderRadius: "8px 0 0 8px" }} onClick={() => { AutomationStore.createBlankPreset(size, shown); }}>New preset</Button>
                    <Button size="small" variant="primary" disabled={busy} aria-label="More ways to add a preset" style={{ borderRadius: "0 8px 8px 0", minWidth: 0, padding: "3px 8px" }} onClick={e => openNewMenu(e, size, shown)}><CHEVRON /></Button>
                </div>
            </div>
            {known && !here.length && <span style={{ ...descriptionText, fontSize: 13, margin: "12px 0" }}>{builtin ? "None for your monitor, so the built-in one is used." : `No preset for ${sizeText(shown)} yet. Make one with New preset, or import one someone shared.`}</span>}
            {known && here.map(p => <Row key={p.id} p={p} own={p} inUse={p.id === usedOwn?.id} size={size} busy={busy} actions={actions} live={live} mine scale={monitor?.scale} />)}
            {known && elsewhere.map(p => <Row key={p.id} p={p} own={p} inUse={false} size={size} busy={busy} actions={actions} live={live} mine={false} />)}
            {known && (
                <button aria-expanded={builtinsOpen} onClick={toggleBuiltins} style={{ ...plain, justifyContent: "flex-start", gap: 6, marginTop: 20, minHeight: 32 }}>
                    <CHEVRON closed={!builtinsOpen} />
                    <span style={groupTitle}>Built-in</span>
                    <span style={{ fontSize: 12 }}>{PRESETS.length}</span>
                    {/* Closed, the list would hide which one routines use */}
                    {!builtinsOpen && builtin && !usedOwn && <span style={{ fontSize: 13, color: "var(--text-default)" }}>Using {builtin.name}</span>}
                </button>
            )}
            {known && builtinsOpen && builtin && <Row p={builtin} own={null} inUse={!usedOwn} size={size} busy={busy} actions={actions} live={live} mine scale={monitor?.scale} />}
            {known && builtinsOpen && otherBuiltins.map(p => <Row key={p.name} p={p} own={null} inUse={false} size={size} busy={busy} actions={actions} live={live} mine={builtinsHere.includes(p)} blocked={`Used by itself when Windows is at ${p.scale}%`} scale={monitor?.scale} />)}
            {notice && <span style={{ ...descriptionText, fontSize: 13, marginTop: 12, color: "var(--text-default)" }}>{notice}</span>}
        </div>
    );
}
