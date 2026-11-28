/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import "./ExternalLinks.css";

import { DeleteIcon, PlusIcon } from "@components/Icons";
import { Switch } from "@components/Switch";
import { Popout, React, Tooltip } from "@webpack/common";

import { BUILTIN_SITES, clampExtraSec, copySites, DEFAULT_EXTRA_SEC, ExternalSite, normalizeHost } from "../../../services/externalLinks";
import { settings } from "../../../settings";
import { HelpTip } from "../../ui/HelpTip";
import { Chevron } from "./Block";

const PRESETS = [0, 15, 30, 60, 120];

type BuiltinId = typeof BUILTIN_SITES[number]["id"];
type Change = { enabled?: boolean; extraSec?: number; };

// --- Writes ---

// Only plain values are written: saving a store proxy throws DataCloneError
function saveBuiltin(id: BuiltinId, change: Change) {
    const saved = settings.store.externalSites.builtin[id];
    settings.store.externalSites.builtin[id] = { enabled: saved?.enabled ?? true, extraSec: saved?.extraSec ?? DEFAULT_EXTRA_SEC, ...change };
}

function saveCustom(host: string, change: Change) {
    settings.store.externalSites.custom = copySites(settings.store.externalSites.custom, host, change);
}

function removeCustom(host: string) {
    settings.store.externalSites.custom = copySites(settings.store.externalSites.custom).filter(s => s.host !== host);
}

// --- Extra time ---

function TimeMenu({ host, sec, positioned, onPick, onCustom, onLeave }: {
    host: string; sec: number; positioned: boolean; onPick: (sec: number) => void; onCustom: () => void; onLeave: () => void;
}) {
    const ref = React.useRef<HTMLDivElement>(null);

    // Runs again once the popout is placed, since a hidden element can't take the focus
    React.useEffect(() => {
        ref.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus({ preventScroll: true });
    }, [positioned]);

    const onKeyDown = (e: React.KeyboardEvent) => {
        if (e.key === "Tab") {
            e.preventDefault();
            return onLeave();
        }
        if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
        e.preventDefault();
        const items = Array.from(ref.current!.querySelectorAll("button"));
        const next = items.indexOf(document.activeElement as HTMLButtonElement) + (e.key === "ArrowDown" ? 1 : -1);
        items[(next + items.length) % items.length].focus();
    };

    const item = (label: string, checked: boolean, pick: () => void) => (
        <button key={label} type="button" role="menuitemradio" aria-checked={checked} onClick={pick}>{label}</button>
    );

    return (
        <div ref={ref} className="vc-sora-ext-menu" role="menu" aria-label={`Extra time for ${host}`} onKeyDown={onKeyDown}>
            {PRESETS.map(v => item(`${v}s`, v === sec, () => onPick(v)))}
            {item("Custom…", !PRESETS.includes(sec), onCustom)}
        </div>
    );
}

function TimeInput({ host, sec, onDone }: { host: string; sec: number; onDone: (sec: number) => void; }) {
    const ref = React.useRef<HTMLInputElement>(null);
    const fit = (input: HTMLInputElement) => { input.style.width = `${Math.max(input.value.length, 1)}ch`; };

    React.useEffect(() => {
        // Waits for the menu to be gone, so it can't take the focus back
        const timer = setTimeout(() => {
            ref.current?.focus();
            ref.current?.select();
        });
        return () => clearTimeout(timer);
    }, []);

    return (
        <label className="vc-sora-ext-custom">
            <input
                ref={ref}
                inputMode="numeric"
                maxLength={3}
                defaultValue={sec}
                style={{ width: `${String(sec).length}ch` }}
                aria-label={`Extra seconds for ${host}`}
                onChange={e => {
                    e.currentTarget.value = e.currentTarget.value.replace(/\D/g, "");
                    fit(e.currentTarget);
                }}
                onFocus={e => e.currentTarget.select()}
                // Keeps the selection when the focusing click is released
                onMouseUp={e => e.preventDefault()}
                onKeyDown={e => {
                    if (e.key !== "Enter" && e.key !== "Escape") return;
                    // Escape would also close the window
                    e.preventDefault();
                    e.stopPropagation();
                    if (e.key === "Escape") e.currentTarget.value = String(sec);
                    e.currentTarget.blur();
                }}
                onBlur={e => {
                    const raw = e.currentTarget.value;
                    onDone(clampExtraSec(raw === "" ? undefined : Number(raw)));
                }}
            />
            s
        </label>
    );
}

function ExtraTime({ host, sec, enabled, onChange }: { host: string; sec: number; enabled: boolean; onChange: (sec: number) => void; }) {
    const token = React.useRef<HTMLButtonElement>(null);
    const [open, setOpen] = React.useState(false);
    const [custom, setCustom] = React.useState(false);

    const dismiss = () => {
        setOpen(false);
        token.current?.focus();
    };

    React.useEffect(() => setOpen(false), [enabled]);

    React.useEffect(() => {
        if (!open) return;
        // Capture phase, so Escape doesn't also close the window under the menu
        const onKey = (e: KeyboardEvent) => {
            if (e.key !== "Escape") return;
            e.preventDefault();
            e.stopImmediatePropagation();
            dismiss();
        };
        window.addEventListener("keydown", onKey, true);
        return () => window.removeEventListener("keydown", onKey, true);
    }, [open]);

    if (custom) return <TimeInput host={host} sec={sec} onDone={v => { onChange(v); setCustom(false); }} />;

    // The popout draws above the window, so the scroll area can't clip the menu.
    // Clicks on its target don't count as outside clicks, so the token can toggle it
    return (
        <Popout
            position="bottom"
            align="left"
            spacing={4}
            autoInvert
            nudgeAlignIntoViewport
            animation={Popout.Animation.NONE}
            shouldShow={open}
            onRequestClose={() => setOpen(false)}
            targetElementRef={token}
            renderPopout={({ isPositioned }) => (
                <TimeMenu
                    host={host}
                    sec={sec}
                    positioned={isPositioned}
                    onPick={v => { onChange(v); dismiss(); }}
                    onCustom={() => { setOpen(false); setCustom(true); }}
                    onLeave={dismiss}
                />
            )}
        >
            {() => (
                <button
                    ref={token}
                    type="button"
                    className="vc-sora-ext-token"
                    aria-haspopup="menu"
                    aria-expanded={open}
                    aria-label={`Extra time for ${host}: ${sec} seconds`}
                    onClick={() => setOpen(v => !v)}
                >
                    {sec}s
                    <Chevron expanded={open} />
                </button>
            )}
        </Popout>
    );
}

