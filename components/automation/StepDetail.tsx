/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Button } from "@components/Button";
import { FormSwitch } from "@components/FormSwitch";
import { React, TextInput } from "@webpack/common";

import { Step } from "../../stores/AutomationStore";
import { COLORS } from "../ui/styles";
import { openPicker } from "./PickerModal";
import { KIND_LABEL, needsPicture } from "./stepInfo";
import { AreaField, ConditionField, Field, ImageRefField, NumberField, OnFailField, Select, SpotField, TextRefField } from "./StepFields";

type Patch = (p: Partial<Step>) => void;

function NoSpend({ step, onChange }: { step: Step & { noSpend?: true; }; onChange: Patch; }) {
    return (
        <FormSwitch
            title="Does not spend the item"
            description="Only for steps after the item check that cannot use the item."
            value={!!step.noSpend}
            onChange={v => onChange({ noSpend: v ? true : undefined } as Partial<Step>)}
            hideBorder
        />
    );
}

function ColorField({ step, onChange }: { step: Extract<Step, { kind: "checkColor"; }>; onChange: Patch; }) {
    const pick = async () => {
        const res = await openPicker({ mode: "color", title: "Pick the color", initial: step.point });
        if (res && "rgb" in res) onChange({ point: res.spot, color: res.rgb });
    };

    return (
        <Field label="Color at the spot" hint="The spot and its color are picked together.">
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <i style={{ width: 18, height: 18, borderRadius: 4, background: step.color, border: "1px solid var(--background-mod-strong)" }} />
                <div style={{ width: 120 }}><TextInput value={step.color} onChange={color => onChange({ color })} /></div>
                <Button size="small" variant="secondary" onClick={pick}>Pick on screen</Button>
            </div>
        </Field>
    );
}

