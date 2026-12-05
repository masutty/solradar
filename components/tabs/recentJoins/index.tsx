/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import "./history.css";

import { DeleteIcon, StarFilled } from "@components/Icons";
import { Paragraph } from "@components/Paragraph";
import { Alerts, ContextMenuApi, Menu, React, ScrollerThin, Tooltip, useState } from "@webpack/common";

import { isExternalUri } from "../../../services/externalLinks";
import { BOLT_PRESETS, boltSum, JOIN_STEPS, sameSteps } from "../../../services/JoinTimeline";
import { settings } from "../../../settings";
import { SnipeEntry, SnipeStore, useSnipeHistory } from "../../../stores/SnipeStore";
import { useTourAction } from "../../../stores/TourStore";
import { JoinFilter, UIState } from "../../../stores/UIStateStore";
import { formatElapsedTime } from "../../../utils";
import { GlitchCoreBanner } from "../../GlitchCoreBanner";
import { JoinLockBanner } from "../../JoinLockBanner";
import { PendingActionBanner } from "../../PendingActionBanner";
import { RoutineBanner } from "../../RoutineBanner";
import { tourAnchor } from "../../tour/TourAnchor";
import { useAutoTour } from "../../tour/useAutoTour";
import { DeleteButton } from "../../ui/buttons/DeleteButton";
import { QuerySearchInput, splitQuery } from "../../ui/QuerySearchInput";
import { Bar, Redactable, useRedaction } from "../../ui/Redactable";
import { COLORS } from "../../ui/styles";
import { useShiftHeld } from "../../ui/useShiftHeld";
import { FallbackImage, formatClock, getSnipeStatus } from "./components";
import { openJoinModal } from "./JoinModal";
import { openSnipeContextMenu } from "./SnipeContextMenu";
import { formatSecs, OutcomeGlyph } from "./SnipeTimeline";
import { outcomeIcon, phaseSpans } from "./steps";

// --- Filters ---

type Filter = JoinFilter;

const FILTERS: { tag: Filter; label: string; color?: string; }[] = [
    { tag: "all", label: "All" },
    { tag: "favorites", label: "Favorites", color: COLORS.warning },
    { tag: "biome-verified-real", label: "Real", color: COLORS.positive },
    { tag: "biome-verified-bait", label: "Bait", color: COLORS.danger },
    { tag: "biome-verified-timeout", label: "Timed out", color: COLORS.warning },
    { tag: "link-verified-unsafe", label: "Unsafe link", color: COLORS.danger },
    { tag: "failed", label: "Failed", color: COLORS.danger },
];

const MAX_STAGGER_MS = 300;

function matchesFilter(entry: SnipeEntry, filter: Filter): boolean {
    if (filter === "all") return true;
    if (filter === "favorites") return !!entry.favorite;
    return entry.tags.includes(filter);
}

type Field = "trigger" | "channel" | "author" | "guild";

const FIELD_KEYS: Record<string, Field> = { trigger: "trigger", channel: "channel", author: "author", from: "author", server: "guild", guild: "guild" };
const FIELD_LABELS: Record<Field, string> = { trigger: "from a trigger", channel: "in a channel", author: "from an author", guild: "in a server" };

interface Term { negated: boolean; field?: Field; value: string; }

// `key:value`, `key:"two words"`, `!key:value` or `!word`
function parseTerm(word: string): Term | null {
    const negated = word.startsWith("!");
    const body = negated ? word.slice(1) : word;
    const m = /^(\w+):(.*)$/.exec(body);
    const field = m && FIELD_KEYS[m[1].toLowerCase()];
    if (field) {
        const value = m[2].replace(/^"/, "").replace(/"$/, "").trim().toLowerCase();
        return value ? { negated, field, value } : null;
    }
    return negated && body ? { negated, value: body.toLowerCase() } : null;
}

function describeTerm(word: string): string | undefined {
    const t = parseTerm(word);
    if (!t) return;
    if (!t.field) return `Hide snipes that mention "${t.value}" in the trigger, author, channel or server`;
    return `${t.negated ? "Hide snipes" : "Only snipes"} ${FIELD_LABELS[t.field]} whose name contains "${t.value}"`;
}