// --- Site row ---

function SiteRow({ site, onChange, onRemove }: { site: Required<ExternalSite>; onChange: (change: Change) => void; onRemove?: () => void; }) {
    const [open, setOpen] = React.useState(false);
    const { host, enabled, extraSec } = site;

    return (
        <div className={`vc-sora-ext-item${open ? " vc-sora-ext-open" : ""}`}>
            <div className={`vc-sora-ext-accordion${enabled ? "" : " vc-sora-ext-off"}`}>
                <div className="vc-sora-ext-head" onClick={() => setOpen(!open)}>
                    <button type="button" className="vc-sora-ext-site" aria-expanded={open}>
                        <span className="vc-sora-ext-host" title={host}>{host}</span>
                    </button>
                    {onRemove && (
                        <Tooltip text="Remove">
                            {props => (
                                <button
                                    {...props}
                                    type="button"
                                    className="vc-sora-ext-trash"
                                    aria-label={`Remove ${host}`}
                                    onClick={e => { e.stopPropagation(); props.onClick(); onRemove(); }}
                                >
                                    <DeleteIcon width={14} height={14} />
                                </button>
                            )}
                        </Tooltip>
                    )}
                    <Chevron expanded={open} />
                </div>
                {open && (
                    <p className="vc-sora-ext-sentence">
                        Allow an extra <ExtraTime host={host} sec={extraSec} enabled={enabled} onChange={v => onChange({ extraSec: v })} /> to get into the game
                    </p>
                )}
            </div>
            {/* Outside the accordion, so switching a site never folds it. The label names the switch */}
            <label className="vc-sora-ext-end">
                <span className="vc-sora-ext-hidden">{host}</span>
                <Switch checked={enabled} onChange={v => onChange({ enabled: v })} />
            </label>
        </div>
    );
}

// --- Add a site ---

function AddSite() {
    const [value, setValue] = React.useState("");
    const [error, setError] = React.useState("");

    const add = () => {
        if (!value.trim()) return;
        const host = normalizeHost(value);
        if (!host) return setError("Enter a domain, like example.com");

        const { custom } = settings.store.externalSites;
        if ([...BUILTIN_SITES, ...custom].some(s => s.host === host)) return setError("Already in the list");

        settings.store.externalSites.custom = [...copySites(custom), { host, extraSec: DEFAULT_EXTRA_SEC, enabled: true }];
        setValue("");
        setError("");
    };

    return (
        <>
            <div className="vc-sora-ext-add">
                <input
                    className={error ? "vc-sora-ext-bad" : undefined}
                    value={value}
                    placeholder="example.com"
                    aria-label="Add a site"
                    spellCheck={false}
                    autoComplete="off"
                    onChange={e => { setValue(e.currentTarget.value); setError(""); }}
                    onKeyDown={e => { if (e.key === "Enter") add(); }}
                />
                <Tooltip text="Add site">
                    {props => (
                        <button {...props} type="button" aria-label="Add site" onClick={() => { props.onClick(); add(); }}>
                            <PlusIcon width={18} height={18} />
                        </button>
                    )}
                </Tooltip>
            </div>
            {error && <div className="vc-sora-ext-error" role="alert">{error}</div>}
        </>
    );
}

// --- Setting ---

export function ExternalLinksSetting() {
    const { interpretJoinguardLinks: on, externalSites } = settings.use(["interpretJoinguardLinks", "externalSites"]);

    return (
        <div data-sora-setting="interpretJoinguardLinks" className="vc-sora-ext">
            <div className="vc-sora-ext-master">
                <div className="vc-sora-ext-text">
                    <span className="vc-sora-ext-label">
                        Interpret external links
                        <HelpTip text={"External links skip:\nPlace ID verification\nWindows auto play\nJoin speed stats and Roblox timing"} />
                    </span>
                    <span className="vc-sora-ext-desc">Open links from other sites in your browser, such as Sol's Stat Tracker</span>
                </div>
                <Switch checked={on} onChange={v => { settings.store.interpretJoinguardLinks = v; }} />
            </div>

            {on && (
                <>
                    <div className="vc-sora-ext-sites">
                        {BUILTIN_SITES.map(({ id, host }) => (
                            <SiteRow
                                key={host}
                                site={{
                                    host,
                                    enabled: externalSites.builtin[id]?.enabled ?? true,
                                    extraSec: clampExtraSec(externalSites.builtin[id]?.extraSec),
                                }}
                                onChange={change => saveBuiltin(id, change)}
                            />
                        ))}
                        {externalSites.custom.map(({ host, enabled, extraSec }) => (
                            <SiteRow
                                key={host}
                                site={{ host, enabled: enabled !== false, extraSec: clampExtraSec(extraSec) }}
                                onChange={change => saveCustom(host, change)}
                                onRemove={() => removeCustom(host)}
                            />
                        ))}
                    </div>
                    <AddSite />
                </>
            )}
        </div>
    );
}