function Body({ step, slots, onChange }: { step: Step; slots: boolean; onChange: Patch; }) {
    switch (step.kind) {
        case "click":
            return (
                <>
                    <SpotField label="Where to click" canSlot={slots} spot={step.spot} onChange={spot => onChange({ spot })} />
                    <NumberField label="Wait after" value={step.afterMs} unit="ms" onChange={afterMs => onChange({ afterMs })} />
                    <NoSpend step={step} onChange={onChange} />
                </>
            );
        case "clickIfSeen":
            return (
                <>
                    <AreaField label="Look here" canSlot={slots} area={step.area} onChange={area => onChange({ area })} />
                    <ImageRefField label="Picture to click" value={step.image} onChange={image => onChange({ image })} />
                    <NumberField label="Match" hint="0 to 1. Higher is stricter." value={step.minScore} onChange={minScore => onChange({ minScore })} />
                    <NoSpend step={step} onChange={onChange} />
                </>
            );
        case "type":
            return (
                <>
                    <TextRefField label="Text to type" value={step.text} onChange={text => onChange({ text })} />
                    <FormSwitch title="Clear the box first" value={step.clearFirst} onChange={clearFirst => onChange({ clearFirst })} hideBorder />
                    <FormSwitch title="Press Enter after" value={step.enterAfter} onChange={enterAfter => onChange(enterAfter ? { enterAfter } : { enterAfter, noSpend: undefined })} hideBorder />
                    {step.enterAfter && <NoSpend step={step} onChange={onChange} />}
                </>
            );
        case "key":
            return (
                <>
                    <Field label="Key" hint="Escape, Enter, or the name of a key.">
                        <TextInput value={step.key} onChange={key => onChange({ key })} />
                    </Field>
                    <NoSpend step={step} onChange={onChange} />
                </>
            );
        case "wait":
            return <NumberField label="Wait" value={step.ms} unit="ms" onChange={ms => onChange({ ms })} />;
        case "waitText":
            return (
                <>
                    <AreaField label="Read here" canSlot={slots} area={step.area} onChange={area => onChange({ area })} />
                    <TextRefField label="Wait for text" value={step.text} onChange={text => onChange({ text })} />
                    <NumberField label="Give up after" value={step.timeoutMs} unit="ms" onChange={timeoutMs => onChange({ timeoutMs })} />
                    <OnFailField value={step.onFail} onChange={onFail => onChange({ onFail })} />
                </>
            );
        case "checkText":
            return (
                <>
                    <AreaField label="Read here" canSlot={slots} area={step.area} onChange={area => onChange({ area })} />
                    <TextRefField label="Must read" value={step.text} onChange={text => onChange({ text })} />
                    <FormSwitch
                        title="Click to fix it"
                        description="Clicks this spot once, then reads again, before the failure applies."
                        value={!!step.fixBySpot}
                        onChange={on => onChange(on ? { fixBySpot: { x: 50, y: 50 } } : { fixBySpot: undefined, noSpend: undefined })}
                        hideBorder
                    />
                    {step.fixBySpot && (
                        <>
                            <SpotField label="Where to click" canSlot={slots} spot={step.fixBySpot} onChange={fixBySpot => onChange({ fixBySpot })} />
                            <NoSpend step={step} onChange={onChange} />
                        </>
                    )}
                    <OnFailField value={step.onFail} onChange={onFail => onChange({ onFail })} />
                </>
            );
        case "checkColor":
            return (
                <>
                    <ColorField step={step} onChange={onChange} />
                    <NumberField label="Allowed difference" hint="Higher accepts colors that are further away." value={step.tolerance} onChange={tolerance => onChange({ tolerance })} />
                    <OnFailField value={step.onFail} onChange={onFail => onChange({ onFail })} />
                </>
            );
        case "waitImage":
            return (
                <>
                    <AreaField label="Look here" canSlot={slots} area={step.area} onChange={area => onChange({ area })} />
                    <ImageRefField label="Picture" value={step.image} inGrid={!!step.grid} onChange={image => onChange({ image })} />
                    <Field label="Wait until it is">
                        <Select<"seen" | "gone"> value={step.until} options={[["seen", "Seen"], ["gone", "Gone"]]} onChange={until => onChange({ until })} />
                    </Field>
                    <NumberField label="Match" hint="0 to 1. Higher is stricter." value={step.minScore} onChange={minScore => onChange({ minScore })} />
                    <NumberField label="Give up after" hint="0 waits with no limit." value={step.timeoutMs} unit="ms" onChange={timeoutMs => onChange({ timeoutMs })} />
                    <FormSwitch
                        title="Check each cell of a row"
                        description="Compares the picture only at each cell, not over the whole area."
                        value={!!step.grid}
                        onChange={on => onChange({ grid: on ? { first: { x: 90, y: 95 }, pitchX: -3, cells: 10 } : undefined })}
                        hideBorder
                    />
                    {step.grid && (
                        <>
                            <SpotField label="First cell" spot={step.grid.first} canSlot={false} onChange={first => onChange({ grid: { ...step.grid!, first } })} />
                            <NumberField label="Cell distance" hint="Percent from one cell to the next. Negative goes left." value={step.grid.pitchX} onChange={pitchX => onChange({ grid: { ...step.grid!, pitchX } })} />
                            <NumberField label="Cells" value={step.grid.cells} onChange={cells => onChange({ grid: { ...step.grid!, cells } })} />
                        </>
                    )}
                    <OnFailField value={step.onFail} onChange={onFail => onChange({ onFail })} />
                </>
            );
        case "waitChange":
            return (
                <>
                    <AreaField label="Watch here" canSlot={slots} area={step.area} onChange={area => onChange({ area })} />
                    <NumberField label="Give up after" value={step.timeoutMs} unit="ms" onChange={timeoutMs => onChange({ timeoutMs })} />
                    <OnFailField value={step.onFail} onChange={onFail => onChange({ onFail })} />
                </>
            );
        case "findSlot":
            return (
                <>
                    <AreaField label="Name of the first slot" area={step.nameArea} canSlot={false} onChange={nameArea => onChange({ nameArea })} />
                    <SpotField label="Where to click the first slot" spot={step.clickSpot} canSlot={false} onChange={clickSpot => onChange({ clickSpot })} />
                    <NumberField label="Slot distance" hint="Percent from one slot to the next." value={step.pitchX} onChange={pitchX => onChange({ pitchX })} />
                    <NumberField label="Slots to read" value={step.count} onChange={count => onChange({ count })} />
                    <TextRefField label="Slot name" value={step.text} onChange={text => onChange({ text })} />
                    <NumberField label="Give up after" value={step.timeoutMs} unit="ms" onChange={timeoutMs => onChange({ timeoutMs })} />
                    <OnFailField value={step.onFail} onChange={onFail => onChange({ onFail })} />
                </>
            );
    }
}

export function StepDetail({ step, slots, onChange }: { step: Step; slots: boolean; onChange: (step: Step) => void; }) {
    const patch: Patch = p => {
        const next = { ...step, ...p } as Step;
        // An undefined value means the field is off, so it must not stay in the stored step
        for (const key of Object.keys(next) as (keyof Step)[]) if (next[key] === undefined) delete next[key];
        onChange(next);
    };

    return (
        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <span style={{ fontSize: 16, fontWeight: 600, color: COLORS.text }}>{KIND_LABEL[step.kind]}</span>
                {needsPicture(step) && <span style={{ color: COLORS.warning, fontSize: 13 }}>Needs picture</span>}
            </div>
            <Body step={step} slots={slots} onChange={patch} />
            <ConditionField value={step.when} onChange={when => patch({ when })} />
        </div>
    );
}
