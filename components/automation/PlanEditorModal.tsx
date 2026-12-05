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

import { stopRoutineRun, testPlan, useRoutineRun } from "../../services/automation/AutomationRunner";
import { describePlan, planProblem } from "../../services/automation/plan";
import { AutomationStore, Plan, PlanItem, useAutomation } from "../../stores/AutomationStore";
import { DragHandle } from "../ui/DragHandle";
import { ModalContent, ModalFooter, ModalHeader, ModalProps, ModalRoot, ModalSize, openModal } from "../ui/LegacyModal";
import { badge, card, COLORS, descriptionText, labelText } from "../ui/styles";
import { ItemIcon } from "./ItemIcon";
import { openItemEditor } from "./ItemEditorModal";
import { itemsOf } from "./planStatus";

const DEFAULT_LIMIT = 10;
const NEW_ITEM = "__new";

const field: React.CSSProperties = {
    background: "var(--background-mod-subtle)",
    color: COLORS.label,
    border: "1px solid var(--background-mod-normal)",
    borderRadius: 4,
    padding: "6px 8px",
    fontSize: 13,
    boxSizing: "border-box",
};

const heading: React.CSSProperties = { margin: 0, color: COLORS.text, fontSize: 15, fontWeight: 600 };

// The same column widths on every row, so the fields do not move when the limit field appears
const ROW_COLUMNS = "28px 44px minmax(0, 1fr) 150px 70px 118px 32px";

const newPlan = (): Plan => ({ id: crypto.randomUUID(), name: "", lines: [{ items: [] }] });

type Position = { line: number; index: number; };

function NumberField({ value, label, onChange }: { value: number; label: string; onChange: (n: number) => void; }) {
    // 0 shows as empty, so the field can be cleared. The plan check then gives the reason.
    return (
        <input
            type="number"
            min={1}
            step={1}
            aria-label={label}
            value={value || ""}
            onChange={e => onChange(Number.isNaN(e.target.valueAsNumber) ? 0 : e.target.valueAsNumber)}
            style={{ ...field, width: "100%" }}
        />
    );
}

function confirmDeletePlan(plan: Plan, onDeleted: () => void): void {
    const triggers = AutomationStore.triggersUsing("plan", plan.id);
    Alerts.show({
        title: "Delete routine",
        body: (
            <Paragraph>
                Delete "{plan.name}"?
                {triggers.length > 0 && ` Triggers that run it will have no routine: ${triggers.map(t => `"${t.name}"`).join(", ")}.`}
            </Paragraph>
        ),
        confirmText: "Delete",
        cancelText: "Cancel",
        onConfirm: () => {
            AutomationStore.deletePlan(plan.id);
            onDeleted();
        },
    });
}

