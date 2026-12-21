/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import "../../ui/choice.css";
import "../../ui/modal.css";
import "../../ui/scrollbar.css";
import "../triggers/editor/editor.css";

import { Button } from "@components/Button";
import { Heading } from "@components/Heading";
import { copyToClipboard } from "@utils/clipboard";
import { PluginNative } from "@utils/types";
import { React, ScrollerThin, showToast, TextInput, Tooltip } from "@webpack/common";

import { settings } from "../../../settings";
import { useTourAction } from "../../../stores/TourStore";
import { UIState } from "../../../stores/UIStateStore";
import { getEffectiveKillTargets, isDeveloper } from "../../../utils";
import { ClickPathRow, OcrStatusRow } from "../../automation/AutomationLists";
import { RunHistoryList } from "../../automation/RunHistoryList";
import { TourAnchor } from "../../tour/TourAnchor";
import { useAutoTour } from "../../tour/useAutoTour";
import { ChipKind } from "../../ui/IdChipInput";
import { ModalContent, ModalFooter, ModalHeader, ModalProps, ModalRoot, ModalSize, openModal } from "../../ui/LegacyModal";
import { Note } from "../../ui/Note";
import { COLORS, descriptionText } from "../../ui/styles";
import { AutomationWebhookEvents, AutomationWebhookUrl } from "./AutomationWebhook";
import { GroupKey, Items, Routines, sectionNavContext, StatusCard, WindowsOverview } from "./AutoPop";
import { BiomeActionRule } from "./BiomeActionRule";
import { Block, BlockMaster } from "./Block";
import { BoltSetting } from "./BoltPicker";
import { DebugReport } from "./DebugReport";
import { ExternalLinksSetting } from "./ExternalLinks";
import { GameIntro, GamePresets } from "./GamePresets";
import { GlitchCoreBypassSetting } from "./GlitchCoreBypass";
import { BlockId, Overview } from "./Overview";
import { HelpTip, Setting, TechBadge } from "./Setting";

const Native = VencordNative.pluginHelpers.SolRadar as PluginNative<typeof import("../../../native")>;
type LaunchProgram = import("../../../native").LaunchProgram;

// --- Shared styles ---

const customRow: React.CSSProperties = {
    display: "flex",
    flexDirection: "column",
    padding: "10px 14px",
    borderRadius: 8,
    background: "var(--background-mod-subtle)",
};

const customLabel: React.CSSProperties = {
    color: "var(--control-secondary-text-default)",
    fontSize: 14,
    fontWeight: 500,
    display: "flex",
    alignItems: "center",
    gap: 6,
};

const customDescription: React.CSSProperties = {
    color: "var(--text-muted)",
    fontSize: 12,
    lineHeight: 1.4,
    marginTop: 2,
};

// --- Kill process check ---

type ProcessCheckResult = { pattern: string; matches: { pid: number; name: string; }[]; };

async function checkProcesses(matchBy: "name" | "title", patterns: string[]): Promise<ProcessCheckResult[]> {
    return Promise.all(patterns.map(async pattern => {
        const procs = matchBy === "title"
            ? await Native.getProcess({ type: "windowtitle", windowTitle: pattern })
            : await Native.getProcess({ type: "tasklist", processName: pattern });
        return { pattern, matches: procs.map(p => ({ pid: p.pid, name: p.name })) };
    }));
}

function ProcessCheckResults({ results }: { results: ProcessCheckResult[]; }) {
    return (
        <div style={{ marginTop: 8, display: "flex", flexDirection: "column", gap: 2 }}>
            {results.length === 0 && (
                <span style={{ color: "var(--text-muted)", fontSize: 12 }}>No process names configured.</span>
            )}
            {results.map(r => r.matches.length === 0 ? (
                <span key={r.pattern} style={{ fontSize: 12, color: "var(--status-danger)" }}>
                    ❌ {r.pattern} - not found
                </span>
            ) : r.matches.map(m => (
                <span key={`${r.pattern}-${m.pid}`} style={{ fontSize: 12, color: "var(--status-positive)" }}>
                    ✅ {m.name} (PID {m.pid})
                </span>
            )))}
        </div>
    );
}

function useProcessCheck() {
    const [results, setResults] = React.useState<ProcessCheckResult[] | null>(null);
    const [checking, setChecking] = React.useState(false);

    const check = async () => {
        setChecking(true);
        setResults(null);
        const { matchBy, values } = getEffectiveKillTargets();
        setResults(await checkProcesses(matchBy, [...values]));
        setChecking(false);
    };

    return { results, checking, check };
}

// Used when a known macro preset is selected - there is no editable field to put the button next to.
function CheckProcessesButton() {
    settings.use(["macroType"]);
    const { results, checking, check } = useProcessCheck();

    return (
        <div style={customRow}>
            <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <Button size="medium" variant="secondary" onClick={check} disabled={checking}>
                    {checking ? "Checking…" : "Check processes"}
                </Button>
                <span style={{ color: "var(--text-muted)", fontSize: 12 }}>
                    Lists the running processes this preset matches.
                </span>
            </div>
            {results && <ProcessCheckResults results={results} />}
        </div>
    );
}

// --- Roblox program (direct launch) ---

const SYMBOL_COLOR = { ok: "var(--status-positive)", warn: "var(--status-warning)", bad: "var(--status-danger)" };
type Level = keyof typeof SYMBOL_COLOR;

// Built on render, never at module load: JSX evaluated at import time crashes the whole Vencord renderer
function symbolPaths(level: Level) {
    switch (level) {
        case "ok": return <path d="M4.5 12.5l5 5 10-11" />;
        case "warn": return <><path d="M12 3.5 2.5 20h19L12 3.5Z" /><path d="M12 10v4.5M12 17.5v.01" /></>;
        case "bad": return <><circle cx="12" cy="12" r="9" /><path d="m9 9 6 6M15 9l-6 6" /></>;
    }
}

function StateSymbol({ level }: { level: Level; }) {
    return (
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke={SYMBOL_COLOR[level]} strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" aria-label={level === "ok" ? "OK" : level === "warn" ? "Warning" : "Error"} style={{ flexShrink: 0 }}>
            {symbolPaths(level)}
        </svg>
    );
}

