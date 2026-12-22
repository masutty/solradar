/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import "./updates.css";

import { Button } from "@components/Button";
import { Paragraph } from "@components/Paragraph";
import { openUserProfile } from "@utils/discord";
import { Alerts, React, Tooltip, UserStore, UserUtils, useStateFromStores } from "@webpack/common";

import type { ChannelInfo } from "../../../native";
import { settings } from "../../../settings";
import { refreshChannel, useChannel } from "../../../stores/ChannelStore";
import { ChangelogEntry, ChangelogVersion } from "../../../types";
import {
    checkForUpdates,
    getCurrentChangelog,
    getCurrentVersion,
    getLatestKnownChangelog,
    getLatestKnownVersion,
    hasUpdate,
    isVersionNewer,
} from "../../../utils";
import { COLORS, sectionTitle, tabColumn } from "../../ui/styles";
import { Block } from "../settings/Block";
import { openCredit } from "./CreditModal";

// --- Data ---

type CreditRole = "Author" | "Credits" | "Tester" | "Thanks" | "Framework";

export interface CreditEntry {
    name: string;
    role: CreditRole;
    /** What they did, one paragraph each, for the window the card opens. */
    about: string[];
    link?: { label: string; url: string; };
    /** Shows this Discord user's current avatar. */
    discordId?: string;
    /** The address of a picture, for one with no Discord user. */
    picture?: string;
    /** Their own words, shown as a quote. A part with a url is a link. */
    dedication?: (string | { text: string; url: string; })[];
}

// By account number, because someone else can take over a name
const githubAvatar = (id: number) => `https://avatars.githubusercontent.com/u/${id}?s=96`;

const CREDITS: CreditEntry[] = [
    {
        name: "masutty", role: "Author", discordId: "188851299255713792",
        about: [
            "Hey, you found me! I make this plugin, with a lot of help from everyone on this page and from an AI that never sleeps.",
            "Found a bug, have an idea, or just sniped something crazy? Come tell me.",
            "Thank you for using it. Good luck with your rolls! 🍀",
        ],
        link: { label: "GitHub", url: "https://github.com/masutty" },
    },
    {
        name: "Auric", role: "Tester", discordId: "1454842493328953559",
        about: ["Tests new versions, reports what breaks and says what could be better.", "Thank you!"],
        dedication: ["Play ", { text: "Nullscape", url: "https://www.roblox.com/games/129279692364812" }],
    },
    {
        name: "GloomyTree", role: "Tester", discordId: "320502924830834689",
        about: ["Tests new versions, reports what breaks and says what could be better.", "Thank you!"],
        dedication: ["fih :>"],
    },
    {
        name: "Vencord", role: "Framework", picture: githubAvatar(113042587),
        about: ["The Discord client mod this plugin runs in. It loads the plugin and gives it the buttons, the windows, the way to read messages and a lot of other stuff!"],
        link: { label: "Website", url: "https://vencord.dev" },
    },
    {
        name: "Manas", role: "Credits", discordId: "1306652666050379919",
        about: [
            "Made MMacro, an open source macro for Sol's RNG.",
            "A lot of how Play is clicked on Windows comes from it: telling the menu from the game with the Roblox log, clicking the Play spot again when the button is not recognized, waiting for a slow load, and noticing a lost connection.",
        ],
        link: { label: "GitHub", url: "https://github.com/ManasAarohi1/MMacro" },
    },
    {
        name: "cresqnt-sys", role: "Credits", picture: githubAvatar(87434258),
        about: [
            "Made MultiScope, a biome macro for many accounts.",
            "The biome detection here started from its code. It was rewritten and has grown since, but it still finds each account's Roblox log and reads the biome from it the same way.",
        ],
        link: { label: "GitHub", url: "https://github.com/cresqnt-sys/MultiScope-V1" },
    },
    {
        name: "maxstellar", role: "Credits", discordId: "700061928243986512",
        about: [
            "Made Maxstellar Biome Macro, a biome detector for Sol's RNG.",
            "Some of the biome icons on the built-in triggers come from it.",
            "Thank you for being my first inspiration for Sol's RNG macros/automations!",
        ],
        link: { label: "GitHub", url: "https://github.com/purestellenium/maxstellar-Biome-Macro" },
    },
    {
        name: "vexthecoder", role: "Credits", discordId: "1018875765565177976",
        about: ["Made OysterDetector, a biome, aura and merchant detector for Sol's RNG. The Mari, Jester and Rin icons on the built-in triggers come from it."],
        link: { label: "GitHub", url: "https://github.com/vexsyx/OysterDetector" },
    },
    {
        name: "MonaSync", role: "Thanks", discordId: "1464395745611219034",
        about: ["Shared the ADB method. Also helped with early tests.", "Thank you so much!"],
    },
];

