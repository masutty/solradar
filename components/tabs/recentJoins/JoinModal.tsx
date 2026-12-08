/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import "./history.css";
import "../../ui/choice.css";
import "../../ui/modal.css";

import { Button } from "@components/Button";
import { CopyIcon, DeleteIcon } from "@components/Icons";
import { copyToClipboard } from "@utils/clipboard";
import { NavigationRouter, React, showToast, Tooltip } from "@webpack/common";

import { isExternalUri } from "../../../services/externalLinks";
import { joinUri } from "../../../services/RobloxService";
import { useAutomation } from "../../../stores/AutomationStore";
import { useRunHistory } from "../../../stores/RunHistoryStore";
import { SnipeEntry, SnipeLogEntry, SnipeStore, useSnipeEntry } from "../../../stores/SnipeStore";
import { useTourAction } from "../../../stores/TourStore";
import { SnipeTag } from "../../../types";
import { openPlanEditor } from "../../automation/PlanEditorModal";
import { openRunDetail, OutcomeChip, planOfRun } from "../../automation/RunDetailModal";
import { TourAnchor, tourAnchor } from "../../tour/TourAnchor";
import { closeAllModals, ModalCloseButton, ModalContent, ModalFooter, ModalHeader, ModalProps, ModalRoot, openModal } from "../../ui/LegacyModal";
import { Bar, Redactable, Redaction, useRedaction } from "../../ui/Redactable";
import { COLORS, sectionTitle } from "../../ui/styles";
import { FallbackImage, formatClock, getSnipeStatus } from "./components";
import { RawView, StoryView } from "./SnipeTimeline";
import { TimingSection } from "./TimingSection";

// --- Helpers ---

// Marking a verdict replaces only these tags, so real and bait never coexist.
const BIOME_VERDICT_TAGS: SnipeTag[] = [
    "biome-verified-real",
    "biome-verified-bait",
    "biome-verified-timeout",
    "biome-not-verified",
];

function typeLabel(type: string): string {
    const words = type.toLowerCase().replace(/_/g, " ");
    return words.charAt(0).toUpperCase() + words.slice(1);
}