// Fixed icons instead of reading the exe's own: no extra process, and the same for everyone
function RobloxIcon() {
    return (
        <svg width="32" height="32" viewBox="0 0 32 32" aria-hidden="true" style={{ flexShrink: 0 }}>
            <rect width="32" height="32" rx="7" fill="#335fff" />
            <rect x="8" y="8" width="16" height="16" rx="1.5" fill="#fff" transform="rotate(15 16 16)" />
            <rect x="13.5" y="13.5" width="5" height="5" fill="#335fff" transform="rotate(15 16 16)" />
        </svg>
    );
}

function LauncherIcon() {
    return (
        <div style={{ width: 32, height: 32, borderRadius: 7, flexShrink: 0, display: "grid", placeItems: "center", background: "var(--background-mod-normal)", color: "var(--text-default)" }}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 9h18M7 6.5h.01M10 6.5h.01" /><path d="m10 13 3 2-3 2z" />
            </svg>
        </div>
    );
}

function FileIcon() {
    return (
        <div style={{ width: 32, height: 32, borderRadius: 7, flexShrink: 0, display: "grid", placeItems: "center", background: "var(--background-mod-normal)", color: "var(--text-muted)" }}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5" /></svg>
        </div>
    );
}

function RefreshIcon({ spinning }: { spinning: boolean; }) {
    return (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"
            style={{ transition: "rotate 0.4s ease-out", rotate: spinning ? "180deg" : "0deg" }}>
            <path d="M20 11a8 8 0 1 0-2.3 5.7" /><path d="M20 4v7h-7" />
        </svg>
    );
}

/** What the card says for each state. Nothing for the normal case. */
function programState(p: LaunchProgram): { level: Level; text?: string; muted?: boolean; } {
    if (p.source === "custom") {
        return p.found
            ? { level: "ok", muted: true, text: "You're using a file you picked yourself, so if a Roblox update ever breaks it, switch back to the one Windows uses" }
            : { level: "bad", text: "The file you picked isn't there anymore, so joins use cmd start until you choose another one" };
    }
    if (!p.found) return { level: "bad", text: "Roblox doesn't seem to be installed on this PC, so joins use cmd start until you install it again or choose the file yourself" };
    if (p.otherLauncher) return { level: "warn", text: "Your Roblox links open through another program before Roblox, which can make joins a little slower" };
    return { level: "ok" };
}

// The program a direct launch runs: the one Windows uses (recommended) or a file the user picked
function RobloxProgramCard() {
    const { launchExePath } = settings.use(["launchExePath"]);
    const [program, setProgram] = React.useState<LaunchProgram | null>(null);
    const [outdated, setOutdated] = React.useState(false);

    const [checking, setChecking] = React.useState(false);
    const load = async () => {
        // Natives only reload with a full Discord restart
        if (typeof Native.getLaunchProgram !== "function") { setOutdated(true); return; }
        setChecking(true);
        try {
            setProgram(await Native.getLaunchProgram(launchExePath || undefined));
        } finally {
            setChecking(false);
        }
    };
    React.useEffect(() => { void load(); }, [launchExePath]);
    // Look again when Discord gets focus back, e.g. after reinstalling Roblox
    React.useEffect(() => {
        const onFocus = () => void load();
        window.addEventListener("focus", onFocus);
        return () => window.removeEventListener("focus", onFocus);
    }, [launchExePath]);
    const [pathHover, setPathHover] = React.useState(false);

    const choose = async () => {
        if (typeof Native.pickLaunchExe !== "function") { setOutdated(true); return; }
        const picked = await Native.pickLaunchExe(program?.exe ? program.exe.replace(/[\\/][^\\/]*$/, "") : undefined);
        if (picked) settings.store.launchExePath = picked;
    };
    const useWindows = () => { settings.store.launchExePath = ""; };

    const copyPath = () => {
        if (!program?.exe) return;
        copyToClipboard(program.exe);
        showToast({ text: "Copied the full path", variant: "success" });
    };

    const state = program && programState(program);
    const file = program?.exe?.split(/[\\/]/).pop();
    const folder = program?.display?.replace(/[\\/][^\\/]*$/, "");

    return (
        <div style={{ ...customRow, gap: 8 }}>
            <div>
                <span style={customLabel}>Roblox program <TechBadge /></span>
                <div style={customDescription}>The file Direct launch runs, best left as the one Windows uses</div>
            </div>

            {outdated && <span style={{ ...customDescription, color: "var(--status-danger)" }}>Fully restart Discord (quit it from the tray) to see this</span>}

            {program && state && (
                <>
                    <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "10px 12px", borderRadius: 8, background: "var(--input-background-default)", border: "1px solid var(--input-border-default)" }}>
                        {!program.found ? <FileIcon /> : program.otherLauncher ? <LauncherIcon /> : <RobloxIcon />}
                        <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 1 }}>
                            <span style={{ fontSize: 14, fontWeight: 600, color: "var(--text-default)" }}>{program.found || program.source === "custom" ? file : "No program"}</span>
                            {program.exe
                                ? (
                                    <Tooltip text={program.display}>
                                        {props => (
                                            <button
                                                {...props}
                                                type="button"
                                                onClick={copyPath}
                                                onMouseEnter={() => { props.onMouseEnter?.(); setPathHover(true); }}
                                                onMouseLeave={() => { props.onMouseLeave?.(); setPathHover(false); }}
                                                style={{
                                                    border: "none", background: "none", padding: 0, textAlign: "left", cursor: "copy", fontSize: 12,
                                                    color: pathHover ? "var(--text-default)" : "var(--text-muted)",
                                                    textDecoration: pathHover ? "underline dotted" : "none",
                                                    whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", maxWidth: "100%",
                                                }}
                                            >
                                                {folder}
                                            </button>
                                        )}
                                    </Tooltip>
                                )
                                : <span style={{ fontSize: 12, color: "var(--text-muted)" }}>Joins use cmd start</span>}
                        </div>
                        <StateSymbol level={state.level} />
                    </div>

                    {state.text && (
                        <span style={{ fontSize: 12.5, lineHeight: 1.4, color: state.muted ? "var(--text-muted)" : SYMBOL_COLOR[state.level] }}>{state.text}</span>
                    )}

                    <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                        {program.source === "custom"
                            ? <>
                                <Button size="small" variant="primary" onClick={useWindows}>Use the one Windows uses</Button>
                                <Button size="small" variant="secondary" onClick={choose}>Choose another file</Button>
                            </>
                            : <Button size="small" variant="secondary" onClick={choose}>Choose a file</Button>}
                        <span style={{ flex: 1 }} />
                        <Tooltip text={checking ? "Looking…" : "Look for the program again"}>
                            {props => (
                                <Button
                                    {...props}
                                    size="small"
                                    variant="secondary"
                                    aria-label="Look for the program again"
                                    disabled={checking}
                                    onClick={() => void load()}
                                    style={{ minWidth: 30, width: 30, padding: 0 }}
                                >
                                    <RefreshIcon spinning={checking} />
                                </Button>
                            )}
                        </Tooltip>
                    </div>
                </>
            )}
        </div>
    );
}

