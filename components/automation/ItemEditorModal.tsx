/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import "../ui/modal.css";

import { Button } from "@components/Button";
import { Heading } from "@components/Heading";
import { Paragraph } from "@components/Paragraph";
import { Alerts, React, TextInput } from "@webpack/common";

import { isTestItemName, normalizeDescribe, TEST_ITEMS_NOTE } from "../../services/automation/match";
import { readSelectedInfo } from "../../services/automation/teach";
import { settings } from "../../settings";
import { AutomationStore, Item } from "../../stores/AutomationStore";
import { ModalContent, ModalFooter, ModalHeader, ModalProps, ModalRoot, ModalSize, openModal } from "../ui/LegacyModal";
import { badge, COLORS, descriptionText } from "../ui/styles";
import { openBuffPicker } from "./BuffPickerModal";
import { openPicker } from "./PickerModal";

function Step({ n, done, title, children }: { n: number; done: boolean; title: string; children: React.ReactNode; }) {
    return (
        <div style={{ display: "flex", gap: 14 }}>
            <span style={badge(done)}>{done ? "✓" : n}</span>
            <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 8 }}>
                <span style={{ color: COLORS.text, fontSize: 15, fontWeight: 600 }}>{title}</span>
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

// The search text and the name to read are the name, unless the item says otherwise
const differing = (value: string | undefined, name: string | undefined) => value && value !== name ? value : "";