function timeAgo(ts: number): string {
    const minutes = Math.floor((Date.now() - ts) / 60_000);
    if (minutes < 1) return "just now";
    if (minutes < 60) return `${minutes}m ago`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours}h ago`;
    return `${Math.floor(hours / 24)}d ago`;
}

function logToText(log: SnipeLogEntry[]): string {
    return log.map(l => `${formatClock(l.timestamp, true)} ${l.level.toUpperCase()} ${l.message}`).join("\n");
}

const card: React.CSSProperties = { borderRadius: 8, background: "var(--background-mod-subtle)" };

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** How the join ran: join mode and launch method, whether Roblox was open, and Discord's state. */
function joinContextRows(entry: SnipeEntry): [string, string][] {
    const m = entry.metrics;
    if (!m?.launchedAt) return [];
    const external = isExternalUri(entry.joinUri);
    const launch = external ? "Browser launch"
        : m.launchMethod ? `${capitalize(m.launchMethod)} launch${m.launchFallback ? " (direct failed)" : ""}` : "Unknown launch";
    const mode = m.joinMode ? capitalize(m.joinMode) : "Unknown mode";
    const roblox = entry.robloxTimeline ? (entry.robloxTimeline.mode === "warm" ? "Already open" : "Started from closed") : "Unknown";
    const discord = m.discordFocused == null ? "Unknown" : m.discordFocused ? "Focused" : "In the background";
    // Keep the version folder: after a Roblox update it shows whether the new exe was used
    const exe = m.launchExe?.split(/[\\/]/).slice(-2).join("\\");
    return [["Join", `${mode} · ${launch}`], ...(exe ? [["Ran", exe] as [string, string]] : []), ...(external ? [] : [["Roblox", roblox] as [string, string]]), ["Discord", discord]];
}

// --- Sections ---

function BiomeVerdict({ entry }: { entry: SnipeEntry; }) {
    // Timed out is there to undo a misclick: it puts back the result the check gave
    const mark = (tag: SnipeTag) => {
        SnipeStore.update(entry.id, { tags: [...entry.tags.filter(t => !BIOME_VERDICT_TAGS.includes(t)), tag] }, { replaceTags: true });
    };

    const option = (tag: SnipeTag, label: string, color: string) => {
        const active = entry.tags.includes(tag);
        return (
            <button
                type="button"
                className="vc-sora-seg"
                aria-pressed={active}
                onClick={() => mark(tag)}
                style={{
                    border: "none",
                    borderRadius: 4,
                    padding: "3px 10px",
                    fontSize: 12,
                    fontWeight: 600,
                    cursor: "pointer",
                    ...(active && { color, background: `color-mix(in srgb, ${color} 22%, transparent)` }),
                }}
            >
                {label}
            </button>
        );
    };

    return (
        <div style={{ ...card, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, padding: "8px 10px" }}>
            <span style={{ fontSize: 13, color: COLORS.label }}>Was this biome real?</span>
            <div style={{ display: "flex", gap: 2, padding: 2, borderRadius: 6, background: "var(--background-mod-strong)" }}>
                {option("biome-verified-real", "✓ Real", COLORS.positive)}
                {option("biome-verified-bait", "✕ Fake", COLORS.danger)}
                {option("biome-verified-timeout", "Timed out", COLORS.warning)}
            </div>
        </div>
    );
}

function Details({ entry, redaction }: { entry: SnipeEntry; redaction: Redaction; }) {
    const rows: [string, React.ReactNode][] = [
        ...(entry.authorName ? [["Posted by", (
            <Redactable key="a" redaction={redaction} bars={<><Bar width={16} round /><Bar width={86} /></>}>
                <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                    <FallbackImage src={entry.authorAvatarUrl} style={{ width: 16, height: 16, borderRadius: "50%" }} />
                    {entry.authorName}
                </span>
            </Redactable>
        )] as [string, React.ReactNode]] : []),
        ...(entry.channelName ? [["Channel", <Redactable key="c" redaction={redaction} bars={<Bar width={64} />}>#{entry.channelName}</Redactable>] as [string, React.ReactNode]] : []),
        ...(entry.guildName ? [["Server", <Redactable key="s" redaction={redaction} bars={<Bar width={104} />}>{entry.guildName}</Redactable>] as [string, React.ReactNode]] : []),
        ["Type", typeLabel(entry.triggerType)],
        ["Priority", entry.triggerPriority],
        ...joinContextRows(entry),
        ["Snipe ID", `#${entry.id}`],
    ];

    return (
        <div style={{ ...card, padding: "2px 12px" }}>
            {rows.map(([label, value], i) => (
                <div
                    key={label}
                    style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: 12,
                        padding: "7px 0",
                        fontSize: 13,
                        borderTop: i === 0 ? "none" : "1px solid var(--background-mod-subtle)",
                    }}
                >
                    <span style={{ color: COLORS.muted, flexShrink: 0 }}>{label}</span>
                    <span style={{ color: COLORS.label, fontWeight: 500, textAlign: "right", minWidth: 0, overflowWrap: "anywhere" }}>{value}</span>
                </div>
            ))}
        </div>
    );
}

const NOT_STARTED = /^Routine: not started, (.+)$/;

const linkButton: React.CSSProperties = { border: 0, padding: 0, background: "none", font: "inherit", fontSize: 13, fontWeight: 500, color: "var(--text-link)", cursor: "pointer" };