const ROLE_COLOR: Record<CreditRole, string> = {
    Author: "var(--brand-500)",
    Credits: "hsl(140deg 50% 44%)",
    Tester: "hsl(185deg 60% 45%)",
    Thanks: "hsl(38deg 95% 50%)",
    Framework: "hsl(270deg 60% 58%)",
};

const TYPE_ORDER = ["Added", "Improved", "Fixed", "Removed", "Other"];

const TYPE_COLOR: Record<string, string> = {
    Added: "hsl(140deg 50% 44%)",
    Improved: "hsl(210deg 80% 60%)",
    Fixed: "hsl(38deg 95% 50%)",
    Removed: "hsl(0deg 75% 60%)",
    Other: "var(--text-muted)",
};

const STATUS_COLOR = {
    ok: COLORS.positive,
    update: COLORS.warning,
    dev: COLORS.brand,
    custom: "hsl(270deg 60% 58%)",
    error: COLORS.danger,
};

// --- Alert content ---

function AlertBody({ intro, children }: { intro: string; children: React.ReactNode; }) {
    return (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <Paragraph>{intro}</Paragraph>
            <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>{children}</div>
        </div>
    );
}

function AlertPoint({ icon, tone, children }: { icon: string; tone?: "warning" | "danger"; children: React.ReactNode; }) {
    const color = tone === "danger" ? COLORS.danger : tone === "warning" ? COLORS.warning : null;
    return (
        <div style={{
            display: "flex",
            gap: 10,
            alignItems: "flex-start",
            padding: "8px 10px",
            borderRadius: 6,
            background: color ? `color-mix(in srgb, ${color} 10%, transparent)` : "var(--background-mod-subtle)",
        }}>
            <span style={{ fontSize: 16, lineHeight: "20px", flexShrink: 0 }}>{icon}</span>
            <span style={{ fontSize: 14, lineHeight: "20px", color: color ?? COLORS.text }}>{children}</span>
        </div>
    );
}

interface LinkEntry {
    label: string;
    icon: string;
    tooltip: string;
    onClick: () => void;
}