// Used in Custom mode - the process name / window title input and the check button share one row.
function MacroProcessNameEntry() {
    const { killProcessNames, killMatchBy } = settings.use(["killProcessNames", "killMatchBy"]);
    const [raw, setRaw] = React.useState(killProcessNames ?? "");
    const { results, checking, check } = useProcessCheck();

    React.useEffect(() => setRaw(killProcessNames ?? ""), [killProcessNames]);

    const commit = (v: string) => { settings.store.killProcessNames = v; };

    const isTitle = killMatchBy === "title";

    return (
        <div data-sora-setting="killProcessNames" style={customRow}>
            <span style={customLabel}>
                {isTitle ? "Macro window title" : "Macro process name"}
                <HelpTip text={isTitle
                    ? "Window titles accept wildcards like FishSol*. Good for script macros (AutoHotkey) that share one interpreter process, so other scripts are not closed too."
                    : "Open Task Manager, go to the Details tab and copy the value under Name for your macro."}
                />
            </span>
            <span style={customDescription}>
                {isTitle
                    ? "Window title of the macro. Separate several with commas. Wildcards (*) help when the title has a version number."
                    : "Process name of the macro. Separate several with commas. Not case-sensitive. The file extension is optional but recommended."}
            </span>
            <div style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 6 }}>
                <TextInput
                    style={{ flex: 1 }}
                    value={raw}
                    onChange={setRaw}
                    onBlur={() => commit(raw)}
                    placeholder={isTitle ? "FishSol*" : "AutoHotkeyU64.exe, MacroTool.exe"}
                />
                <Button size="medium" variant="secondary" onClick={check} disabled={checking}>
                    {checking ? "Checking…" : "Check"}
                </Button>
            </div>
            {results && <ProcessCheckResults results={results} />}
        </div>
    );
}

// --- ADB ---

function AdbSerialEntry() {
    const { ldpAdbDeviceSerial } = settings.use(["ldpAdbDeviceSerial"]);
    const [devicesOutput, setDevicesOutput] = React.useState<string | null>(null);
    const [checking, setChecking] = React.useState(false);

    const handleCheck = async () => {
        setChecking(true);
        setDevicesOutput(null);
        const result = await Native.listAdbDevices(settings.store.ldpAdbPath);
        setDevicesOutput(result.ok ? result.output : `Error: ${result.error}`);
        setChecking(false);
    };

    return (
        <div data-sora-setting="ldpAdbDeviceSerial" style={customRow}>
            <span style={customLabel}>Device serial</span>
            <span style={customDescription}>Serial of the target device. Default: emulator-5554</span>
            <div style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 6 }}>
                <TextInput
                    style={{ flex: 1 }}
                    value={ldpAdbDeviceSerial ?? ""}
                    onChange={v => { settings.store.ldpAdbDeviceSerial = v; }}
                    placeholder="emulator-5554"
                />
                <Button size="medium" variant="secondary" onClick={handleCheck} disabled={checking}>
                    {checking ? "Checking…" : "Check devices"}
                </Button>
            </div>
            {devicesOutput && (
                <pre style={{
                    margin: "6px 0 0",
                    padding: "8px 10px",
                    background: "var(--background-mod-strong)",
                    borderRadius: "var(--radius-sm, 4px)",
                    color: "var(--text-default)",
                    fontSize: 12,
                    fontFamily: "var(--font-code)",
                    whiteSpace: "pre-wrap",
                    wordBreak: "break-all",
                }}>
                    {devicesOutput}
                </pre>
            )}
        </div>
    );
}

function PlayPositionRow({ id, title, description, position, capturing, error, onCapture, onCancel }: {
    id: string; title: string; description: string; position: string;
    capturing: boolean; error: string | null; onCapture: () => void; onCancel: () => void;
}) {
    return (
        <div data-sora-setting={id} style={customRow}>
            <span style={customLabel}>{title}</span>
            <span style={customDescription}>{description}</span>
            <div style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 6 }}>
                <TextInput style={{ flex: 1 }} readOnly value={capturing ? "Waiting for a click…" : position} />
                <Button size="medium" variant="secondary" onClick={capturing ? onCancel : onCapture}>
                    {capturing ? "Cancel" : "Capture"}
                </Button>
            </div>
            {error && <span style={{ ...customDescription, color: "var(--status-danger)", marginTop: 6 }}>{error}</span>}
        </div>
    );
}

function AdbPlayPositionEntry() {
    const { adbPlayX, adbPlayY } = settings.use(["adbPlayX", "adbPlayY"]);
    const [capturing, setCapturing] = React.useState(false);
    const [error, setError] = React.useState<string | null>(null);

    const capture = async () => {
        setCapturing(true);
        setError(null);
        const res = await Native.captureEmulatorTap(settings.store.ldpAdbPath, settings.store.ldpAdbDeviceSerial);
        if (res.ok) {
            settings.store.adbPlayX = res.x;
            settings.store.adbPlayY = res.y;
        } else {
            setError(res.error);
        }
        setCapturing(false);
    };

    return (
        <PlayPositionRow
            id="adbPlayX"
            title="Play button position"
            description="Press Capture, then click the Play button inside the emulator. Reads the screen position of that click."
            position={`X ${adbPlayX}, Y ${adbPlayY}`}
            capturing={capturing}
            error={error}
            onCapture={capture}
            onCancel={() => Native.cancelEmulatorCapture()}
        />
    );
}

// --- Types ---