// The routine this snipe started, or why it did not start one
function RoutineCard({ entry }: { entry: SnipeEntry; }) {
    const runs = useRunHistory();
    const { plans } = useAutomation();
    const run = runs.filter(r => r.snipeId === entry.id).at(-1);
    const refused = run ? null : entry.log.map(l => NOT_STARTED.exec(l.message)?.[1]).filter(Boolean).at(-1);
    if (!run && !refused) return null;

    const plan = run && planOfRun(run, plans);
    return (
        <>
            <p style={{ ...sectionTitle, marginTop: 12 }}>Routine</p>
            <div style={{ ...card, padding: "10px 12px", display: "flex", flexDirection: "column", gap: 6 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    {run && <span style={{ fontSize: 14, fontWeight: 600, color: COLORS.text }}>{run.routineName}</span>}
                    {run ? <OutcomeChip run={run} /> : <span style={{ fontSize: 13, fontWeight: 600, color: COLORS.warning }}>Not started</span>}
                </div>
                {refused && <span style={{ fontSize: 13, color: COLORS.muted }}>{refused}</span>}
                {run && (
                    <div style={{ display: "flex", gap: 16 }}>
                        {plan && <button type="button" style={linkButton} onClick={() => openPlanEditor(plan)}>Open routine</button>}
                        <button type="button" style={linkButton} onClick={() => openRunDetail(run.id)}>Run details</button>
                    </div>
                )}
            </div>
        </>
    );
}

type View = "timeline" | "raw";
const VIEWS: [View, string][] = [["timeline", "Timeline"], ["raw", "Raw"]];

function MessageQuote({ entry }: { entry: SnipeEntry; }) {
    if (!entry.processedMessageText) return null;
    return (
        <div style={{ display: "flex", gap: 8, marginTop: 6, padding: "8px 10px", borderRadius: 8, background: "var(--background-mod-subtle)", fontWeight: 400 }}>
            <FallbackImage src={entry.authorAvatarUrl} style={{ width: 20, height: 20, borderRadius: "50%", flexShrink: 0, marginTop: 1 }} />
            <div style={{ minWidth: 0 }}>
                {entry.authorName && <div style={{ fontSize: 12, fontWeight: 600, color: COLORS.label }}>{entry.authorName}</div>}
                <div style={{ fontSize: 13, color: COLORS.text, overflowWrap: "anywhere", whiteSpace: "pre-wrap" }}>{entry.processedMessageText}</div>
            </div>
        </div>
    );
}

function ViewSwitch({ view, onChange }: { view: View; onChange: (v: View) => void; }) {
    return (
        <div style={{ display: "flex", gap: 2, padding: 2, borderRadius: 6, background: "var(--background-mod-strong)" }}>
            {VIEWS.map(([v, label]) => (
                <button
                    key={v}
                    type="button"
                    className="vc-sora-seg"
                    aria-pressed={view === v}
                    onClick={() => onChange(v)}
                    style={{
                        border: "none",
                        borderRadius: 4,
                        padding: "3px 10px",
                        fontSize: 12,
                        fontWeight: 500,
                        cursor: "pointer",
                        ...(view === v && { color: COLORS.text, background: "var(--background-mod-normal)" }),
                    }}
                >
                    {label}
                </button>
            ))}
        </div>
    );
}

// --- Modal ---

function JoinModal({ entry: initialEntry, modalProps }: {
    entry: SnipeEntry;
    modalProps: ModalProps;
}) {
    const entry = useSnipeEntry(initialEntry.id) ?? initialEntry;
    const redaction = useRedaction(entry.guildId);
    const [view, setView] = React.useState<View>("timeline");
    useTourAction("details.setView", (v: View) => setView(v));
    const status = getSnipeStatus(entry);
    const isBiomeEntry = entry.tags.some(t => t.startsWith("biome-"));

    const jumpToMessage = () => {
        if (!entry.messageJumpUrl) return;
        try {
            NavigationRouter.transitionTo(new URL(entry.messageJumpUrl).pathname);
            closeAllModals();
        } catch {
            showToast({ text: "Failed to navigate to message.", variant: "critical" });
        }
    };

    const joinServer = () => {
        if (!entry.joinUri) return showToast({ text: "No join link detected.", variant: "critical" });
        try {
            joinUri(entry.joinUri);
            closeAllModals();
        } catch {
            showToast({ text: "Failed to join server.", variant: "critical" });
        }
    };

    const copyLog = () => {
        copyToClipboard(logToText(entry.log));
        showToast({ text: "Log copied!", variant: "success" });
    };

    return (
        <ModalRoot {...modalProps}>
            <ModalHeader className="vc-sora-modal-header vc-sora-modal-header-tall">
                <div {...tourAnchor("details.header")} style={{ display: "flex", alignItems: "center", gap: 12, flex: 1, minWidth: 0 }}>
                    <FallbackImage src={entry.iconUrl} style={{ width: 48, height: 48, borderRadius: 8, objectFit: "cover", flexShrink: 0 }} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                            <span style={{ fontSize: 17, fontWeight: 700, color: COLORS.text }}>{entry.triggerName}</span>
                            <span style={{ fontSize: 12, fontWeight: 600, padding: "2px 8px", borderRadius: 999, color: status.color, background: `color-mix(in srgb, ${status.color} 14%, transparent)` }}>
                                {status.label}
                            </span>
                        </div>
                        <div style={{ fontSize: 12.5, color: COLORS.muted, marginTop: 2 }}>
                            <Redactable redaction={redaction} bars={<><Bar width={46} /><Bar width={110} /></>}>
                                {timeAgo(entry.timestamp)} · {new Date(entry.timestamp).toLocaleString()}
                            </Redactable>
                        </div>
                    </div>
                    <ModalCloseButton onClick={modalProps.onClose} />
                </div>
            </ModalHeader>

            <ModalContent>
                <div style={{ display: "flex", flexDirection: "column", gap: 10, padding: "12px 0 16px" }}>
                    <TimingSection entry={entry} redaction={redaction} />

                    {isBiomeEntry && <TourAnchor id="details.verdict"><BiomeVerdict entry={entry} /></TourAnchor>}

                    <p style={sectionTitle}>Details</p>
                    <Details entry={entry} redaction={redaction} />

                    <RoutineCard entry={entry} />

                    <TourAnchor id="details.timeline">
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, marginTop: 12 }}>
                        <span style={{ ...sectionTitle, margin: 0 }}>What happened</span>
                        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                            <ViewSwitch view={view} onChange={setView} />
                            <Tooltip text="Copy the full log">
                                {props => (
                                    <button
                                        {...props}
                                        type="button"
                                        onClick={copyLog}
                                        aria-label="Copy the full log"
                                        className="vc-sora-history-iconbtn"
                                    >
                                        <CopyIcon width={14} height={14} />
                                    </button>
                                )}
                            </Tooltip>
                        </div>
                    </div>
                    {/* Not wrapped once revealed, so a click inside the log doesn't hide it again */}
                    {redaction.hidden
                        ? <Redactable redaction={redaction} column bars={<><Bar width={260} /><Bar width={190} /><Bar width={230} /><Bar width={150} /></>}>{null}</Redactable>
                        : view === "timeline" ? <StoryView entry={entry} quote={<MessageQuote entry={entry} />} />
                            : <RawView entry={entry} />}
                    </TourAnchor>
                </div>
            </ModalContent>

            <ModalFooter className="vc-sora-modal-footer">
                <div {...tourAnchor("details.footer")} style={{ display: "flex", alignItems: "center", gap: 6, width: "100%" }}>
                    <Tooltip text="Remove from history">
                        {props => (
                            <Button
                                {...props}
                                size="small"
                                variant="dangerSecondary"
                                aria-label="Remove from history"
                                onClick={() => { SnipeStore.delete(entry.id); modalProps.onClose(); }}
                            >
                                <DeleteIcon width={16} height={16} />
                            </Button>
                        )}
                    </Tooltip>
                    <span style={{ flex: 1 }} />
                    {entry.messageJumpUrl && <Button size="small" variant="secondary" onClick={jumpToMessage}>Go to message</Button>}
                    {entry.link && (
                        <Button size="small" variant="secondary" onClick={() => { copyToClipboard(entry.link!); showToast({ text: "Copied!", variant: "success" }); }}>
                            Copy link
                        </Button>
                    )}
                    {entry.joinUri && <Button size="small" variant="primary" onClick={joinServer}>Join</Button>}
                </div>
            </ModalFooter>
        </ModalRoot>
    );
}

// --- Entrypoint ---

export function openJoinModal(entry: SnipeEntry): string {
    return openModal(p => <JoinModal entry={entry} modalProps={p} />);
}