function PlanEditor({ modalProps, plan, onSaved }: { modalProps: ModalProps; plan?: Plan; onSaved?: (plan: Plan) => void; }) {
    const { items } = useAutomation();
    const run = useRoutineRun();
    const [draft, setDraft] = React.useState<Plan>(() => plan ? structuredClone(plan) : newPlan());
    const [testError, setTestError] = React.useState<string | null>(null);
    const dragging = React.useRef<Position | null>(null);

    const stored = AutomationStore.plan(draft.id);
    const unchanged = !!stored && JSON.stringify(stored) === JSON.stringify(draft);
    const used = itemsOf(draft, items);
    const taken = new Set(draft.lines.flatMap(l => l.items.map(i => i.itemId)));
    const nameOf = (id: string) => items.find(i => i.id === id)?.name ?? "a missing item";
    const triggers = AutomationStore.triggersUsing("plan", draft.id);

    const saveReason = !draft.name.trim() ? "Give the routine a name." : planProblem(draft, items);
    const notTest = used.find(i => !i.testItem);
    const testReason = !used.length
        ? "Add an item to test."
        : !unchanged
            ? "Save the routine first, the test runs the saved one."
            : notTest ? `${notTest.name} is not a test item, and a test only uses test items.` : null;
    const running = run.status === "running";

    const setLine = (line: number, change: (items: PlanItem[]) => PlanItem[]) =>
        setDraft(d => ({ ...d, lines: d.lines.map((l, i) => i === line ? { items: change(l.items) } : l) }));

    const setItem = (line: number, index: number, patch: Partial<PlanItem>) =>
        setLine(line, list => list.map((it, i) => i === index ? { ...it, ...patch } : it));

    const addItem = (line: number, itemId: string) => {
        if (itemId === NEW_ITEM) return openItemEditor();
        setLine(line, list => [...list, { itemId, limit: null, perUse: 1 }]);
    };

    const move = (line: number, from: number, to: number) => {
        if (to < 0 || from === to) return;
        setLine(line, list => {
            if (to >= list.length) return list;
            const next = [...list];
            next.splice(to, 0, next.splice(from, 1)[0]);
            return next;
        });
    };

    // A drag outlives the render that started it, so it calls the latest move
    const moveRef = React.useRef(move);
    moveRef.current = move;

    const startDrag = (line: number, index: number) => () => {
        dragging.current = { line, index };
        const onMove = (ev: PointerEvent) => {
            const d = dragging.current;
            const row = document.elementFromPoint(ev.clientX, ev.clientY)?.closest<HTMLElement>("[data-plan-row]");
            if (!d || !row || Number(row.dataset.line) !== d.line) return;
            const to = Number(row.dataset.index);
            if (to === d.index) return;
            moveRef.current(d.line, d.index, to);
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
        if (saveReason) return;
        const saved = { ...draft, name: draft.name.trim() };
        AutomationStore.savePlan(saved);
        onSaved?.(saved);
        // A new routine stays open so it can be tested right away
        if (stored) modalProps.onClose();
    };

    const test = async () => {
        setTestError(null);
        try {
            const refused = await testPlan(draft.id, true);
            if (refused) setTestError(`Test refused: ${refused}`);
        } catch (err) {
            setTestError(`Test failed: ${(err as Error)?.message ?? String(err)}`);
        }
    };

    return (
        <ModalRoot {...modalProps} size={ModalSize.LARGE}>
            <ModalHeader className="vc-sora-modal-header vc-sora-modal-header-tall">
                <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 2 }}>
                    <Heading tag="h2" className="vc-sora-modal-title" style={{ margin: 0 }}>{plan ? "Edit routine" : "New routine"}</Heading>
                    <span style={descriptionText}>A routine says which potions to keep active. The clicks in the game are built in.</span>
                </div>
            </ModalHeader>

            <ModalContent>
                <div style={{ display: "flex", flexDirection: "column", gap: 22, padding: "12px 0" }}>
                    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                        <span style={labelText}>Name</span>
                        <TextInput value={draft.name} placeholder="Cyber" onChange={name => setDraft(d => ({ ...d, name }))} />
                    </div>

                    <section style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                        <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                            <h3 style={heading}>Keep these going</h3>
                            <span style={descriptionText}>Each line uses one potion at a time and uses the next one when its effect ends. When a potion runs out, the line moves down its list. Lines run at the same time.</span>
                        </div>

                        {draft.lines.map((line, li) => {
                            const free = items.filter(i => !taken.has(i.id));
                            return (
                                <div key={li} style={{ ...card, display: "flex", flexDirection: "column", gap: 8, padding: "12px 16px" }}>
                                    <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                                        <span style={badge()}>{li + 1}</span>
                                        <span style={{ ...labelText, fontWeight: 600, flex: 1 }}>Keep one active</span>
                                        <Button size="small" variant="dangerSecondary" aria-label={`Remove line ${li + 1}`} onClick={() => setDraft(d => ({ ...d, lines: d.lines.filter((_, i) => i !== li) }))}>Remove line</Button>
                                    </div>

                                    {line.items.map((it, ii) => {
                                        const item = items.find(i => i.id === it.itemId);
                                        return (
                                            <div
                                                key={it.itemId}
                                                data-plan-row
                                                data-line={li}
                                                data-index={ii}
                                                style={{ display: "grid", gridTemplateColumns: ROW_COLUMNS, gap: 10, alignItems: "center", paddingTop: 8, borderTop: "1px solid var(--background-mod-strong)" }}
                                            >
                                                <DragHandle label="Reorder item" visible onPointerDownHandle={startDrag(li, ii)} onMoveUp={() => move(li, ii, ii - 1)} onMoveDown={() => move(li, ii, ii + 1)} />
                                                <span style={{ ...descriptionText, fontWeight: 600 }}>{ii === 0 ? "First" : "Then"}</span>
                                                <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
                                                    <ItemIcon item={item} />
                                                    <span style={{ ...labelText, fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{nameOf(it.itemId)}</span>
                                                </div>
                                                <select
                                                    aria-label={`How many ${nameOf(it.itemId)}`}
                                                    value={it.limit === null ? "all" : "some"}
                                                    onChange={e => setItem(li, ii, { limit: e.target.value === "all" ? null : DEFAULT_LIMIT })}
                                                    style={field}
                                                >
                                                    <option value="all">As many as I have</option>
                                                    <option value="some">Up to a number</option>
                                                </select>
                                                <div>
                                                    {it.limit !== null && <NumberField value={it.limit} label={`Limit of ${nameOf(it.itemId)}`} onChange={limit => setItem(li, ii, { limit })} />}
                                                </div>
                                                <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                                                    <div style={{ width: 56 }}><NumberField value={it.perUse} label={`${nameOf(it.itemId)} at a time`} onChange={perUse => setItem(li, ii, { perUse })} /></div>
                                                    <span style={descriptionText}>at a time</span>
                                                </div>
                                                <Button size="small" variant="secondary" aria-label={`Remove ${nameOf(it.itemId)}`} onClick={() => setLine(li, list => list.filter((_, i) => i !== ii))}>×</Button>
                                            </div>
                                        );
                                    })}

                                    <div style={{ paddingTop: 8, borderTop: "1px solid var(--background-mod-strong)" }}>
                                        <select value="" onChange={e => e.target.value && addItem(li, e.target.value)} style={field}>
                                            <option value="">+ Add item</option>
                                            {free.map(i => <option key={i.id} value={i.id}>{i.name}</option>)}
                                            <option value={NEW_ITEM}>New item…</option>
                                        </select>
                                    </div>
                                </div>
                            );
                        })}

                        <div><Button size="small" variant="secondary" onClick={() => setDraft(d => ({ ...d, lines: [...d.lines, { items: [] }] }))}>+ Add a line</Button></div>
                    </section>

                    <section style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                        <h3 style={heading}>Stop when</h3>
                        {["The biome ends", "Every line is out of potions", "You touch the mouse or keyboard"].map(text => (
                            <label key={text} style={{ display: "flex", gap: 10, alignItems: "center", color: COLORS.text, fontSize: 14 }}>
                                <input type="checkbox" checked disabled style={{ width: 18, height: 18 }} />
                                <span>{text} <span style={descriptionText}>(always)</span></span>
                            </label>
                        ))}
                    </section>

                    <div style={{ ...card, display: "flex", flexDirection: "column", gap: 6, padding: "14px 16px", border: "1px solid var(--brand-500)" }}>
                        <span style={{ color: COLORS.brand, fontSize: 12, fontWeight: 700, letterSpacing: "0.04em" }}>IN SHORT</span>
                        <span style={{ color: COLORS.text, fontSize: 14, lineHeight: 1.5 }}>
                            {used.length ? `${describePlan(draft, nameOf)} Stop when the biome ends.` : "Add an item to see what this routine does."}
                        </span>
                    </div>

                    <div style={{ ...card, display: "flex", flexDirection: "column", gap: 2, padding: "12px 16px" }}>
                        <span style={{ ...labelText, fontWeight: 600 }}>Runs on</span>
                        <span style={descriptionText}>
                            {triggers.length ? triggers.map(t => t.name).join(", ") : "Pick this routine in a trigger to use it."}
                        </span>
                    </div>

                    <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                        <span style={{ color: COLORS.warning, fontSize: 13, minHeight: 18 }}>{saveReason}</span>
                        <span style={{ ...descriptionText, minHeight: 18, color: testError ? COLORS.danger : COLORS.muted }}>
                            {testError
                                ?? (running
                                    ? `Running "${run.routineName}": ${run.step || "working"}. Do not touch the mouse.`
                                    : testReason ?? (run.endedBecause && run.routineName === stored?.name ? `Test ended: ${run.endedBecause}` : "The test uses each test item once. Do not touch the mouse while it runs."))}
                        </span>
                    </div>
                </div>
            </ModalContent>

            <ModalFooter className="vc-sora-modal-footer">
                <div style={{ display: "flex", alignItems: "center", gap: 8, width: "100%" }}>
                    {running
                        ? <Button size="small" variant="dangerSecondary" onClick={() => stopRoutineRun("stopped by you")}>Stop test</Button>
                        : <Button size="small" variant="secondary" disabled={!!testReason} onClick={test}>Test</Button>}
                    {stored && <Button size="small" variant="dangerSecondary" onClick={() => confirmDeletePlan(stored, modalProps.onClose)}>Delete</Button>}
                    <span style={{ flex: 1 }} />
                    <Button size="small" variant="secondary" onClick={modalProps.onClose}>Cancel</Button>
                    <Button size="small" variant="primary" disabled={!!saveReason} onClick={save}>Save</Button>
                </div>
            </ModalFooter>
        </ModalRoot>
    );
}

// Opens the routine editor. Without a routine it starts a new one. `onSaved` gets the routine after Save.
export function openPlanEditor(plan?: Plan, onSaved?: (plan: Plan) => void): void {
    openModal(p => <PlanEditor modalProps={p} plan={plan} onSaved={onSaved} />);
}