type SettingEntry = {
    id: keyof typeof settings.store;
    label: string;
    description?: string;
    tooltip?: string;
    chipKind?: ChipKind;
    keywords?: boolean | "exclude";
    tech?: boolean;
    /** Extra words the search matches, beyond the label and description. */
    search?: string;
};

// Anything that is not a plain setting row (notes, check buttons). `search` is the text it matches against.
type CustomEntry = {
    key: string;
    search: string;
    node: React.ReactNode;
};

// A foldable sub-section of entries inside a block.
type GroupSection = { id: string; label: string; tech?: boolean; /** Small label above this page in the side menu, shown when it differs from the page before */ group?: string; entries: Entry[]; };

type GroupEntry = {
    key: string;
    title: string;
    subtitle: string;
    entries: Entry[];
    /** Shown as pages with a side menu, like the trigger editor */
    sections?: GroupSection[];
};

type Entry = SettingEntry | CustomEntry | GroupEntry;

type BlockDef = {
    id: BlockId;
    title: string;
    subtitle: string;
    tooltip?: string;
    tech?: boolean;
    master?: BlockMaster;
    keepBodyVisible?: boolean;
    note?: React.ReactNode;
    entries: Entry[];
};

const isCustom = (e: Entry): e is CustomEntry => "node" in e;
const isGroup = (e: Entry): e is GroupEntry => "entries" in e;

const DEFAULT_OPEN: Record<BlockId, boolean> = {
    join: false,
    biome: false,
    verification: false,
    macro: false,
    monitoring: false,
    reading: false,
    forwarding: false,
    interface: false,
    other: false,
    adb: false,
    inputAutomation: false,
};

// The input automation groups open in a modal, which does not re-render with SettingsTab, so it builds them itself
function useInputAutomationGroups(): GroupEntry[] {
    const { adbAutoPlay } = settings.use(["adbAutoPlay"]);

    const groups: GroupEntry[] = [
        {
            key: "windows",
            title: "Windows",
            subtitle: "Roblox on this PC: enter the game, items and routines",
            entries: [],
            sections: [
                { id: "overview", label: "Overview", entries: [
                    { key: "winOverview", search: "overview status steps next step setup last run", node: <WindowsOverview /> },
                ] },
                { id: "game", label: "Game", group: "Setup", entries: [
                    { key: "winGameIntro", search: "game layout enter the game where click read", node: <GameIntro /> },
                    { key: "winGamePresets", search: "presets preset layout positions points inventory search slot use roll auto roll buffs screen size resolution window guided setup adjust fix one point import share code play pixels check", node: <GamePresets /> },
                ] },
                { id: "items", label: "Items", group: "Setup", entries: [
                    { key: "winItems", search: "items add item potion test item buff icon description", node: <Items /> },
                ] },
                { id: "routines", label: "Routines", group: "Setup", entries: [
                    { key: "winRoutines", search: "auto pop routines new routine potions keep active", node: <Routines /> },
                ] },
                { id: "history", label: "Run history", group: "Activity", entries: [
                    { key: "automationHistoryList", search: "run history log pictures screenshots routine runs copy", node: <RunHistoryList /> },
                ] },
                { id: "overlay", label: "Overlay", group: "Activity", entries: [
                    { id: "winOverlay", label: "Show the overlay", description: "Draws on top of Roblox what the routine looks at and clicks. It never takes clicks and stays out of the pictures the routine takes. It only shows while Roblox is in front, and after a snipe or a test started the input helper." },
                    { id: "winOverlayAlways", label: "Also when no routine runs", description: "Keeps it on while Roblox is in front, so you can check the points before a run." },
                    { id: "winOverlayPoints", label: "Layout points", description: "Every spot and area, with its name." },
                    { id: "winOverlayTarget", label: "What it waits for", description: "The area the current step reads, and what it read." },
                    { id: "winOverlayClicks", label: "Clicks", description: "A ring where each click lands." },
                    { id: "winOverlayEnter", label: "Enter game pixels", description: "The pixels that tell the Play screen from the game." },
                    { id: "winOverlayStatus", label: "Status", description: "Routine, step and time in a corner." },
                ] },
                { id: "advanced", label: "Advanced", tech: true, group: "Other", entries: [
                    { id: "winMaximize", label: "Maximize the window", description: "Maximizes the Roblox window before looking and clicking, so everything is always in the same place." },
                    { id: "winUserGraceMs", label: "Time to leave the mouse after a snipe (ms)", description: "Moving the mouse or typing does not count as you being back for this long. Nothing is clicked until it ends." },
                    { id: "winPlayDelayMs", label: "Blind click: delay before the first click (ms)", description: "Only used when no pixels are picked. Wait after Roblox connects for the title screen to load.", tech: true },
                    { id: "winPlayIntervalMs", label: "Blind click: time between clicks (ms)", description: "Only used when no pixels are picked.", tech: true },
                    { id: "winPlayDurationMs", label: "Blind click: how long to keep clicking (ms)", description: "Only used when no pixels are picked. Stops so it does not keep clicking inside the game.", tech: true },
                    { id: "automationWebhookEnabled", label: "Send routine events", description: "Posts to a webhook how Play and the routines go." },
                    { key: "automationWebhookUrl", search: "webhook url send test message global", node: <AutomationWebhookUrl /> },
                    { key: "automationWebhookEvents", search: "automation webhook events play worked failed routine runs ends fails storage full", node: <AutomationWebhookEvents /> },
                    { id: "automationWebhookScreenshot", label: "Attach a screenshot", description: "Adds a picture of the game. When something failed, it shows where it looked or clicked." },
                    { id: "automationWebhookWholeScreen", label: "Show the whole screen when Roblox is covered", description: "The picture then shows what covers it. It can show your other windows, such as messages." },
                    { key: "automationOcr", search: "reading the screen ocr english language windows text", node: <OcrStatusRow /> },
                    { key: "automationClickPath", search: "how the game is clicked click path template routine steps needs picture", node: <ClickPathRow /> },
                ] },
            ],
        },
        {
            key: "emulator",
            title: "Android emulator",
            subtitle: "Roblox in an emulator: taps Play through ADB",
            entries: [
                { id: "adbAutoPlay", label: "Tap Play after Prepare ADB", description: "Taps Play on the emulator's title screen after Prepare ADB opens Roblox, and stops on the next snipe." },
                ...(adbAutoPlay ? [
                    { key: "adbPlayPosition", search: "emulator play button position capture tap", node: <AdbPlayPositionEntry /> },
                    { id: "adbPlayDelayMs" as const, label: "First tap delay (ms)", description: "Wait after opening Roblox before the first tap, for the game to load.", tech: true },
                    { id: "adbPlayIntervalMs" as const, label: "Tap interval (ms)", description: "Time between taps.", tech: true },
                    { id: "adbPlayDurationMs" as const, label: "Tap duration (ms)", description: "Stop tapping after this long, so it does not keep tapping inside the game.", tech: true },
                ] : []),
            ],
        },
    ];
    return groups.map(g => g.sections ? { ...g, entries: g.sections.flatMap(sec => sec.entries) } : g);
}

