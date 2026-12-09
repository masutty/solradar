/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import "../ui/modal.css";

import { Button } from "@components/Button";
import { Heading } from "@components/Heading";
import { Paragraph } from "@components/Paragraph";
import { Alerts, Checkbox, React, TextInput } from "@webpack/common";

import { buffTilePx, layoutProblem } from "../../services/automation/layout";
import { isTestItemName, normalizeDescribe, TEST_ITEMS_NOTE } from "../../services/automation/match";
import { readSelectedInfo } from "../../services/automation/teach";
import { settings } from "../../settings";
import { AutomationStore, Item } from "../../stores/AutomationStore";
import { ModalContent, ModalFooter, ModalHeader, ModalProps, ModalRoot, ModalSize, openModal } from "../ui/LegacyModal";
import { Chevron } from "../tabs/settings/Block";
import { badge, card, COLORS, descriptionText, labelText } from "../ui/styles";
import { openBuffPicker } from "./BuffPickerModal";
import { openPicker } from "./PickerModal";

const block: React.CSSProperties = { ...card, border: "1px solid var(--background-mod-strong)", padding: 14 };

function Step({ n, done, title, children }: { n: number; done: boolean; title: string; children: React.ReactNode; }) {
    return (
        <div style={{ ...block, display: "flex", gap: 14 }}>
            <span style={badge(done)}>{done ? "✓" : n}</span>
            <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 10 }}>
                <span style={{ color: COLORS.text, fontSize: 15, fontWeight: 600, lineHeight: "26px" }}>{title}</span>
                {children}
            </div>
        </div>
    );
}

function confirmDeleteItem(item: Item, onDeleted: () => void): void {
    const triggers = AutomationStore.triggersUsing("item", item.id);
    const plans = AutomationStore.plansUsing(item.id);
    Alerts.show({
        title: "Delete item",
        body: (
            <Paragraph>
                Delete "{item.name}"?
                {plans.length > 0 && ` It is used by the routines ${plans.map(p => `"${p.name}"`).join(", ")}, which will not run until the item is replaced.`}
                {triggers.length > 0 && ` Triggers that run them: ${triggers.map(t => `"${t.name}"`).join(", ")}.`}
            </Paragraph>
        ),
        confirmText: "Delete",
        cancelText: "Cancel",
        onConfirm: () => {
            AutomationStore.deleteItem(item.id);
            onDeleted();
        },
    });
}

function confirmResetItem(item: Item, onDone: () => void): void {
    Alerts.show({
        title: "Reset to built-in",
        body: <Paragraph>Delete your version of "{item.name}" and use the built-in one again? The routines keep using it.</Paragraph>,
        confirmText: "Reset",
        cancelText: "Cancel",
        onConfirm: () => {
            AutomationStore.deleteItem(item.id);
            onDone();
        },
    });
}

// The search text and the name to read are the name, unless the item says otherwise
const differing = (value: string | undefined, name: string | undefined) => value && value !== name ? value : "";