const LINKS: LinkEntry[] = [
    {
        label: "Source",
        icon: "🔗",
        tooltip: "Source code on GitHub",
        onClick: () => window.open("https://github.com/masutty/solradar", "_blank"),
    },
    {
        label: "Helper",
        icon: "📦",
        tooltip: "Get SolRadar Helper, also used to update",
        onClick: () => window.open("https://github.com/masutty/solradar-helper", "_blank"),
    },
    {
        label: "Discord",
        icon: "💬",
        tooltip: "Join the SolRadar support server",
        onClick: () => Alerts.show({
            title: "Join the support server?",
            body: (
                <AlertBody intro="Support, announcements, bug reports and ideas for SolRadar all happen there.">
                    <AlertPoint icon="⚠️" tone="warning">
                        Moderators from other communities may be there too, and could warn you just for joining.
                    </AlertPoint>
                    <AlertPoint icon="🙈">
                        If that worries you, join with an alt account, or use Help to message me privately.
                    </AlertPoint>
                </AlertBody>
            ),
            confirmText: "Join server",
            cancelText: "Cancel",
            onConfirm: () => window.open("https://discord.gg/EfWHGGz7MG", "_blank"),
        }),
    },
    {
        label: "Help",
        icon: "🆘",
        tooltip: "I need help: message masutty directly",
        onClick: () => Alerts.show({
            title: "Message masutty?",
            body: (
                <AlertBody intro="This opens my profile. Message me about bugs, problems with the plugin, or ideas for new features.">
                    <AlertPoint icon="⏳">
                        I might be busy, so I may not answer right away.
                    </AlertPoint>
                    <AlertPoint icon="⚙️" tone="warning">
                        Please don't ask for "faster joins" or special configs. The defaults are what I use and recommend.
                    </AlertPoint>
                    <AlertPoint icon="🚫" tone="danger">
                        Repeated messages or spam may get you blocked without warning.
                    </AlertPoint>
                    <AlertPoint icon="🧾">
                        Tip: attach a debug report (Settings tab, at the bottom) so I can see your setup.
                    </AlertPoint>
                </AlertBody>
            ),
            confirmText: "Open profile",
            cancelText: "Cancel",
            onConfirm: () => openUserProfile("188851299255713792"),
        }),
    },
];

// --- Helpers ---

function timeAgo(ms: number): string {
    const minutes = Math.round((Date.now() - ms) / 60_000);
    if (minutes < 1) return "just now";
    if (minutes < 60) return `${minutes} min ago`;
    const hours = Math.round(minutes / 60);
    if (hours < 24) return `${hours} ${hours === 1 ? "hour" : "hours"} ago`;
    const days = Math.round(hours / 24);
    return `${days} ${days === 1 ? "day" : "days"} ago`;
}

// The local version.json only knows releases up to the installed one, so a newer
// published release is added on top from what the last update check saved.
function getReleases(updateAvailable: boolean): ChangelogVersion[] {
    const local = getCurrentChangelog();
    const latest = getLatestKnownVersion();
    if (!updateAvailable || !latest || local.some(r => r.version === latest)) return local;
    return [{ version: latest, entries: getLatestKnownChangelog() }, ...local];
}

/** How this install compares with dev on origin. Files changed here count too, not only commits. */
function devState({ ahead, behind, dirty }: ChannelInfo): string {
    const count = (n: number) => `${n} ${n === 1 ? "commit" : "commits"}`;
    if (ahead && behind) return `${count(ahead)} ahead of dev and ${count(behind)} behind`;
    if (ahead) return `${count(ahead)} ahead of dev${dirty ? ", with more changes not committed" : ""}`;
    if (behind) return `${count(behind)} behind dev`;
    return dirty ? "Ahead of dev, with changes not committed" : "Up to date with dev";
}

// --- Status card ---

type CheckState = "idle" | "checking" | "error";

