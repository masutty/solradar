/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Button } from "@components/Button";
import { FormSwitch } from "@components/FormSwitch";
import { React, TextInput } from "@webpack/common";

import { buffTilePx } from "../../services/automation/layout";
import { Area, AutomationStore, Condition, ImageRef, OnFail, Spot, TextRef } from "../../stores/AutomationStore";
import { DropSelect } from "../ui/DropSelect";
import { COLORS, descriptionText, labelText } from "../ui/styles";
import { openPicker } from "./PickerModal";

const row: React.CSSProperties = { display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" };

export function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode; }) {
    return (
        <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <span style={labelText}>{label}</span>
            {children}
            {hint && <span style={descriptionText}>{hint}</span>}
        </div>
    );
}

export function Select<T extends string>({ value, options, onChange }: { value: T; options: [T, string][]; onChange: (v: T) => void; }) {
    return (
        <div style={{ minWidth: 190 }}>
            <DropSelect value={value} options={options.map(([v, label]) => ({ value: v, label }))} onChange={onChange} />
        </div>
    );
}

export function NumberField({ label, hint, value, unit, onChange }: { label: string; hint?: string; value: number; unit?: string; onChange: (n: number) => void; }) {
    const [text, setText] = React.useState(String(value));
    // Follows outside changes, such as selecting another step
    React.useEffect(() => { setText(String(value)); }, [value]);

    return (
        <Field label={label} hint={hint}>
            <div style={row}>
                <div style={{ width: 110 }}>
                    <TextInput
                        value={text}
                        onChange={v => {
                            setText(v);
                            const n = Number(v);
                            if (v.trim() !== "" && Number.isFinite(n)) onChange(n);
                        }}
                    />
                </div>
                {unit && <span style={descriptionText}>{unit}</span>}
            </div>
        </Field>
    );
}

const pct = (n: number) => `${Math.round(n * 10) / 10}%`;

// Keeps the slot flag, which a pick does not know about
const keepSlot = <T extends { slot?: true; }>(old: T, picked: Omit<T, "slot">): T => (old.slot ? { ...picked, slot: true } : picked) as T;

function SlotSwitch({ value, onChange }: { value?: true; onChange: (v: true | undefined) => void; }) {
    return (
        <FormSwitch
            title="Follows the found slot"
            description="Moves to the slot that Find item slot found."
            value={!!value}
            onChange={v => onChange(v ? true : undefined)}
            hideBorder
        />
    );
}

export function SpotField({ label, spot, canSlot = true, onChange }: { label: string; spot: Spot; canSlot?: boolean; onChange: (s: Spot) => void; }) {
    const pick = async () => {
        const res = await openPicker({ mode: "spot", title: label, initial: spot });
        if (res && "spot" in res && !("rgb" in res)) onChange(keepSlot(spot, res.spot));
    };

    return (
        <Field label={label}>
            <div style={row}>
                <span style={descriptionText}>{pct(spot.x)}, {pct(spot.y)}</span>
                <Button size="small" variant="secondary" onClick={pick}>Pick on screen</Button>
            </div>
            {canSlot && <SlotSwitch value={spot.slot} onChange={slot => onChange({ x: spot.x, y: spot.y, ...(slot && { slot }) })} />}
        </Field>
    );
}

export function AreaField({ label, hint, area, canSlot = true, onChange }: { label: string; hint?: string; area: Area; canSlot?: boolean; onChange: (a: Area) => void; }) {
    const pick = async () => {
        const res = await openPicker({ mode: "area", title: label, initial: area });
        if (res && "area" in res) onChange(keepSlot(area, res.area));
    };

    return (
        <Field label={label} hint={hint}>
            <div style={row}>
                <span style={descriptionText}>{pct(area.x)}, {pct(area.y)}, {pct(area.w)} wide, {pct(area.h)} high</span>
                <Button size="small" variant="secondary" onClick={pick}>Pick on screen</Button>
            </div>
            {canSlot && <SlotSwitch value={area.slot} onChange={slot => onChange({ x: area.x, y: area.y, w: area.w, h: area.h, ...(slot && { slot }) })} />}
        </Field>
    );
}

/** Like AreaField, for a spot the user must still pick. Shows "Needs spot" until then. */
export function PickAreaField({ label, hint, area, onChange }: { label: string; hint?: string; area?: Area; onChange: (a: Area) => void; }) {
    const pick = async () => {
        const res = await openPicker({ mode: "area", title: label, initial: area });
        if (res && "area" in res) onChange(res.area);
    };

    return (
        <Field label={label} hint={hint}>
            <div style={row}>
                {area
                    ? <span style={descriptionText}>{pct(area.x)}, {pct(area.y)}, {pct(area.w)} wide, {pct(area.h)} high</span>
                    : <span style={{ color: COLORS.warning, fontSize: 13 }}>Needs spot</span>}
                <Button size="small" variant="secondary" onClick={pick}>{area ? "Pick again" : "Pick on screen"}</Button>
            </div>
        </Field>
    );
}