const renderLeaf = (e: SettingEntry | CustomEntry): React.ReactNode => isCustom(e)
    ? <React.Fragment key={e.key}>{e.node}</React.Fragment>
    : <Setting key={e.id} id={e.id} label={e.label} description={e.description} tooltip={e.tooltip} chipKind={e.chipKind} keywords={e.keywords} tech={e.tech} />;

const groupBox: React.CSSProperties = { borderRadius: 8, background: "var(--background-mod-subtle)" };

function GroupTitle({ group }: { group: GroupEntry; }) {
    return (
        <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 2 }}>
            <span style={{ color: COLORS.label, fontSize: 14, fontWeight: 600 }}>{group.title}</span>
            <span style={descriptionText}>{group.subtitle}</span>
        </div>
    );
}

function openGroup(key: GroupKey): void {
    openModal(p => <GroupModal modalProps={p} groupKey={key} />);
}

// The side menu and pages of the trigger editor, for a group with sections
function SectionPages({ sections }: { sections: GroupSection[]; }) {
    const [activeId, setActiveId] = React.useState(sections[0].id);
    const active = sections.find(sec => sec.id === activeId) ?? sections[0];
    const NavContext = sectionNavContext();

    return (
        <NavContext.Provider value={setActiveId}>
            <ModalContent style={{ padding: 0, overflow: "hidden" }}>
                <div className="vc-sora-editor-body">
                    <nav className="vc-sora-editor-nav vc-sora-thin-scroll">
                        {sections.map((sec, i) => (
                            <React.Fragment key={sec.id}>
                                {sec.group && sec.group !== sections[i - 1]?.group && (
                                    <>
                                        {i > 0 && <div className="vc-sora-editor-navsep" role="separator" />}
                                        <div className="vc-sora-editor-navgroup">{sec.group}</div>
                                    </>
                                )}
                                <button type="button" className={`vc-sora-editor-navbtn${sec.id === active.id ? " active" : ""}`} onClick={() => setActiveId(sec.id)} aria-current={sec.id === active.id}>
                                    <span className="label">{sec.label}</span>
                                </button>
                            </React.Fragment>
                        ))}
                    </nav>
                    <ScrollerThin key={active.id} className="vc-sora-editor-content">
                        <div className="vc-sora-editor-page">
                            <h2 className="vc-sora-editor-pagetitle" style={{ display: "flex", alignItems: "center", gap: 8 }}>
                                {active.label}
                                {active.tech && <TechBadge />}
                            </h2>
                            <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                                {active.entries.map(e => renderLeaf(e as SettingEntry | CustomEntry))}
                            </div>
                        </div>
                    </ScrollerThin>
                </div>
            </ModalContent>
        </NavContext.Provider>
    );
}

function GroupModal({ modalProps, groupKey }: { modalProps: ModalProps; groupKey: string; }) {
    const group = useInputAutomationGroups().find(g => g.key === groupKey);

    return (
        <ModalRoot {...modalProps} size={ModalSize.LARGE}>
            <ModalHeader className="vc-sora-modal-header vc-sora-modal-header-tall">
                {group && (
                    <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 2 }}>
                        <Heading tag="h2" className="vc-sora-modal-title" style={{ margin: 0 }}>{group.title}</Heading>
                        <span style={descriptionText}>{group.subtitle}</span>
                    </div>
                )}
            </ModalHeader>

            {group?.sections
                ? <SectionPages sections={group.sections} />
                : (
                    <ModalContent>
                        <div style={{ display: "flex", flexDirection: "column", gap: 4, padding: "12px 0" }}>
                            {group?.entries.map(e => renderLeaf(e as SettingEntry | CustomEntry))}
                        </div>
                    </ModalContent>
                )}

            <ModalFooter className="vc-sora-modal-footer">
                <div style={{ display: "flex", justifyContent: "flex-end", width: "100%" }}>
                    <Button size="small" variant="secondary" onClick={modalProps.onClose}>Close</Button>
                </div>
            </ModalFooter>
        </ModalRoot>
    );
}

function GroupRow({ group }: { group: GroupEntry; }) {
    const open = () => openGroup(group.key as GroupKey);

    return (
        <div
            role="button"
            tabIndex={0}
            onClick={open}
            onKeyDown={e => { if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); open(); } }}
            style={{ ...groupBox, display: "flex", alignItems: "center", gap: 12, padding: "10px 14px", cursor: "pointer" }}
        >
            <GroupTitle group={group} />
            <Button size="small" variant="secondary" onClick={e => { e.stopPropagation(); open(); }}>Open</Button>
        </div>
    );
}

// While searching, matching group entries show inline so the search still finds them
function GroupInline({ group }: { group: GroupEntry; }) {
    return (
        <div style={groupBox}>
            <div style={{ display: "flex", padding: "10px 14px" }}>
                <GroupTitle group={group} />
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 4, padding: "0 8px 8px" }}>
                {group.entries.map(e => renderLeaf(e as SettingEntry | CustomEntry))}
            </div>
        </div>
    );
}

// --- SettingsTab ---