function StatusCard({ channel, updateAvailable, latestVersion, checkState, lastCheck, onCheck }: {
    channel: ChannelInfo | null;
    updateAvailable: boolean;
    latestVersion: string | null;
    checkState: CheckState;
    lastCheck: number;
    onCheck: () => void;
}) {
    const currentVersion = getCurrentVersion();
    const checking = checkState === "checking";
    const failed = checkState === "error";

    const dev = channel?.channel === "dev" ? channel : null;
    const custom = channel?.channel === "custom";

    // Newer than what is published: a build that isn't out yet
    const inDevelopment = !dev && !custom && !!latestVersion && isVersionNewer(latestVersion, currentVersion);

    const title = checking ? "Checking for updates"
        : failed ? "Couldn't check for updates"
            : custom ? channel.branch
                : dev ? updateAvailable ? `${dev.behind} new ${dev.behind === 1 ? "commit" : "commits"} on dev` : "Development build"
                    : updateAvailable ? "Update available"
                        : inDevelopment ? "Development version"
                            : "You're up to date";

    const color = failed ? STATUS_COLOR.error
        : custom ? STATUS_COLOR.custom
            : updateAvailable ? STATUS_COLOR.update
                : dev || inDevelopment ? STATUS_COLOR.dev
                    : STATUS_COLOR.ok;
    const icon = checking ? "…" : failed ? "!" : custom ? "⑂" : updateAvailable ? "↑" : dev || inDevelopment ? "β" : "✓";

    const version = !dev && !custom && updateAvailable && latestVersion ? `v${currentVersion} → v${latestVersion}` : `v${currentVersion}`;
    // A detached HEAD has no branch name worth showing
    const build = !channel || channel.branch === "HEAD" ? version
        : custom ? `${version} · ${channel.head}`
            : dev ? `${channel.branch} · ${version} · ${channel.head}`
            : `${channel.branch} · ${version}`;

    const checked = lastCheck ? `checked ${timeAgo(lastCheck)}` : null;
    const note = custom ? "This is a custom branch, there are no updates to check. Hi developer!"
        : failed ? dev ? "Couldn't reach origin to check dev, try again in a bit." : "The update server didn't answer. Try again in a bit."
            : dev ? checked ? `${devState(dev)}, ${checked}.` : "Not checked yet."
                : inDevelopment ? `Newer than the published v${latestVersion}, so things may still change or break.`
                    : lastCheck ? `Last checked ${timeAgo(lastCheck)}.` : "Not checked yet.";

    return (
        <div style={{ display: "flex", flexDirection: "column", gap: 12, padding: 18, borderRadius: 10, background: "var(--background-mod-subtle)" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                <span style={{
                    width: 40,
                    height: 40,
                    borderRadius: "50%",
                    display: "grid",
                    placeItems: "center",
                    flexShrink: 0,
                    fontSize: 18,
                    fontWeight: 800,
                    color,
                    background: `color-mix(in srgb, ${color} 15%, transparent)`,
                }}>{icon}</span>
                <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 18, fontWeight: 800, color: "var(--text-default)", overflowWrap: "anywhere" }}>{title}</div>
                    <div style={{ fontSize: 13, fontFamily: "var(--font-code)", color: "var(--text-muted)" }}>
                        {build}
                    </div>
                </div>
            </div>

            {dev && updateAvailable && !checking && (
                <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                    {dev.missing.map(c => (
                        <div key={c.hash} style={{ display: "flex", gap: 8, fontSize: 13 }}>
                            <code style={{ color: "var(--text-muted)" }}>{c.short}</code>
                            <span style={{ color: "var(--text-default)", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{c.subject}</span>
                        </div>
                    ))}
                    {dev.behind > dev.missing.length && <span style={{ fontSize: 12, color: "var(--text-muted)" }}>and {dev.behind - dev.missing.length} more</span>}
                </div>
            )}

            {updateAvailable && !checking ? (
                <div style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 13, color: "var(--text-default)" }}>
                    <span>How to update</span>
                    <ol style={{ margin: 0, paddingLeft: 20, display: "flex", flexDirection: "column", gap: 4, color: "var(--text-muted)" }}>
                        <li>{dev ? "Run" : "Run SolRadar Helper again, or run"} <code>git pull</code> in the plugin folder and rebuild Vencord.</li>
                        <li>Restart Discord.</li>
                    </ol>
                </div>
            ) : !checking && (
                <span style={{ fontSize: 12, color: "var(--text-muted)" }}>{note}</span>
            )}

            <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center", paddingTop: 12, borderTop: "1px solid var(--background-mod-subtle)" }}>
                {LINKS.map(link => (
                    <Tooltip key={link.label} text={link.tooltip}>
                        {props => (
                            <Button {...props} size="small" variant="secondary" onClick={link.onClick}>
                                {link.icon} {link.label}
                            </Button>
                        )}
                    </Tooltip>
                ))}
                <Tooltip text={custom ? "Updates aren't checked on this branch" : checking ? "Checking for updates…" : "Check for updates now"}>
                    {props => (
                        <Button
                            {...props}
                            size="small"
                            variant="secondary"
                            onClick={onCheck}
                            disabled={checking || custom}
                            aria-label="Check for updates now"
                        >
                            <svg className={checking ? "vc-sora-spin" : undefined} width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                                <path d="M17.65 6.35A7.95 7.95 0 0 0 12 4a8 8 0 1 0 7.73 10h-2.08A6 6 0 1 1 12 6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z" />
                            </svg>
                        </Button>
                    )}
                </Tooltip>
            </div>
        </div>
    );
}