function parseSearch(raw: string) {
    const include: string[] = [];
    const terms: Term[] = [];
    splitQuery(raw).forEach((word, i) => {
        if (i % 2 === 0) return;
        const term = parseTerm(word);
        if (term) terms.push(term);
        else include.push(word.toLowerCase());
    });
    return { include: include.join(" "), terms };
}

function countFor(entries: SnipeEntry[], tag: Filter): number {
    return entries.filter(e => matchesFilter(e, tag)).length;
}

function dayKey(ts: number): number {
    return new Date(ts).setHours(0, 0, 0, 0);
}

function dayLabel(ts: number): string {
    const days = Math.floor((dayKey(Date.now()) - dayKey(ts)) / 86_400_000);
    if (days <= 0) return "Today";
    if (days === 1) return "Yesterday";
    return new Date(ts).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
}

const PAGE_SIZE = 60;

type Haystack = Record<Field | "all", string>;

const haystacks = new WeakMap<SnipeEntry, Haystack>();
function haystackOf(e: SnipeEntry): Haystack {
    let h = haystacks.get(e);
    if (!h) {
        h = {
            all: [e.triggerName, e.authorName, e.channelName, e.guildName].join("\n").toLowerCase(),
            trigger: (e.triggerName ?? "").toLowerCase(),
            channel: (e.channelName ?? "").toLowerCase(),
            author: (e.authorName ?? "").toLowerCase(),
            guild: (e.guildName ?? "").toLowerCase(),
        };
        haystacks.set(e, h);
    }
    return h;
}

