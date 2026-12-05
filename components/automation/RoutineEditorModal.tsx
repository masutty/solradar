/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import "../ui/modal.css";

import { Button } from "@components/Button";
import { Heading } from "@components/Heading";
import { React, TextInput } from "@webpack/common";

import { routineProblem, stopRoutineRun, testRoutineFull, testRoutineOnce, useRoutineRun } from "../../services/automation/AutomationRunner";
import { isTestItemName, TEST_ITEMS_NOTE } from "../../services/automation/match";
import { settings } from "../../settings";
import { AutomationStore, Routine, Step, useAutomation } from "../../stores/AutomationStore";
import { DragHandle } from "../ui/DragHandle";
import { ModalContent, ModalFooter, ModalHeader, ModalProps, ModalRoot, ModalSize, openModal } from "../ui/LegacyModal";
import { COLORS, descriptionText, labelText } from "../ui/styles";
import { Block, BLOCKS, describeStep, Kind, KIND_LABEL, KINDS_BY_BLOCK, needsPicture, newStep } from "./stepInfo";
import { StepDetail } from "./StepDetail";
import { PickAreaField } from "./StepFields";

type Loop = NonNullable<Routine["loop"]>;
type Selected = { block: Block; index: number; };

const EMPTY_LOOP: Loop = { guards: [], perItem: [], afterRound: [] };

const getList = (r: Routine, block: Block): Step[] => block === "before" ? r.before : r.loop?.[block] ?? [];

const withList = (r: Routine, block: Block, list: Step[]): Routine =>
    block === "before" ? { ...r, before: list } : { ...r, loop: { ...(r.loop ?? EMPTY_LOOP), [block]: list } as Loop };

// The same check for Save and Test once
function validate(r: Routine): string | null {
    if (!r.name.trim()) return "Give the routine a name.";
    return routineProblem(r);
}