type TextKind = "literal" | "search" | "name" | "amount";
const textKind = (t: TextRef): TextKind => "literal" in t ? "literal" : t.item;

export function TextRefField({ label, value, onChange }: { label: string; value: TextRef; onChange: (t: TextRef) => void; }) {
    const kind = textKind(value);

    return (
        <Field label={label}>
            <div style={row}>
                <Select<TextKind>
                    value={kind}
                    options={[["literal", "This text"], ["search", "The item's search text"], ["name", "The item's name"], ["amount", "The amount to use"]]}
                    onChange={k => onChange(k === "literal" ? { literal: "" } : { item: k })}
                />
                {"literal" in value && <div style={{ flex: 1, minWidth: 160 }}><TextInput value={value.literal} onChange={literal => onChange({ literal })} /></div>}
            </div>
        </Field>
    );
}

export const hasPicture = (ref: ImageRef) => "item" in ref || !!ref.png;

// `inGrid`: the picture is looked for in buff tiles, so it is resized to the tile at the run's window size
export function ImageRefField({ label, value, onChange, inGrid }: { label: string; value: ImageRef; onChange: (i: ImageRef) => void; inGrid?: boolean; }) {
    const pick = async () => {
        const res = await openPicker({ mode: "picture", title: label });
        if (!res || !("png" in res)) return;
        const templateId = "templateId" in value ? value.templateId : crypto.randomUUID();
        onChange({ templateId, png: res.png, tilePx: inGrid ? buffTilePx(AutomationStore.layout(), res.size) : undefined });
    };

    return (
        <Field label={label}>
            <div style={row}>
                <Select<"picture" | "icon">
                    value={"item" in value ? "icon" : "picture"}
                    options={[["picture", "A picture"], ["icon", "The item's buff icon"]]}
                    onChange={k => onChange(k === "icon" ? { item: "icon" } : { templateId: crypto.randomUUID() })}
                />
                {"templateId" in value && (
                    <>
                        {value.png
                            ? <img src={`data:image/png;base64,${value.png}`} style={{ height: 28, imageRendering: "pixelated", borderRadius: 4 }} />
                            : <span style={{ color: COLORS.warning, fontSize: 13 }}>Needs picture</span>}
                        <Button size="small" variant="secondary" onClick={pick}>{value.png ? "Pick again" : "Pick on screen"}</Button>
                    </>
                )}
            </div>
        </Field>
    );
}

export function OnFailField({ value, onChange }: { value: OnFail; onChange: (o: OnFail) => void; }) {
    return (
        <Field label="If it fails" hint={value.action === "retry" ? "Goes back, then tries again. Stops when the tries run out." : undefined}>
            <div style={row}>
                <Select<OnFail["action"]>
                    value={value.action}
                    options={[["stop", "Stop the run"], ["retry", "Try again"], ["skip", "Skip the step"], ["nextRound", "Go to the next round"]]}
                    onChange={action => onChange({ ...value, action })}
                />
                <div style={{ flex: 1, minWidth: 160 }}>
                    <TextInput value={value.reason} placeholder="Reason, shown in the log" onChange={reason => onChange({ ...value, reason })} />
                </div>
            </div>
            {value.action === "retry" && (
                <div style={row}>
                    <NumberField label="Tries" value={value.retries ?? 1} onChange={retries => onChange({ ...value, retries })} />
                    <NumberField label="Steps to go back" value={value.backSteps ?? 0} onChange={backSteps => onChange({ ...value, backSteps })} />
                </div>
            )}
        </Field>
    );
}

const DEFAULT_CONDITION: Condition = { area: { x: 45, y: 24, w: 10, h: 4 }, text: { literal: "" }, present: true };

export function ConditionField({ value, onChange }: { value?: Condition; onChange: (c: Condition | undefined) => void; }) {
    return (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <FormSwitch
                title="Only if"
                description="Skips the step unless this holds on a fresh look at the screen."
                value={!!value}
                onChange={on => onChange(on ? DEFAULT_CONDITION : undefined)}
                hideBorder
            />
            {value && (
                <>
                    <AreaField label="Look here" area={value.area} canSlot={false} onChange={area => onChange({ ...value, area })} />
                    <Field label="Look for">
                        <Select<"text" | "image">
                            value={value.image ? "image" : "text"}
                            options={[["text", "Text"], ["image", "A picture"]]}
                            onChange={k => onChange({ area: value.area, present: value.present, ...(k === "text" ? { text: { literal: "" } } : { image: { templateId: crypto.randomUUID() } }) })}
                        />
                    </Field>
                    {value.image
                        ? <ImageRefField label="Picture" value={value.image} onChange={image => onChange({ ...value, image })} />
                        : value.text && <TextRefField label="Text" value={value.text} onChange={text => onChange({ ...value, text })} />}
                    <Field label="It must be">
                        <Select<"present" | "absent">
                            value={value.present ? "present" : "absent"}
                            options={[["present", "There"], ["absent", "Not there"]]}
                            onChange={k => onChange({ ...value, present: k === "present" })}
                        />
                    </Field>
                </>
            )}
        </div>
    );
}