function timeAgo(ts: number): string {
    const minutes = Math.floor((Date.now() - ts) / 60_000);
    if (minutes < 1) return "just now";
    if (minutes < 60) return `${minutes}m ago`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours}h ago`;
    return `${Math.floor(hours / 24)}d ago`;
}

function fullDateTime(ts: number): string {
    return new Date(ts).toLocaleString(undefined, { dateStyle: "full", timeStyle: "medium" });
}

// --- Icons ---

function FilterIcon() {
    return (
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
            <path d="M4 6h16M7 12h10M10 18h4" />
        </svg>
    );
}

function MoreIcon() {
    return (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <circle cx="5" cy="12" r="2" />
            <circle cx="12" cy="12" r="2" />
            <circle cx="19" cy="12" r="2" />
        </svg>
    );
}

// --- Menus ---

function confirmClearHistory() {
    Alerts.show({
        title: "Clear snipe history?",
        body: <Paragraph>This deletes every snipe in Snipe History, except favorites, and resets the stats. It can't be undone.</Paragraph>,
        confirmText: "Clear history",
        cancelText: "Cancel",
        onConfirm: () => SnipeStore.clear(),
    });
}

function openFilterMenu(e: React.MouseEvent, entries: SnipeEntry[], current: Filter, onChange: (f: Filter) => void) {
    // The menu is placed once and does not redraw after a pick, so it closes on a pick or a resize
    // instead of showing a stale selection or floating in the wrong spot
    const onResize = () => ContextMenuApi.closeContextMenu();
    window.addEventListener("resize", onResize);

    ContextMenuApi.openContextMenu(e, () => (
        <Menu.Menu
            navId="vc-sora-history-filter"
            onClose={() => { window.removeEventListener("resize", onResize); ContextMenuApi.closeContextMenu(); }}
            aria-label="Filter snipes"
        >
            {FILTERS.map(f => (
                <Menu.MenuRadioItem
                    key={f.tag}
                    id={`vc-sora-history-filter-${f.tag}`}
                    group="vc-sora-history-filter"
                    label={`${f.label} (${countFor(entries, f.tag)})`}
                    checked={current === f.tag}
                    action={() => { onChange(f.tag); ContextMenuApi.closeContextMenu(); }}
                />
            ))}
        </Menu.Menu>
    ));
}

function openMoreMenu(e: React.MouseEvent, hasEntries: boolean) {
    ContextMenuApi.openContextMenu(e, () => (
        <Menu.Menu navId="vc-sora-history-more" onClose={ContextMenuApi.closeContextMenu} aria-label="Snipe history options">
            <Menu.MenuItem
                id="vc-sora-history-clear"
                label="Clear history"
                color="danger"
                disabled={!hasEntries}
                leadingAccessory={{ type: "icon", icon: DeleteIcon }}
                action={confirmClearHistory}
            />
        </Menu.Menu>
    ));
}

// --- Card ---

function SnipeCard({ entry, index, shiftHeld }: { entry: SnipeEntry; index: number; shiftHeld: boolean; }) {
    const { anonymizeEverything, historyBoltSteps } = settings.use(["anonymizeEverything", "historyBoltSteps"]);
    const redaction = useRedaction(entry.guildId);
    const showBolt = !!entry.metrics && historyBoltSteps.length > 0;
    const boltMs = showBolt ? boltSum(entry, historyBoltSteps) : null;
    const boltPreset = BOLT_PRESETS.find(p => sameSteps(p.steps, historyBoltSteps));
    const boltTip = isExternalUri(entry.joinUri)
        ? "Reaction time: from the message until the link opened"
        : boltPreset
            ? `${boltPreset.label}: ${boltPreset.tip}`
            : `Sum of ${historyBoltSteps.filter(k => k in JOIN_STEPS).map(k => JOIN_STEPS[k as keyof typeof JOIN_STEPS].name).join(", ")}. Change it in Settings, under Interface.`;
    const status = getSnipeStatus(entry);
    const isReal = entry.tags.includes("biome-verified-real");

    // Each field shortens on its own, with the full value in a tooltip
    const field = (className: string, tip: string, content: React.ReactNode) => (
        <Tooltip text={tip}>
            {props => (
                <span {...props} className={`vc-sora-history-field ${className}`}>
                    {content}
                </span>
            )}
        </Tooltip>
    );
    const sep = <span className="vc-sora-history-sep">·</span>;

    // Anonymized history has no day headings, so a revealed time has to carry its date
    const time = anonymizeEverything
        ? `${new Date(entry.timestamp).toLocaleDateString()} ${formatClock(entry.timestamp)} (${timeAgo(entry.timestamp)})`
        : formatClock(entry.timestamp);

    return (
        <div
            {...tourAnchor(index === 0 ? "history.firstCard" : undefined)}
            className={`vc-sora-history-card${status.quiet ? " quiet" : ""}`}
            style={{ "--sora-s": status.color, animationDelay: `${Math.min(index * 30, MAX_STAGGER_MS)}ms` } as React.CSSProperties}
            onClick={() => openJoinModal(entry)}
            onContextMenu={e => { e.preventDefault(); openSnipeContextMenu(e, entry); }}
        >
            {shiftHeld && <DeleteButton visible hint="Remove from history" onClick={() => SnipeStore.delete(entry.id)} />}
            <div className="vc-sora-history-icon">
                <FallbackImage src={entry.iconUrl} style={{ width: 40, height: 40, borderRadius: 8, objectFit: "cover" }} />
                <Tooltip text={status.label}>
                    {props => (
                        <span {...props} className="vc-sora-history-badge">
                            <OutcomeGlyph icon={outcomeIcon(entry)} size={10} />
                        </span>
                    )}
                </Tooltip>
            </div>

            <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", justifyContent: "center", gap: 1 }}>
                <div className="vc-sora-history-head">
                    <span className="vc-sora-history-title">
                        {entry.favorite && (
                            <Tooltip text="Favorite. Kept when you clear the history.">
                                {props => <span {...props} className="vc-sora-history-fav"><StarFilled width={13} height={13} /></span>}
                            </Tooltip>
                        )}
                        {entry.triggerName}
                    </span>
                    <Redactable redaction={redaction} bars={<Bar width={36} jitter={2} />}>
                        <Tooltip text={`${fullDateTime(entry.timestamp)} · ${timeAgo(entry.timestamp)}`}>
                            {props => <span {...props} className="vc-sora-history-clock">{time}</span>}
                        </Tooltip>
                    </Redactable>
                </div>
                <div className="vc-sora-history-line">
                    <Redactable
                        redaction={redaction}
                        bars={<>
                            {entry.authorName && <Bar width={84} jitter={4} />}
                            {entry.channelName && <Bar width={64} jitter={4} />}
                            {entry.guildName && <Bar width={96} jitter={4} />}
                        </>}
                    >
                    {entry.authorName && <>
                        {field("author", `Posted by ${entry.authorName}`, (
                            <span style={{ display: "inline-flex", alignItems: "center", gap: 5, maxWidth: "100%" }}>
                                <FallbackImage src={entry.authorAvatarUrl} style={{ width: 16, height: 16, borderRadius: "50%", flexShrink: 0 }} />
                                <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{entry.authorName}</span>
                            </span>
                        ))}
                        {(entry.channelName || entry.guildName) && sep}
                    </>}
                    {entry.channelName && <>
                        {field("channel", `#${entry.channelName}`, `#${entry.channelName}`)}
                        {entry.guildName && sep}
                    </>}
                    {entry.guildName && field("server", entry.guildName, entry.guildName)}
                    </Redactable>
                </div>
            </div>

            <div className="vc-sora-history-side">
                {(showBolt || (isReal && entry.biomeDurationMs != null)) && (
                    <span className="vc-sora-history-stats">
                        {showBolt && (
                            <Tooltip text={boltTip}>
                                {props => <span {...props}>⚡ {boltMs === null ? "-" : formatSecs(boltMs)}</span>}
                            </Tooltip>
                        )}
                        {isReal && entry.biomeDurationMs != null && (
                            <Redactable redaction={redaction} bars={<>🌿 <Bar width={34} jitter={2} /></>}>
                                <Tooltip text="How long the real biome lasted">
                                    {props => <span {...props}>🌿 {formatElapsedTime(entry.biomeDurationMs!)}</span>}
                                </Tooltip>
                            </Redactable>
                        )}
                    </span>
                )}
            </div>
        </div>
    );
}

