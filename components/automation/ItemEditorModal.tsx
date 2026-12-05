/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import "../ui/modal.css";

import { Button } from "@components/Button";
import { FormSwitch } from "@components/FormSwitch";
import { Heading } from "@components/Heading";
import { React, TextInput } from "@webpack/common";

import { isTestItemName, normalizeDescribe, TEST_ITEMS_NOTE } from "../../services/automation/match";
import { readSelectedInfo } from "../../services/automation/teach";
import { settings } from "../../settings";
import { AutomationStore, Item } from "../../stores/AutomationStore";
import { ModalContent, ModalFooter, ModalHeader, ModalProps, ModalRoot, ModalSize, openModal } from "../ui/LegacyModal";
import { COLORS, descriptionText, labelText } from "../ui/styles";
import { openBuffPicker } from "./BuffPickerModal";
import { openPicker } from "./PickerModal";

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode; }) {
    return (
        <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <span style={labelText}>{label}</span>
            {children}
            {hint && <span style={descriptionText}>{hint}</span>}
        </div>
    );
}

function ItemEditor({ modalProps, item }: { modalProps: ModalProps; item?: Item; }) {
    const [name, setName] = React.useState(item?.name ?? "");
    const [search, setSearch] = React.useState(item?.search ?? "");
    const [readName, setReadName] = React.useState(item?.readName ?? "");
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

    const mayTest = isTestItemName(readName.trim() || name.trim());

    const save = () => {
        const durationSec = Number(duration);
        if (!name.trim()) return setError("Give the item a name.");
        if (!search.trim()) return setError("Enter the text to search for in the inventory.");
        if (!(readName.trim() || name.trim())) return setError("Enter the name to read.");
        if (lasts === "timer" && !(durationSec > 0)) return setError("Enter how many seconds one lasts.");

        const wanted = normalizeDescribe(describe);
        const clash = wanted && AutomationStore.get().items.find(i => i.id !== item?.id && i.describe && normalizeDescribe(i.describe) === wanted);
        if (clash) return setError(`${clash.name} already has this description. Select this item in the game and read it again.`);

        AutomationStore.saveItem({
            id: item?.id ?? crypto.randomUUID(),
            name: name.trim(),
            search: search.trim(),
            readName: readName.trim() || name.trim(),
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
                <Heading tag="h2" className="vc-sora-modal-title" style={{ margin: 0, flex: 1 }}>{item ? "Edit item" : "New item"}</Heading>
            </ModalHeader>

            <ModalContent>
                <div style={{ display: "flex", flexDirection: "column", gap: 14, padding: "12px 0" }}>
                    <Field label="Name">
                        <TextInput value={name} placeholder="Heavenly Potion" onChange={setName} />
                    </Field>
                    <Field label="Search text" hint="Typed in the inventory search box to find the item.">
                        <TextInput value={search} placeholder="Heavenly" onChange={setSearch} />
                    </Field>
                    <Field label="Name to read" hint="The whole name the game shows for the selected item. It must match, or nothing is used. Leave it empty to use the name.">
                        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                            <div style={{ flex: 1 }}><TextInput value={readName} placeholder={name || "Heavenly Potion"} onChange={setReadName} /></div>
                            <Button size="small" variant="secondary" onClick={pickName}>Pick on screen</Button>
                        </div>
                    </Field>
                    <Field label="Description (first line)" hint="As the details panel shows it with this item selected, such as Gives you 1 minute of [Lucky]. Every Use first checks it.">
                        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                            <div style={{ flex: 1 }}><TextInput value={describe} placeholder="Gives you 1 minute of [Lucky]" onChange={v => { setDescribe(v); setJustRead(false); }} /></div>
                            <Button size="small" variant="secondary" onClick={readDescription}>Read from game</Button>
                        </div>
                    </Field>
                    {justRead && <span style={descriptionText}>Check that this is the line of {name.trim() || "this item"}, selected in the game.</span>}
                    <Field label="Buff icon" hint="The icon the effect shows in the buff bar. It tells when a round is over.">
                        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                            {icon && <img src={`data:image/png;base64,${icon}`} style={{ height: 28, imageRendering: "pixelated", borderRadius: 4 }} />}
                            <Button size="small" variant="secondary" onClick={pickIconFromBar}>Pick from buff bar</Button>
                            <Button size="small" variant="secondary" onClick={pickIcon}>Pick by hand</Button>
                            {icon && <Button size="small" variant="secondary" onClick={() => setIcon(undefined)}>Remove</Button>}
                        </div>
                    </Field>
                    <Field label="How long it lasts">
                        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                            <select
                                value={lasts}
                                onChange={e => setLasts(e.target.value as Item["lasts"])}
                                style={{ background: "var(--background-mod-subtle)", color: COLORS.label, border: "1px solid var(--background-mod-normal)", borderRadius: 4, padding: "6px 8px", fontSize: 13 }}
                            >
                                <option value="roll">One roll</option>
                                <option value="timer">A timer</option>
                            </select>
                            {lasts === "timer" && (
                                <>
                                    <div style={{ width: 90 }}><TextInput value={duration} placeholder="300" onChange={setDuration} /></div>
                                    <span style={descriptionText}>seconds</span>
                                </>
                            )}
                        </div>
                    </Field>
                    <FormSwitch
                        title="Test item"
                        description={mayTest
                            ? "Safe to use up while testing. Test runs only accept test items."
                            : `${TEST_ITEMS_NOTE}.`}
                        disabled={!mayTest}
                        value={testItem && mayTest}
                        onChange={setTestItem}
                        hideBorder
                    />
                    {error && <span style={{ color: COLORS.danger, fontSize: 13 }}>{error}</span>}
                </div>
            </ModalContent>

            <ModalFooter className="vc-sora-modal-footer">
                <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, width: "100%" }}>
                    <Button size="small" variant="secondary" onClick={modalProps.onClose}>Cancel</Button>
                    <Button size="small" variant="primary" onClick={save}>Save</Button>
                </div>
            </ModalFooter>
        </ModalRoot>
    );
}

export function openItemEditor(item?: Item): void {
    openModal(p => <ItemEditor modalProps={p} item={item} />);
}