function AddStep({ block, onAdd }: { block: Block; onAdd: (kind: Kind) => void; }) {
    return (
        <select
            value=""
            onChange={e => e.target.value && onAdd(e.target.value as Kind)}
            style={{ background: "var(--background-mod-subtle)", color: COLORS.label, border: "1px solid var(--background-mod-normal)", borderRadius: 4, padding: "4px 8px", fontSize: 12 }}
        >
            <option value="">Add step</option>
            {KINDS_BY_BLOCK[block].map(k => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
        </select>
    );
}

function StepRow({ step, block, index, selected, onSelect, onDragStart, onMove }: {
    step: Step; block: Block; index: number; selected: boolean;
    onSelect: () => void; onDragStart: (e: React.PointerEvent<HTMLDivElement>) => void; onMove: (by: number) => void;
}) {
    return (
        <div
            data-step-row
            data-block={block}
            data-index={index}
            onClick={onSelect}
            style={{
                display: "flex", alignItems: "center", gap: 8, padding: "6px 8px", borderRadius: 6, cursor: "pointer",
                background: selected ? "var(--background-mod-strong)" : "var(--background-mod-subtle)",
            }}
        >
            <DragHandle label="Reorder step" visible onPointerDownHandle={onDragStart} onMoveUp={() => onMove(-1)} onMoveDown={() => onMove(1)} />
            <div style={{ display: "flex", flexDirection: "column", minWidth: 0, flex: 1 }}>
                <span style={{ ...labelText, fontSize: 13 }}>{KIND_LABEL[step.kind]}{step.when && <span style={descriptionText}> (only if)</span>}</span>
                <span style={{ ...descriptionText, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{describeStep(step)}</span>
            </div>
            {needsPicture(step) && <span style={{ color: COLORS.warning, fontSize: 11, flexShrink: 0 }}>Needs picture</span>}
        </div>
    );
}

function TestOnce({ routine, dirty }: { routine: Routine; dirty: boolean; }) {
    const { items } = useAutomation();
    const run = useRoutineRun();
    const tests = items.filter(i => i.testItem && isTestItemName(i.readName));
    const [pick, setPick] = React.useState("");
    const [error, setError] = React.useState<string | null>(null);
    const chosen = tests.find(i => i.id === pick) ?? tests[0];
    const running = run.status === "running";

    const test = async (rounds: number) => {
        if (!chosen) return;
        const reason = validate(routine) ?? (settings.store.inputAutomationEnabled ? null : "Turn on Input automation first.");
        if (reason) return setError(reason);
        setError(null);
        // The runner reads the stored routine, so unsaved changes are saved first
        if (dirty) AutomationStore.saveRoutine({ ...routine, name: routine.name.trim() });
        try {
            const refused = rounds > 1 ? await testRoutineFull(routine.id, chosen.id, rounds) : await testRoutineOnce(routine.id, chosen.id);
            if (refused) setError(`Test refused: ${refused}`);
        } catch (err) {
            setError(`Test failed: ${(err as Error)?.message ?? String(err)}`);
        }
    };

    return (
        <div style={{ display: "flex", flexDirection: "column", gap: 8, padding: "10px 14px", borderRadius: 8, background: "var(--background-mod-subtle)" }}>
            <span style={labelText}>Test once</span>
            <span style={descriptionText}>Runs the Before steps and one round with one test item. It does not wait after the round. Test 2 rounds runs like a real run: it uses the item, waits for its effect to end, and uses one more. Do not touch the mouse while it runs.{dirty && " Your changes are saved first."}</span>
            <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                {tests.length > 0 && (
                    <select
                        value={chosen?.id}
                        onChange={e => setPick(e.target.value)}
                        disabled={running}
                        style={{ background: "var(--background-mod-normal)", color: COLORS.label, border: "1px solid var(--background-mod-strong)", borderRadius: 4, padding: "5px 8px", fontSize: 13 }}
                    >
                        {tests.map(i => <option key={i.id} value={i.id}>{i.name}</option>)}
                    </select>
                )}
                <Button size="small" variant="primary" disabled={!chosen || running} onClick={() => test(1)}>Test once</Button>
                <Button size="small" variant="secondary" disabled={!chosen || running} onClick={() => test(2)}>Test 2 rounds</Button>
                {running && <Button size="small" variant="dangerSecondary" onClick={() => stopRoutineRun("stopped by you")}>Stop</Button>}
                {!chosen && <span style={descriptionText}>{TEST_ITEMS_NOTE}. Add one and mark it as a test item first.</span>}
            </div>
            {error && <span style={{ color: COLORS.danger, fontSize: 13 }}>{error}</span>}
            {(running || run.endedBecause) && (
                <span style={descriptionText}>
                    {running
                        ? `Running "${run.routineName}", round ${run.round || "-"}: ${run.step || "working"}`
                        : `Ended: ${run.endedBecause}`}
                </span>
            )}
        </div>
    );
}

function RoutineEditor({ modalProps, routine }: { modalProps: ModalProps; routine: Routine; }) {
    const [draft, setDraft] = React.useState<Routine>(() => structuredClone(routine));
    const [selected, setSelected] = React.useState<Selected | null>(null);
    const [error, setError] = React.useState<string | null>(null);
    const dragging = React.useRef<Selected | null>(null);

    const stored = AutomationStore.routine(routine.id) ?? routine;
    const dirty = JSON.stringify(draft) !== JSON.stringify(stored);
    const step = selected ? getList(draft, selected.block)[selected.index] : undefined;

    const setStep = (next: Step) => {
        if (!selected) return;
        setDraft(d => withList(d, selected.block, getList(d, selected.block).map((s, i) => i === selected.index ? next : s)));
    };

    const add = (block: Block, kind: Kind) => {
        const index = getList(draft, block).length;
        setDraft(d => withList(d, block, [...getList(d, block), newStep(kind)]));
        setSelected({ block, index });
    };

    const remove = () => {
        if (!selected) return;
        setDraft(d => withList(d, selected.block, getList(d, selected.block).filter((_, i) => i !== selected.index)));
        setSelected(null);
    };

    const move = (block: Block, from: number, to: number) => {
        const list = getList(draft, block);
        if (to < 0 || to >= list.length || from === to) return;
        const next = [...list];
        next.splice(to, 0, next.splice(from, 1)[0]);
        setDraft(d => withList(d, block, next));
        // The selection stays on the same step
        if (selected?.block === block) {
            const s = selected.index;
            const index = s === from ? to : from < s && s <= to ? s - 1 : to <= s && s < from ? s + 1 : s;
            setSelected({ block, index });
        }
    };

    // A drag outlives the render that started it, so it calls the latest move
    const moveRef = React.useRef(move);
    moveRef.current = move;

    const startDrag = (block: Block, index: number) => () => {
        dragging.current = { block, index };
        const onMove = (ev: PointerEvent) => {
            const d = dragging.current;
            const row = document.elementFromPoint(ev.clientX, ev.clientY)?.closest<HTMLElement>("[data-step-row]");
            if (!d || !row || row.dataset.block !== d.block) return;
            const to = Number(row.dataset.index);
            if (to === d.index) return;
            moveRef.current(d.block, d.index, to);
            d.index = to;
        };
        const end = () => {
            dragging.current = null;
            window.removeEventListener("pointermove", onMove);
        };
        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", end, { once: true });
    };

    const save = () => {
        const reason = validate(draft);
        if (reason) return setError(reason);
        AutomationStore.saveRoutine({ ...draft, name: draft.name.trim() });
        modalProps.onClose();
    };

    return (
        <ModalRoot {...modalProps} size={ModalSize.LARGE}>
            <ModalHeader className="vc-sora-modal-header vc-sora-modal-header-tall">
                <Heading tag="h2" className="vc-sora-modal-title" style={{ margin: 0, flex: 1 }}>Edit routine</Heading>
            </ModalHeader>

            <ModalContent>
                <div style={{ display: "flex", flexDirection: "column", gap: 14, padding: "12px 0" }}>
                    <TextInput value={draft.name} placeholder="Routine name" onChange={name => setDraft(d => ({ ...d, name }))} />
                    <PickAreaField
                        label="Selected item description"
                        hint="Where the details panel shows the first line of the selected item's description. Nothing is used unless it reads the item's description."
                        area={draft.selectedInfo}
                        onChange={selectedInfo => setDraft(d => ({ ...d, selectedInfo }))}
                    />

                    <div style={{ display: "flex", gap: 16, alignItems: "flex-start" }}>
                        <div style={{ display: "flex", flexDirection: "column", gap: 12, width: 300, flexShrink: 0 }}>
                            {BLOCKS.map(({ id, title, hint }) => {
                                const list = getList(draft, id);
                                const missingLoop = id !== "before" && !draft.loop;
                                return (
                                    <div key={id} style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                                        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                                            <span style={labelText}>{title}</span>
                                            {!missingLoop && <AddStep block={id} onAdd={kind => add(id, kind)} />}
                                        </div>
                                        <span style={descriptionText}>{hint}</span>
                                        {list.map((s, i) => (
                                            <StepRow
                                                key={i}
                                                step={s}
                                                block={id}
                                                index={i}
                                                selected={selected?.block === id && selected.index === i}
                                                onSelect={() => setSelected({ block: id, index: i })}
                                                onDragStart={startDrag(id, i)}
                                                onMove={by => move(id, i, i + by)}
                                            />
                                        ))}
                                        {!list.length && !missingLoop && <span style={descriptionText}>No steps.</span>}
                                        {missingLoop && <Button size="small" variant="secondary" onClick={() => setDraft(d => ({ ...d, loop: { ...EMPTY_LOOP } }))}>Add the repeat blocks</Button>}
                                    </div>
                                );
                            })}
                        </div>

                        <div style={{ flex: 1, minWidth: 0, padding: 14, borderRadius: 8, background: "var(--background-mod-subtle)" }}>
                            {step
                                ? (
                                    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                                        <StepDetail step={step} slots={selected?.block === "perItem"} onChange={setStep} />
                                        <div><Button size="small" variant="dangerSecondary" onClick={remove}>Remove step</Button></div>
                                    </div>
                                )
                                : <span style={descriptionText}>Select a step to edit it.</span>}
                        </div>
                    </div>

                    <TestOnce routine={draft} dirty={dirty} />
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

export function openRoutineEditor(routine: Routine): void {
    openModal(p => <RoutineEditor modalProps={p} routine={routine} />);
}