// --- Changelog ---

const entryCard: React.CSSProperties = { display: "flex", flexDirection: "column", gap: 3, padding: "10px 12px", borderRadius: 8, background: "var(--background-mod-subtle)" };

// An entry with a description folds it away, and a click on the row shows it
function ChangelogRow({ entry }: { entry: ChangelogEntry; }) {
    const [expanded, setExpanded] = React.useState(false);

    if (!entry.description) {
        return <div style={entryCard}><span style={{ fontSize: 13, color: "var(--text-default)" }}>{entry.text}</span></div>;
    }

    return (
        <div
            role="button"
            tabIndex={0}
            aria-expanded={expanded}
            onClick={() => setExpanded(v => !v)}
            onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setExpanded(v => !v); } }}
            style={{ ...entryCard, cursor: "pointer" }}
        >
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                <span style={{ fontSize: 13, color: "var(--text-default)" }}>{entry.text}</span>
                <svg
                    width="16"
                    height="16"
                    viewBox="0 0 24 24"
                    fill="currentColor"
                    aria-hidden="true"
                    style={{ flexShrink: 0, color: "var(--text-muted)", transition: "transform 0.15s", transform: expanded ? "rotate(180deg)" : "none" }}
                >
                    <path d="M5.3 9.3a1 1 0 0 1 1.4 0L12 14.6l5.3-5.3a1 1 0 1 1 1.4 1.4l-6 6a1 1 0 0 1-1.4 0l-6-6a1 1 0 0 1 0-1.4Z" />
                </svg>
            </div>
            {expanded && (
                <span style={{ fontSize: 12, color: "var(--text-muted)", lineHeight: 1.4, whiteSpace: "pre-line" }}>{entry.description}</span>
            )}
        </div>
    );
}