// --- RecentJoinsTab ---

export function RecentJoinsTab() {
    const entries = useSnipeHistory();
    const saved = UIState.get("recentJoins");
    const shiftHeld = useShiftHeld();
    const { anonymizeEverything } = settings.use(["anonymizeEverything"]);
    const [search, setSearch] = useState(saved.search);
    const [filter, setFilter] = useState<Filter>(saved.tagFilter);

    // Filtering and saving wait for a pause in typing, so each keystroke only repaints the input
    const [query, setQuery] = useState(search);
    React.useEffect(() => {
        const t = setTimeout(() => {
            setQuery(search);
            UIState.set("recentJoins", { search });
        }, 200);
        return () => clearTimeout(t);
    }, [search]);

    const handleFilter = (f: Filter) => {
        setFilter(f);
        UIState.set("recentJoins", { tagFilter: f });
    };

    const filtered = React.useMemo(() => {
        const { include, terms } = parseSearch(query);
        return entries.filter(e => {
            if (!matchesFilter(e, filter)) return false;
            if (!include && terms.length === 0) return true;
            const h = haystackOf(e);
            return (!include || h.all.includes(include))
                && terms.every(t => (t.field ? h[t.field] : h.all).includes(t.value) !== t.negated);
        });
    }, [entries, filter, query]);

    const [limit, setLimit] = useState(PAGE_SIZE);
    React.useEffect(() => setLimit(PAGE_SIZE), [filtered]);
    const visible = React.useMemo(() => filtered.slice(0, limit), [filtered, limit]);

    const sentinelRef = React.useRef<HTMLDivElement>(null);
    React.useEffect(() => {
        const el = sentinelRef.current;
        if (!el) return;
        const io = new IntersectionObserver(([hit]) => { if (hit.isIntersecting) setLimit(l => l + PAGE_SIZE); }, { rootMargin: "400px" });
        io.observe(el);
        return () => io.disconnect();
    }, [visible.length, filtered]);

    useAutoTour("recentJoins");
    // The tour opens the newest snipe that joined, so its timing views have something to show
    const demoSnipe = () => filtered.find(e => phaseSpans(e).length) ?? filtered[0] ?? entries[0];
    useTourAction("history.demoSnipe", demoSnipe);
    useTourAction("history.openDemoSnipe", () => {
        const entry = demoSnipe();
        return entry ? openJoinModal(entry) : undefined;
    });

    const activeFilter = FILTERS.find(f => f.tag === filter) ?? FILTERS[0];

    // Group consecutive entries (newest first) under a day heading
    let lastDay = 0;
    const dayCounts = React.useMemo(() => {
        const m = new Map<number, number>();
        filtered.forEach(e => { const d = dayKey(e.timestamp); m.set(d, (m.get(d) ?? 0) + 1); });
        return m;
    }, [filtered]);

    return (
        <div style={{ display: "flex", flexDirection: "column", height: "100%", gap: 8 }}>
            <div style={{ display: "flex", flexDirection: "column", gap: 8, flexShrink: 0 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                        <QuerySearchInput
                            value={search}
                            onChange={setSearch}
                            placeholder="Search snipes by trigger, author, channel..."
                            describe={describeTerm}
                            isNegation={w => !!parseTerm(w)?.negated}
                        />
                    </div>
                    <Tooltip text="Filter by result">
                        {props => (
                            <button
                                {...props}
                                {...tourAnchor("history.filter")}
                                type="button"
                                className={`vc-sora-history-sbtn${filter !== "all" ? " active" : ""}`}
                                style={{ "--sora-c": activeFilter.color ?? COLORS.brand } as React.CSSProperties}
                                onClick={e => openFilterMenu(e, entries, filter, handleFilter)}
                            >
                                <FilterIcon />
                                {activeFilter.label}
                                {filter !== "all" && <span style={{ fontSize: 11, opacity: 0.8 }}>{filtered.length}</span>}
                            </button>
                        )}
                    </Tooltip>
                    <Tooltip text="More options">
                        {props => (
                            <button
                                {...props}
                                type="button"
                                className="vc-sora-history-sbtn"
                                style={{ padding: "0 7px" }}
                                aria-label="More options"
                                onClick={e => openMoreMenu(e, entries.length > 0)}
                            >
                                <MoreIcon />
                            </button>
                        )}
                    </Tooltip>
                </div>
                <PendingActionBanner />
                <JoinLockBanner />
                <GlitchCoreBanner />
                <RoutineBanner />
            </div>

            <ScrollerThin style={{ flex: 1, paddingRight: 8 }}>
                {filtered.length === 0 ? (
                    <div {...tourAnchor(entries.length === 0 ? "history.empty" : undefined)} style={{ textAlign: "center", marginTop: 40 }}>
                        <Paragraph size="sm">
                            {entries.length === 0
                                ? "No snipes yet. Links you snipe will show up here."
                                : "No snipes match your search or filter."}
                        </Paragraph>
                    </div>
                ) : (
                    <div style={{ paddingBottom: 12 }}>
                        {visible.map((entry, i) => {
                            const day = dayKey(entry.timestamp);
                            const count = dayCounts.get(day) ?? 0;
                            // Anonymized history is one flat list: headings and their counts would date each snipe
                            const heading = !anonymizeEverything && day !== lastDay
                                ? <div className="vc-sora-history-day">{dayLabel(entry.timestamp)}<span className="vc-sora-history-day-count">{count} {count === 1 ? "snipe" : "snipes"}</span></div>
                                : null;
                            lastDay = day;
                            return (
                                <React.Fragment key={entry.id}>
                                    {heading}
                                    <SnipeCard entry={entry} index={i} shiftHeld={shiftHeld} />
                                </React.Fragment>
                            );
                        })}
                        {visible.length < filtered.length && <div ref={sentinelRef} style={{ height: 1 }} />}
                    </div>
                )}
            </ScrollerThin>
        </div>
    );
}