function ItemEditor({ modalProps, item }: { modalProps: ModalProps; item?: Item; }) {
    const [name, setName] = React.useState(item?.name ?? "");
    const [search, setSearch] = React.useState(differing(item?.search, item?.name));
    const [readName, setReadName] = React.useState(differing(item?.readName, item?.name));
    const [advanced, setAdvanced] = React.useState(!!(search || readName));
    const [describe, setDescribe] = React.useState(item?.describe ?? "");
    const [icon, setIcon] = React.useState(item?.icon);
    const [lasts, setLasts] = React.useState<Item["lasts"]>(item?.lasts ?? "roll");
    const [duration, setDuration] = React.useState(String(item?.durationSec ?? ""));
    const [testItem, setTestItem] = React.useState(item?.testItem ?? false);
    const [error, setError] = React.useState<string | null>(null);
    const [justRead, setJustRead] = React.useState(false);

    const pickIconFromBar = async () => {
        const png = await openBuffPicker();
        if (png) setIcon(png);
    };

    const pickIcon = async () => {
        const res = await openPicker({ mode: "picture", title: "Pick the buff icon" });
        if (res && "png" in res) setIcon(res.png);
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
        if (lasts === "timer" && !(durationSec > 0)) return setError("Enter how many seconds one lasts.");

        const wanted = normalizeDescribe(describe);
        const clash = wanted && AutomationStore.get().items.find(i => i.id !== item?.id && i.describe && normalizeDescribe(i.describe) === wanted);
        if (clash) return setError(`${clash.name} already has this description. Select this item in the game and read it again.`);

        AutomationStore.saveItem({
            id: item?.id ?? crypto.randomUUID(),
            name: shownName,
            search: search.trim() || shownName,
            readName: readName.trim() || shownName,
            icon,
            lasts,
            durationSec: lasts === "timer" ? durationSec : undefined,
            describe: describe.trim() || undefined,
            testItem: testItem && mayTest,
        });
        modalProps.onClose();
    };

    return (
        <ModalRoot {...modalProps} size={ModalSize.MEDIUM}>
            <ModalHeader className="vc-sora-modal-header vc-sora-modal-header-tall">
                <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 2 }}>
                    <Heading tag="h2" className="vc-sora-modal-title" style={{ margin: 0 }}>{item ? "Edit item" : "Add item"}</Heading>
                    <span style={descriptionText}>Teach the routine one potion. Have Roblox open on your inventory.</span>
                </div>
            </ModalHeader>

            <ModalContent>
                <div style={{ display: "flex", flexDirection: "column", gap: 18, padding: "12px 0" }}>
                    <Step n={1} done={!!shownName} title="Its name in the game">
                        <TextInput value={name} placeholder="Heavenly Potion" onChange={setName} />
                        <span style={descriptionText}>The routine searches this and checks the slot shows it.</span>
                        <div>
                            <Button size="small" variant="secondary" onClick={() => setAdvanced(a => !a)}>
                                {advanced ? "Hide advanced" : "Advanced"}
                            </Button>
                        </div>
                        {advanced && (
                            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                                <span style={descriptionText}>Search text: typed in the inventory search box to find the item. Empty uses the name.</span>
                                <TextInput value={search} placeholder={shownName || "Heavenly"} onChange={setSearch} />
                                <span style={descriptionText}>Name to read: the whole name the game shows for the selected item. It must match, or nothing is used. Empty uses the name.</span>
                                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                                    <div style={{ flex: 1 }}><TextInput value={readName} placeholder={shownName || "Heavenly Potion"} onChange={setReadName} /></div>
                                    <Button size="small" variant="secondary" onClick={pickName}>Pick on screen</Button>
                                </div>
                            </div>
                        )}
                    </Step>

                    <Step n={2} done={!!describe.trim()} title="Its description">
                        <span style={descriptionText}>Click the item in Roblox, then press Read. It tells this potion apart from look-alikes such as Warp Potion II.</span>
                        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                            <div style={{ flex: 1 }}><TextInput value={describe} placeholder="Gives you 1 minute of [Lucky]" onChange={v => { setDescribe(v); setJustRead(false); }} /></div>
                            <Button size="small" variant="secondary" onClick={readDescription}>{describe.trim() ? "Read again" : "Read from game"}</Button>
                        </div>
                        {justRead && <span style={descriptionText}>Check that this is the line of {shownName || "this item"}, selected in the game.</span>}
                    </Step>

                    <Step n={3} done={!!icon} title="Its buff icon">
                        <span style={descriptionText}>Use one in the game, then pick its icon from the buff bar. It tells when the effect is over.</span>
                        <div style={{ display: "flex", alignItems: "center", gap: 10, minHeight: 44 }}>
                            {icon && <img src={`data:image/png;base64,${icon}`} style={{ height: 44, imageRendering: "pixelated", borderRadius: 6 }} />}
                            <Button size="small" variant="secondary" onClick={pickIconFromBar}>{icon ? "Pick again" : "Pick from buff bar"}</Button>
                            <Button size="small" variant="secondary" onClick={pickIcon}>Pick by hand</Button>
                            {icon && <Button size="small" variant="secondary" onClick={() => setIcon(undefined)}>Remove</Button>}
                        </div>
                    </Step>

                    <Step n={4} done={lasts === "roll" || durationSec > 0} title="How long it lasts">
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
                                ? "Best for roll potions like Warp. The routine waits until the icon leaves the buff bar."
                                : "The routine waits this long after each use."}
                        </span>
                    </Step>

                    <label style={{ display: "flex", gap: 10, alignItems: "center", paddingLeft: 40, color: COLORS.text, fontSize: 14, opacity: mayTest ? 1 : 0.6 }}>
                        <input
                            type="checkbox"
                            disabled={!mayTest}
                            checked={testItem && mayTest}
                            onChange={e => setTestItem(e.target.checked)}
                            style={{ width: 18, height: 18, flexShrink: 0 }}
                        />
                        <span>
                            Test item <span style={descriptionText}>{mayTest ? "Safe to use up while testing. Test runs only accept test items." : `${TEST_ITEMS_NOTE}.`}</span>
                        </span>
                    </label>

                    <div style={{ minHeight: 18 }}>
                        {error && <span style={{ color: COLORS.danger, fontSize: 13 }}>{error}</span>}
                    </div>
                </div>
            </ModalContent>

            <ModalFooter className="vc-sora-modal-footer">
                <div style={{ display: "flex", alignItems: "center", gap: 8, width: "100%" }}>
                    {item && <Button size="small" variant="dangerSecondary" onClick={() => confirmDeleteItem(item, modalProps.onClose)}>Delete</Button>}
                    <span style={{ flex: 1 }} />
                    <Button size="small" variant="secondary" onClick={modalProps.onClose}>Cancel</Button>
                    <Button size="small" variant="primary" onClick={save}>Save item</Button>
                </div>
            </ModalFooter>
        </ModalRoot>
    );
}

export function openItemEditor(item?: Item): void {
    openModal(p => <ItemEditor modalProps={p} item={item} />);
}