function GroupedEntries({ entries }: { entries: ChangelogEntry[]; }) {
    return (
        <>
            {TYPE_ORDER.map(type => {
                const group = entries.filter(e => (TYPE_ORDER.includes(e.type) ? e.type : "Other") === type);
                if (!group.length) return null;
                return (
                    <div key={type} style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                        <span style={{ fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.06em", color: TYPE_COLOR[type], padding: "0 2px" }}>
                            {type}
                        </span>
                        {group.map((e, i) => <ChangelogRow key={i} entry={e} />)}
                    </div>
                );
            })}
        </>
    );
}

// Newest release first. The installed one (and a new one, if any) start open.
export function ReleaseList({ releases, newVersion, current = getCurrentVersion() }: { releases: ChangelogVersion[]; newVersion: string | null; current?: string; }) {
    const currentVersion = current;
    const [open, setOpen] = React.useState<Record<string, boolean>>({});

    const isOpen = (version: string) => open[version] ?? (version === currentVersion || version === newVersion);

    return (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {releases.map(r => (
                <Block
                    key={r.version}
                    title={/^\d/.test(r.version) ? `v${r.version}` : r.version}
                    titleExtra={
                        r.version === currentVersion
                            ? <span style={{ fontSize: 12, fontWeight: 500, color: "var(--text-brand)" }}>{"< yours"}</span>
                            : r.version === newVersion
                                ? <span style={{ fontSize: 11, fontWeight: 600, padding: "2px 8px", borderRadius: 999, color: STATUS_COLOR.update, background: `color-mix(in srgb, ${STATUS_COLOR.update} 15%, transparent)` }}>New</span>
                                : undefined
                    }
                    open={isOpen(r.version)}
                    onToggle={() => setOpen(prev => ({ ...prev, [r.version]: !isOpen(r.version) }))}
                >
                    <div style={{ display: "flex", flexDirection: "column", gap: 8, padding: "0 6px" }}>
                        <GroupedEntries entries={r.entries} />
                    </div>
                </Block>
            ))}
        </div>
    );
}

// --- Credits ---

const AVATAR_SIZE = 34;

/** The Discord avatar if Discord knows the user, then the picture, then the first letter. */
function CreditAvatar({ entry, color }: { entry: CreditEntry; color: string; }) {
    const user = useStateFromStores([UserStore], () => entry.discordId ? UserStore.getUser(entry.discordId) : undefined);
    const [failed, setFailed] = React.useState<string[]>([]);

    // Fetches the user once when Discord hasn't seen them yet
    React.useEffect(() => {
        if (entry.discordId && !user) UserUtils.getUser(entry.discordId).catch(() => { });
    }, [entry.discordId]);

    const sources = [
        user?.getAvatarURL(undefined, 64, false),
        entry.picture,
    ].filter((src): src is string => Boolean(src) && !failed.includes(src!));

    const box: React.CSSProperties = { width: AVATAR_SIZE, height: AVATAR_SIZE, flexShrink: 0, borderRadius: "50%" };
    if (sources.length) {
        return <img src={sources[0]} alt="" style={{ ...box, objectFit: "cover" }} onError={() => setFailed(f => [...f, sources[0]])} />;
    }

    return (
        <span style={{ ...box, display: "grid", placeItems: "center", fontSize: 15, fontWeight: 700, color, background: `color-mix(in srgb, ${color} 18%, transparent)` }}>
            {entry.name[0].toUpperCase()}
        </span>
    );
}

function CreditCard({ entry }: { entry: CreditEntry; }) {
    const color = ROLE_COLOR[entry.role];
    const avatar = <CreditAvatar entry={entry} color={color} />;
    const role = <span style={{ fontSize: 10, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.05em", color }}>{entry.role}</span>;
    return (
        <button type="button" className="vc-sora-credit vc-sora-credit-link" onClick={() => openCredit(entry, avatar, role)}>
            {avatar}
            <span style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0, flex: 1 }}>
                <span style={{ fontSize: 14, fontWeight: 600, lineHeight: 1.25, color: COLORS.text, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{entry.name}</span>
                {role}
            </span>
            <span className="vc-sora-credit-arrow" aria-hidden="true">›</span>
        </button>
    );
}

// --- UpdatesTab ---

export function UpdatesTab() {
    const { lastVersionCheck, lastKnownPublishedVersion } = settings.use(["lastVersionCheck", "lastKnownPublishedVersion"]);
    const [checkState, setCheckState] = React.useState<CheckState>("idle");

    const channel = useChannel();
    const updateAvailable = hasUpdate(channel);
    // The changelog only marks a new release for installs that follow releases
    const newRelease = updateAvailable && channel?.channel !== "dev";
    const releases = getReleases(newRelease);

    React.useEffect(() => { void refreshChannel(); }, []);

    const handleCheck = async () => {
        setCheckState("checking");
        const ok = await checkForUpdates();
        setCheckState(ok ? "idle" : "error");
    };

    return (
        <div style={tabColumn}>
            <StatusCard
                channel={channel}
                updateAvailable={updateAvailable}
                latestVersion={lastKnownPublishedVersion || null}
                checkState={checkState}
                lastCheck={lastVersionCheck ?? 0}
                onCheck={handleCheck}
            />

            <p style={sectionTitle}>Credits</p>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: 6 }}>
                {CREDITS.map(entry => <CreditCard key={entry.name} entry={entry} />)}
            </div>

            <p style={sectionTitle}>Changelog</p>
            <ReleaseList releases={releases} newVersion={newRelease ? lastKnownPublishedVersion : null} />
        </div>
    );
}