function ItemEditor({ modalProps, item }: { modalProps: ModalProps; item?: Item; }) {
    const [name, setName] = React.useState(item?.name ?? "");
    const [search, setSearch] = React.useState(differing(item?.search, item?.name));
    const [readName, setReadName] = React.useState(differing(item?.readName, item?.name));
    const [advanced, setAdvanced] = React.useState(!!(search || readName));
    const [describe, setDescribe] = React.useState(item?.describe ?? "");
    const [icon, setIcon] = React.useState(item?.icon);
    const [iconTilePx, setIconTilePx] = React.useState(item?.iconTilePx);
    const [lasts, setLasts] = React.useState<Item["lasts"]>(item?.lasts ?? "roll");
    const [duration, setDuration] = React.useState(String(item?.durationSec ?? ""));
    const [testItem, setTestItem] = React.useState(item?.testItem ?? false);
    const [error, setError] = React.useState<string | null>(null);
    const [justRead, setJustRead] = React.useState(false);
    // A built-in item opens read-only. Change makes the user's version of it.
    const [locked, setLocked] = React.useState(item?.origin === "builtin");

    const pickIconFromBar = async () => {
        const picked = await openBuffPicker();
        if (!picked) return;
        setIcon(picked.png);
        setIconTilePx(picked.tilePx);
    };

    // Saves the user's version of a built-in item with the new icon, so nothing else needs to change
    const retakeIcon = async () => {
        const picked = await openBuffPicker();
        if (!picked || !item) return;
        AutomationStore.saveItem({ ...item, icon: picked.png, iconTilePx: picked.tilePx });
        modalProps.onClose();
    };

    const pickIcon = async () => {
        const res = await openPicker({ mode: "picture", title: "Pick the buff icon" });
        if (!res || !("png" in res)) return;
        const blocked = layoutProblem(AutomationStore.layout(), res.size);
        if (blocked) return setError(blocked);
        setError(null);
        setIcon(res.png);
        setIconTilePx(buffTilePx(AutomationStore.layout(), res.size));
    };

    const pickName = async () => {
        const res = await openPicker({ mode: "area", title: "Pick the item name" });
        const read = res && "reads" in res ? res.reads?.map(r => r.trim()).find(Boolean) : undefined;
        if (read) setReadName(read);
    };

    const readDescription = async () => {
        if (!settings.store.inputAutomationEnabled) return setError("Turn on Input automation first.");
        setError(null);
        const res = await readSelectedInfo();
        if ("error" in res) return setError(res.error);
        setDescribe(res.text);
        setJustRead(true);
    };

    const shownName = name.trim();
    const mayTest = isTestItemName(readName.trim() || shownName);
    const durationSec = Number(duration);

    const save = () => {
        if (!shownName) return setError("Give the item a name.");
        if (lasts === "timer" && duration.trim() && !(durationSec > 0)) return setError("Enter how many seconds one lasts, or leave it empty.");

        const wanted = normalizeDescribe(describe);
        const clash = wanted && AutomationStore.get().items.find(i => i.id !== item?.id && i.describe && normalizeDescribe(i.describe) === wanted);
        if (clash) return setError(`${clash.name} already has this description. Select this item in the game and read it again.`);

        AutomationStore.saveItem({
            id: item?.id ?? crypto.randomUUID(),
            name: shownName,
            search: search.trim() || shownName,
            readName: readName.trim() || shownName,
            icon,
            iconTilePx: icon ? iconTilePx : undefined,
            lasts,
            durationSec: lasts === "timer" && durationSec > 0 ? durationSec : undefined,
            describe: describe.trim() || undefined,
            testItem: testItem && mayTest,
        });
        modalProps.onClose();
    };

    return (
        <ModalRoot {...modalProps} size={ModalSize.MEDIUM}>
            <ModalHeader className="vc-sora-modal-header vc-sora-modal-header-tall">
                <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 2 }}>
                    <Heading tag="h2" className="vc-sora-modal-title" style={{ margin: 0 }}>{!item ? "Add item" : item.origin ? item.name : "Edit item"}</Heading>
                    <span style={descriptionText}>
                        {item?.origin === "builtin"
                            ? "Built-in item. It comes with the plugin and updates with it. Change makes your own version."
                            : item?.origin === "changed"
                                ? "Your version of a built-in item. The routines use it instead of the built-in one."
                                : "Teach the routine one potion. Have Roblox open on your inventory."}
                    </span>
                </div>
            </ModalHeader>

            <ModalContent>
                <fieldset disabled={locked} style={{ border: 0, margin: 0, padding: "12px 0", minWidth: 0, display: "flex", flexDirection: "column", gap: 12, ...(locked && { pointerEvents: "none", opacity: 0.75 }) }}>
                    <Step n={1} done={!!shownName} title="Its name in the game">
                        <TextInput value={name} placeholder="Heavenly Potion" onChange={setName} />
                        <span style={descriptionText}>The routine searches this and checks the slot shows it.</span>
                        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                            <div
                                role="button"
                                tabIndex={0}
                                aria-expanded={advanced}
                                onClick={() => setAdvanced(a => !a)}
                                onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setAdvanced(a => !a); } }}
                                style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer", color: COLORS.label, fontSize: 13, fontWeight: 600, userSelect: "none" }}
                            >
                                <Chevron expanded={advanced} />
                                <span>Advanced: different search text</span>
                            </div>
                            {advanced && (
                                <div style={{ display: "flex", flexDirection: "column", gap: 8, marginLeft: 9, padding: "12px 14px", borderLeft: "2px solid var(--background-mod-strong)", borderRadius: 4, background: "var(--background-mod-normal)" }}>
                                    <span style={descriptionText}>Search text: typed in the inventory search box to find the item. Empty uses the name.</span>
                                    <TextInput value={search} placeholder={shownName || "Heavenly"} onChange={setSearch} />
                                    <span style={descriptionText}>Name to read: the whole name the game shows for the selected item. It must match, or nothing is used. Empty uses the name.</span>
                                    <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                                        <div style={{ flex: 1 }}><TextInput value={readName} placeholder={shownName || "Heavenly Potion"} onChange={setReadName} /></div>
                                        <Button size="small" variant="secondary" onClick={pickName}>Pick on screen</Button>
                                    </div>
                                </div>
                            )}
                        </div>
                    </Step>

                    <Step n={2} done={!!describe.trim()} title="Its description">
                        <span style={descriptionText}>Click the item in Roblox, then press Read. It tells this potion apart from look-alikes such as Warp Potion II.</span>
                        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                            <div style={{ flex: 1 }}><TextInput value={describe} placeholder="Gives you 1 minute of [Lucky]" onChange={v => { setDescribe(v); setJustRead(false); }} /></div>
                            <Button size="small" variant="secondary" onClick={readDescription}>{describe.trim() ? "Read again" : "Read from game"}</Button>
                        </div>
                        {justRead && <span style={descriptionText}>Check that this is the line of {shownName || "this item"}, selected in the game.</span>}
                    </Step>

                    <Step n={3} done={!!icon} title="Its buff icon (optional)">
                        <span style={descriptionText}>Only needed when a routine waits for this potion to end. Use one in the game, then pick its icon from the buff bar. It tells when the effect is over.</span>
                        <div style={{ display: "flex", alignItems: "center", gap: 10, minHeight: 48 }}>
                            <div style={{ width: 48, height: 48, flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center", borderRadius: 6, background: "var(--background-mod-normal)", border: "1px solid var(--background-mod-strong)" }}>
                                {icon && <img src={`data:image/png;base64,${icon}`} style={{ maxWidth: 40, maxHeight: 40, objectFit: "contain", imageRendering: "pixelated" }} />}
                            </div>
                            <Button size="small" variant="secondary" onClick={pickIconFromBar}>{icon ? "Pick again" : "Pick from buff bar"}</Button>
                            <Button size="small" variant="secondary" onClick={pickIcon}>Pick by hand</Button>
                            {icon && <Button size="small" variant="secondary" onClick={() => { setIcon(undefined); setIconTilePx(undefined); }}>Remove</Button>}
                        </div>
                    </Step>

                    <Step n={4} done={lasts === "roll" || durationSec > 0} title="How long it lasts (optional)">
                        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", minHeight: 32 }}>
                            <Button size="small" variant={lasts === "roll" ? "primary" : "secondary"} onClick={() => setLasts("roll")}>Until its icon goes</Button>
                            <Button size="small" variant={lasts === "timer" ? "primary" : "secondary"} onClick={() => setLasts("timer")}>A set time</Button>
                            {lasts === "timer" && (
                                <>
                                    <div style={{ width: 90 }}><TextInput value={duration} placeholder="300" onChange={setDuration} /></div>
                                    <span style={descriptionText}>seconds</span>
                                </>
                            )}
                        </div>
                        <span style={descriptionText}>
                            {lasts === "roll"
                                ? "Best for roll potions like Warp. The routine waits until the icon leaves the buff bar. Only needed when a routine waits for this potion to end."
                                : "The routine waits this long after each use. Only needed when a routine waits for this potion to end."}
                        </span>
                    </Step>

                    <div style={{ ...block, display: "flex", flexDirection: "column", gap: 6, opacity: mayTest ? 1 : 0.6 }}>
                        <Checkbox
                            value={testItem && mayTest}
                            disabled={!mayTest}
                            onChange={(_, v) => setTestItem(v)}
                            size={20}
                        >
                            <span style={{ ...labelText, color: COLORS.text, fontWeight: 600 }}>Test item</span>
                        </Checkbox>
                        <span style={{ ...descriptionText, paddingLeft: 30 }}>
                            {mayTest ? "Safe to use up while testing. Test runs only accept test items." : `${TEST_ITEMS_NOTE}.`}
                        </span>
                    </div>

                    <div style={{ minHeight: 18 }}>
                        {error && <span style={{ color: COLORS.danger, fontSize: 13 }}>{error}</span>}
                    </div>
                </fieldset>
            </ModalContent>

            <ModalFooter className="vc-sora-modal-footer">
                <div style={{ display: "flex", alignItems: "center", gap: 8, width: "100%" }}>
                    {item && !item.origin && <Button size="small" variant="dangerSecondary" onClick={() => confirmDeleteItem(item, modalProps.onClose)}>Delete</Button>}
                    {item?.origin === "changed" && <Button size="small" variant="dangerSecondary" onClick={() => confirmResetItem(item, modalProps.onClose)}>Reset to built-in</Button>}
                    <span style={{ flex: 1 }} />
                    {locked
                        ? (
                            <>
                                <Button size="small" variant="secondary" onClick={retakeIcon}>Retake icon</Button>
                                <Button size="small" variant="secondary" onClick={modalProps.onClose}>Close</Button>
                                <Button size="small" variant="primary" onClick={() => setLocked(false)}>Change</Button>
                            </>
                        )
                        : (
                            <>
                                <Button size="small" variant="secondary" onClick={modalProps.onClose}>Cancel</Button>
                                <Button size="small" variant="primary" onClick={save}>Save item</Button>
                            </>
                        )}
                </div>
            </ModalFooter>
        </ModalRoot>
    );
}

export function openItemEditor(item?: Item): void {
    openModal(p => <ItemEditor modalProps={p} item={item} />);
}