export function SettingsTab() {
    const {
        detectorEnabled,
        robloxToken,
        linkVerification,
        onBadLink,
        onBiomeFalse,
        onBiomeEnd,
        onBiomeTimeout,
        onGameLeave,
        sendAdbSignal,
        inputAutomationEnabled,
        sendKillProcessSignal,
        forwardingEnabled,
        macroType,
        joinMode,
        launchMethod,
    } = settings.use([
        "detectorEnabled",
        "robloxToken",
        "linkVerification",
        "onBadLink",
        "onBiomeFalse",
        "onBiomeEnd",
        "onBiomeTimeout",
        "onGameLeave",
        "sendAdbSignal",
        "inputAutomationEnabled",
        "sendKillProcessSignal",
        "forwardingEnabled",
        "macroType",
        "joinMode",
        "launchMethod",
    ]);

    const groups = useInputAutomationGroups();
    const [search, setSearch] = React.useState("");
    const [openBlocks, setOpenBlocks] = React.useState<Record<BlockId, boolean>>(() => ({ ...DEFAULT_OPEN, ...UIState.get("settingsBlocks") }));

    const verificationEnabled = linkVerification !== "disabled";
    const anyBiomeAction = onBiomeFalse !== "nothing" || onBiomeEnd !== "nothing" || onBiomeTimeout !== "nothing" || onGameLeave !== "nothing";
    // "Prepare ADB" actions use the ADB settings even when the close signal is off.
    const adbUsedByAction = [onBadLink, onBiomeFalse, onBiomeEnd, onBiomeTimeout, onGameLeave].includes("prep-adb");

    const setOpen = (id: BlockId, open: boolean) => {
        setOpenBlocks(prev => ({ ...prev, [id]: open }));
        UIState.set("settingsBlocks", { [id]: open });
    };

    // Turning a feature on also unfolds its block, so its options are right there.
    const master = (id: BlockId, value: boolean, apply: (v: boolean) => void): BlockMaster => ({
        value,
        onChange: v => {
            apply(v);
            if (v) setOpen(id, true);
        },
    });

    useAutoTour("settings");
    // The tour clears the search and unfolds a block, without saving the unfold
    useTourAction("settings.reveal", (block: string) => {
        setSearch("");
        if (block in DEFAULT_OPEN) setOpenBlocks(prev => ({ ...prev, [block]: true }));
    });

    const handleFix = (block: BlockId, setting: string) => {
        setSearch("");
        setOpen(block, true);
        setTimeout(() => {
            document.querySelector(`[data-sora-setting="${setting}"]`)?.scrollIntoView({ behavior: "smooth", block: "center" });
        }, 50);
    };

    // --- Blocks ---

    const blocks: BlockDef[] = [
        {
            id: "join",
            title: "Join behavior",
            subtitle: "How a snipe launches Roblox",
            entries: [
                {
                    id: "joinMode", label: "When Roblox is already open",
                    description: "What happens to the running game when a trigger fires.",
                    tooltip: "Unsafe launches the link without closing Roblox first. Sometimes Roblox bugs out and does not open over the running game. In Unsafe this fails silently: the snipe still counts, but Roblox never launches. Use Safe if you want launches you can rely on.",
                },
                ...(joinMode === "unsafe" ? [{
                    key: "unsafeNote",
                    search: "unsafe",
                    node: (
                        <Note variant="warning">
                            Unsafe: if Roblox fails to open over the running game, nothing tells you. The snipe still counts, but Roblox never launches.
                        </Note>
                    ),
                }] : []),
                {
                    id: "launchMethod", label: "Launch method",
                    description: "How the join link is handed to Roblox",
                    tooltip: "Direct runs the Roblox program below with the join link, without cmd.exe. cmd start asks Windows to open the link, which adds about 100ms. If Direct fails, the join falls back to cmd start.",
                    tech: true,
                },
                ...(launchMethod === "direct" ? [{ key: "robloxProgram", search: "roblox program exe file launcher path windows", node: <RobloxProgramCard /> }] : []),
                { id: "privateServerLink", label: "Private server link", description: "Your own private server. Needed by any action set to join it." },
            ],
        },
        {
            id: "monitoring",
            title: "Monitoring",
            subtitle: "Which servers, channels and users to listen to",
            entries: [
                { id: "monitoredGuilds", label: "Only monitor these servers", chipKind: "guild", description: "Leave empty to monitor all of your servers.", tooltip: "Adding even one server means every other server is silently ignored." },
                { id: "monitoredChannels", label: "Only monitor these channels", chipKind: "channel", description: "Leave empty to monitor every channel.", tooltip: "Adding even one channel means every other channel is silently ignored." },
                { id: "monitoredUsers", label: "Only from these users", chipKind: "user", description: "Leave empty for anyone." },
                { id: "ignoredGuilds", label: "Always ignore these servers", chipKind: "guild", description: "Triggers and folders can bypass this. Good for servers with no-sniper rules." },
                { id: "ignoredChannels", label: "Always ignore these channels", chipKind: "channel", description: "Triggers and folders can bypass this." },
                { id: "ignoredUsers", label: "Always ignore these users", chipKind: "user", description: "Triggers and folders can bypass this." },
            ],
        },
        {
            id: "reading",
            title: "Reading messages",
            subtitle: "How embeds and links are read",
            entries: [
                { id: "flattenEmbeds", label: "Read embeds", description: "Also match triggers against embed titles and descriptions. Needed for macro servers that post biomes inside embeds." },
                { id: "advancedEmbedFlattening", label: "Deep embed reading", description: "Also read embed fields and message component URLs when reading embeds.", tech: true },
                { id: "globalExcludeKeywords", label: "Ignore messages with these words", keywords: "exclude", description: "A message with any of these words matches no trigger. Not recommended unless you know exactly what you are doing: leave it empty. A trigger can skip this list with \"Bypass global excluded words\"." },
                { id: "globalExcludeStrict", label: "Match whole words only", description: "On: \"hunt\" only blocks the word \"hunt\". Off: it also blocks \"hunting\"." },
                { id: "deduplicateLinks", label: "Skip repeated links", description: "Ignore a link already seen in the last 10 minutes for the same trigger.", search: "duplicate duplicated deduplicate dedupe" },
                { id: "resolveAmbiguousLinks", label: "Use the first link when there are several", description: "A message with different link types, like a share link next to a private server link, is skipped by default. Turn this on to use the first one." },
                { key: "externalLinks", search: "interpret external links sites joinguard sol's stat tracker xe33hunt extra time challenge open links from other sites in your browser", node: <ExternalLinksSetting /> },
                { id: "interpretGlitchCoreLinks", label: "Accept Glitch Core links", description: "Some messages have no link, only a Get server link button. When a trigger matches one, the button is clicked for you and the link is used as soon as the bot sends it.", tooltip: "For safety, the button is clicked at most once every 15 seconds. You can turn this limit off in Other, with Remove Glitch Core click limits, but it is not recommended." },
                { id: "ignoreWebhookForwards", label: "Ignore snipe forwards", description: "Skip any message whose embed footer is \"solradar\", or whose last line ends with \"SolRadar\" (the mark of a card), so the plugin never reacts to its own webhooks.", tech: true },
                { id: "watchMessageEdits", label: "Check edited messages", description: "Experimental. Also check a message when it is edited, for people who post the link first and add the biome later.", tooltip: "Only edits made in the first minute count. An edit that keeps the same biome never makes a second snipe.", tech: true },
                { id: "editEndedKeywords", label: "Biome ended words", keywords: true, description: "An edit that contains one of these words is ignored, since people add them when the biome is over. Leave empty to check every edit.", tooltip: "Only used by \"Check edited messages\". Matches whole words and ignores case, so \"over\" matches \"(OVER)\" but not \"overcast\".", tech: true },
            ],
        },
        {
            id: "verification",
            title: "Link verification",
            subtitle: "Check that a server link is real",
            master: master("verification", verificationEnabled, v => { settings.store.linkVerification = v ? "before" : "disabled"; }),
            note: robloxToken
                ? <Note variant="warning">Your Roblox token is sensitive. Treat it like a password, never share it, and use an alt account when you can.</Note>
                : <Note variant="warning">Link verification needs your Roblox token. Add it on the plugin page in Vencord's plugin menu.</Note>,
            entries: [
                { id: "linkVerification", label: "Verification mode", description: "When to check that a server link is real." },
                { id: "allowedPlaceIds", label: "Allowed place IDs", description: "Comma-separated. Only links to these places are accepted. Leave empty to allow any place.", tech: true },
                { id: "onBadLink", label: "When a link is bad", description: "What to do when verification fails." },
            ],
        },
        {
            id: "biome",
            title: "Biome actions",
            subtitle: "What to do after a biome is detected",
            note: detectorEnabled
                ? <Note variant="warning">Biome detection is managed on the plugin page in Vencord's plugin menu. Changes there need a Discord restart.</Note>
                : <Note variant="warning">Biome detection is off, so these actions never run. Turn it on from the plugin page in Vencord's plugin menu, then restart Discord.</Note>,
            entries: [
                {
                    key: "onBiomeFalse",
                    search: "When the biome is fake The biome you joined does not match the announcement. Wait before acting",
                    node: <BiomeActionRule actionKey="onBiomeFalse" delayKey="biomeFalseActionTimeout" event="the biome is fake" tooltip="The biome you joined isn't the one announced. The server was probably fake." />,
                },
                {
                    key: "onBiomeEnd",
                    search: "When a biome ends A confirmed biome has ended. Wait before acting",
                    node: <BiomeActionRule actionKey="onBiomeEnd" delayKey="biomeEndActionTimeout" event="a biome ends" tooltip={"The biome you confirmed is over: it changed, you disconnected, or the log went quiet.\nIf you leave during a confirmed biome, this action runs instead of \"When you leave the game\"."} />,
                },
                {
                    key: "onBiomeTimeout",
                    search: "When detection times out No biome was detected in time. Wait before acting",
                    node: <BiomeActionRule actionKey="onBiomeTimeout" delayKey="biomeTimeoutActionTimeout" event="detection fails" tooltip="No biome showed up in the Roblox log in time, so the join couldn't be confirmed." />,
                },
                {
                    key: "onGameLeave",
                    search: "When you leave the game You left the server or closed Roblox after a snipe. Wait before acting",
                    node: <BiomeActionRule actionKey="onGameLeave" delayKey="gameLeaveActionTimeout" event="you leave the game" tooltip={"After a snipe joins: you left the server, closed Roblox, or the log went quiet.\nDuring a confirmed biome, \"When a biome ends\" runs instead, unless it is set to Nothing."} />,
                },
                ...(anyBiomeAction ? [
                    { id: "notifyDelayedActions" as const, label: "Notify before delayed actions", description: "Show a notification while an action waits, so you can cancel it. The wait still applies when it is off." },
                    { id: "notifyInstantActions" as const, label: "Notify on instant actions", description: "Show a notification when an action with no delay runs." },
                ] : []),
            ],
        },
        {
            id: "macro",
            title: "Stop my macro",
            subtitle: "Close your macro when a snipe happens",
            tooltip: "The macro is closed by its process name or window title, like ending it in Task Manager. This keeps it from reporting a fake biome to its server.",
            master: master("macro", sendKillProcessSignal, v => { settings.store.sendKillProcessSignal = v; }),
            entries: [
                {
                    id: "macroType", label: "Macro", description: "Which macro to stop.",
                    tooltip: "Presets are names known for each macro. If a preset finds nothing, you may have renamed the .exe or your version ships under another name. Pick Custom and confirm the name yourself.",
                },
                ...(macroType === "custom" ? [{
                    id: "killMatchBy" as const, label: "Find the macro by", description: "How your Custom macro is located.",
                    tooltip: "Use Process Name for regular .exe tools. Use Window Title for script macros (AutoHotkey) that share one interpreter process, so other scripts are not closed too. Window titles accept wildcards (*).",
                }] : []),
                macroType === "custom"
                    ? { key: "macroTarget", search: "macro process name window title", node: <MacroProcessNameEntry /> }
                    : { key: "macroCheck", search: "check processes", node: <CheckProcessesButton /> },
            ],
        },
        {
            id: "forwarding",
            title: "Forwarding",
            subtitle: "Send matches to a Discord webhook",
            master: master("forwarding", forwardingEnabled, v => { settings.store.forwardingEnabled = v; }),
            entries: [
                { id: "globalWebhookUrl", label: "Global webhook URL", description: "Used when a trigger forwards but has no webhook of its own." },
                { id: "censorWebhooks", label: "Censor webhooks", description: "Redact sender and channel info in forwarded messages." },
                { id: "forwardIgnoredGuilds", label: "Never forward from these servers", chipKind: "guild", description: "Messages from these servers are never forwarded." },
            ],
        },
        {
            id: "interface",
            title: "Interface",
            subtitle: "Privacy and menus",
            entries: [
                { id: "anonymizeEverything", label: "Anonymize snipes", description: "Hides who posted each snipe, where and when, so History is safe to screenshot.", tooltip: "Click a hidden bar to reveal that snipe." },
                ...(isDeveloper() ? [{
                    id: "anonymizeGuilds" as const, label: "Always anonymize these servers", chipKind: "guild" as const,
                    description: "Their snipes stay hidden even with Anonymize snipes off.",
                }] : []),
                { id: "hideInactiveIndicator", label: "Hide the inactive dot", description: "Hide the red dot on the menu button while auto-join is off." },
                { id: "useButtonsForOrderingTriggers", label: "Reorder triggers with buttons", description: "Use the ▲▼ buttons instead of drag and drop." },
                { id: "alwaysShowFolderCount", label: "Always show folder counts", description: "Show how many triggers are on next to each folder's name, not only on hover." },
                { id: "useTriggerTabContextMenu", label: "Trigger context menu", description: "Right-click a trigger for enable, edit, duplicate, export and remove. When off, right-click only toggles it." },
                { id: "shareCardsInChat", label: "Trigger cards in chat", description: "Show a card to import triggers shared in messages." },
                { id: "showTours", label: "Show guided tours", description: "Walk through a tab the first time you open it.", tooltip: "You can always replay a tour from the ? button at the top of this window." },
                { id: "showDefaultsNudge", label: "Show default trigger updates", description: "Let you know when default triggers are added or updated.", tooltip: "When off, check for new ones yourself in ⋯, Import default triggers." },
                { key: "historyBolt", search: "history timing number lightning bolt snipe sum reaction", node: <BoltSetting /> },
            ],
        },
        {
            id: "adb",
            title: "Emulator (ADB)",
            subtitle: "Close Roblox inside an Android emulator after joining",
            tech: true,
            master: master("adb", sendAdbSignal, v => { settings.store.sendAdbSignal = v; }),
            keepBodyVisible: adbUsedByAction,
            note: sendAdbSignal
                ? <Note>When a snipe triggers, the join link opens first, then a close signal goes through ADB (after the delay below, if set).</Note>
                : <Note variant="warning">The close signal is off, but an action uses Prepare ADB, so these settings still apply.</Note>,
            entries: [
                { id: "ldpAdbPath", label: "ADB path", description: "Full path to adb.exe." },
                { key: "adbSerial", search: "device serial adb devices", node: <AdbSerialEntry /> },
                { id: "ldpAdbPackageName", label: "Package name", description: "App to force-stop on the device. Default: com.roblox.client" },
                { id: "adbCloseDelayMs", label: "Close signal delay (ms)", description: "Wait before closing Roblox on the emulator, so the emulator does not compete with the join for CPU. 0 sends it right away.", tech: true },
                { id: "omitAdbErrorNotifications", label: "Silence ADB error notifications", description: "The error is still logged to the console.", tech: true },
            ],
        },
        {
            id: "inputAutomation" as const,
            title: "Input automation",
            subtitle: "After a snipe, gets you into the game and uses your potions",
            tech: true,
            master: master("inputAutomation", inputAutomationEnabled, v => { settings.store.inputAutomationEnabled = v; }),
            note:<Note variant="warning">This is an early prototype, so it's best left off unless you know what you're doing: while it's on, your mouse is moved and clicked for you.</Note>,
            entries: [
                {
                    key: "autoPop",
                    search: "input automation auto pop status ready when you come back mouse move key press input hook",
                    node: <StatusCard />,
                },
                ...groups,
            ] as Entry[],
        },
        {
            id: "other",
            title: "Other",
            subtitle: "Small extras",
            entries: [
                { id: "shouldCheckForUpdates", label: "Check for updates", description: "Look for a new version on startup.", tooltip: "Runs at most once a day and shows a notification when an update is available." },
                { id: "customNotificationSoundDelay", label: "Notification sound delay (ms)", description: "Delay before a trigger's custom sound plays.", tech: true },
                { key: "glitchCoreBypass", search: "remove glitch core click limits not recommended clicks every glitch core button with no limits", node: <GlitchCoreBypassSetting /> },
            ],
        },
    ];

    // --- Filtering ---

    const q = search.trim().toLowerCase();

    const entryMatches = (e: Entry): boolean => {
        if (isGroup(e)) return e.entries.some(entryMatches);
        if (isCustom(e)) return e.search.toLowerCase().includes(q);
        return `${e.label} ${e.description ?? ""} ${e.search ?? ""}`.toLowerCase().includes(q);
    };

    const filterEntry = (e: Entry): Entry => isGroup(e) ? { ...e, entries: e.entries.filter(entryMatches) } : e;

    const visibleBlocks = blocks
        .map(b => {
            if (!q || b.title.toLowerCase().includes(q)) return b;
            return { ...b, entries: b.entries.filter(entryMatches).map(filterEntry) };
        })
        .filter(b => !q || b.title.toLowerCase().includes(q) || b.entries.length > 0);

    const renderEntry = (e: Entry): React.ReactNode => isGroup(e)
        ? q ? <GroupInline key={e.key} group={e} /> : <GroupRow key={e.key} group={e} />
        : renderLeaf(e);

    return (
        <div style={{ display: "flex", flexDirection: "column", gap: 8, paddingBottom: 20 }}>

            <TextInput
                value={search}
                onChange={setSearch}
                placeholder="Search settings…"
            />

            {!q && <Overview onFix={handleFix} />}

            {visibleBlocks.map(b => (
                <TourAnchor key={b.id} id={`settings.block.${b.id}`}>
                <Block
                    key={b.id}
                    title={b.title}
                    subtitle={b.subtitle}
                    tooltip={b.tooltip}
                    tech={b.tech}
                    master={b.master}
                    keepBodyVisible={b.keepBodyVisible}
                    open={!!q || openBlocks[b.id]}
                    onToggle={() => setOpen(b.id, !openBlocks[b.id])}
                >
                    {b.note}
                    {b.entries.map(renderEntry)}
                </Block>
                </TourAnchor>
            ))}

            {visibleBlocks.length === 0 && (
                <Note>No settings found for "{search}".</Note>
            )}

            {!q && <DebugReport />}

        </div>
    );
}
