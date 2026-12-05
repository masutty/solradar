/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import "../ui/modal.css";

import { Button } from "@components/Button";
import { Heading } from "@components/Heading";
import { Paragraph } from "@components/Paragraph";
import { Alerts, React, TextInput, Tooltip } from "@webpack/common";

import { stopRoutineRun, testPlan, useRoutineRun } from "../../services/automation/AutomationRunner";
import { describePlan, planProblem } from "../../services/automation/plan";
import { takenTriggers, tickOf, toggleTriggerIds } from "../../services/automation/runsOn";
import { AutomationStore, Plan, PlanStep, StepMode, useAutomation } from "../../stores/AutomationStore";
import { hasBiomeCheck, Trigger, useTriggers } from "../../stores/TriggerStore";
import { TriggerIcon } from "../tabs/stats/parts";
import { DragHandle } from "../ui/DragHandle";
import { DropSelect } from "../ui/DropSelect";
import { CloseGlyph, SmallIconButton } from "../ui/IconButton";
import { openTriggerMenu, TriggerMenu } from "../ui/TriggerMenu";
import { ModalContent, ModalFooter, ModalHeader, ModalProps, ModalRoot, ModalSize, openModal } from "../ui/LegacyModal";
import { badge, card, chip, COLORS, descriptionText, labelText } from "../ui/styles";
import { ItemIcon } from "./ItemIcon";
import { openItemEditor } from "./ItemEditorModal";
import { itemsOf } from "./planStatus";

const DEFAULT_COUNT = 10;
const NEW_ITEM = "__new";

const heading: React.CSSProperties = { margin: 0, color: COLORS.text, fontSize: 15, fontWeight: 600 };

// The same column widths on every row, so the fields do not move when the number field appears
const ROW_COLUMNS = "28px 28px minmax(0, 1fr) 190px 140px 64px 30px";

const MODE_OPTIONS: { value: StepMode; label: string; }[] = [
    { value: "once", label: "Use once" },
    { value: "spam", label: "One after another" },
    { value: "wait", label: "Wait for each to end" },
];

const newPlan = (): Plan => ({ id: crypto.randomUUID(), name: "", steps: [], triggerIds: [] });

function reorder<T>(list: T[], from: number, to: number): T[] {
    if (to < 0 || to >= list.length || from === to) return list;
    const next = [...list];
    next.splice(to, 0, next.splice(from, 1)[0]);
    return next;
}

function Section({ title, hint, first, children }: { title: string; hint: string; first?: boolean; children: React.ReactNode; }) {
    return (
        <section style={{ display: "flex", flexDirection: "column", gap: 10, padding: "20px 0", ...(first ? { paddingTop: 8 } : { borderTop: "1px solid var(--background-mod-strong)" }) }}>
            <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                <h3 style={heading}>{title}</h3>
                <span style={descriptionText}>{hint}</span>
            </div>
            {children}
        </section>
    );
}

function NumberField({ value, label, onChange }: { value: number; label: string; onChange: (n: number) => void; }) {
    // 0 shows as empty, so the field can be cleared. The plan check then gives the reason.
    return (
        <TextInput
            aria-label={label}
            inputMode="numeric"
            value={value ? String(value) : ""}
            onChange={v => onChange(parseInt(v.replace(/\D/g, ""), 10) || 0)}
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
                {triggers.length > 0 && ` It will no longer run on ${triggers.map(t => `"${t.name}"`).join(", ")}.`}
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

// The test caps every count at 2 and ends after its first use. A "once" step with no item in the game is skipped, so the next step is tried.
function confirmTest(plan: Plan, nameOf: (id: string) => string, onConfirm: () => void): void {
    const firstReal = plan.steps.findIndex(s => s.mode !== "once");
    const tried = plan.steps.slice(0, firstReal < 0 ? undefined : firstReal + 1);
    const names = [...new Set(tried.map(s => nameOf(s.itemId)))];
    Alerts.show({
        title: "Run a test",
        body: (
            <>
                <Paragraph>It clicks in Roblox and uses one of these test items, then stops:</Paragraph>
                <ul style={{ margin: "8px 0", paddingLeft: 20 }}>{names.map(text => <li key={text}><Paragraph>{text}</Paragraph></li>)}</ul>
                <Paragraph>Do not touch the mouse or keyboard while it runs, or it stops.</Paragraph>
            </>
        ),
        confirmText: "Run test",
        cancelText: "Cancel",
        onConfirm,
    });
}

function RunsOnMenu({ initial, taken, onChange, onClose }: { initial: string[]; taken: Map<string, string>; onChange: (ids: string[]) => void; onClose: () => void; }) {
    const triggers = useTriggers().filter(t => hasBiomeCheck(t.type));
    const [ids, setIds] = React.useState(initial);

    return (
        <TriggerMenu
            idPrefix="vc-sora-runs-on"
            label="Triggers"
            triggers={triggers}
            keyOf={t => t.id}
            tick={keys => tickOf(ids, keys, taken)}
            onToggle={keys => {
                const next = toggleTriggerIds(ids, keys, taken);
                setIds(next);
                onChange(next);
            }}
            note={t => taken.has(t.id) ? <span className="vc-sora-stats-pick-note">Used by {taken.get(t.id)}</span> : null}
            disabled={t => taken.has(t.id)}
            onClose={onClose}
        />
    );
}

function PlanEditor({ modalProps, plan, onSaved }: { modalProps: ModalProps; plan?: Plan; onSaved?: (plan: Plan) => void; }) {
    const { items } = useAutomation();
    const run = useRoutineRun();
    const [draft, setDraft] = React.useState<Plan>(() => plan ? structuredClone(plan) : newPlan());
    const [testError, setTestError] = React.useState<string | null>(null);
    const dragging = React.useRef<number | null>(null);

    const stored = AutomationStore.plan(draft.id);
    const unchanged = !!stored && JSON.stringify(stored) === JSON.stringify(draft);
    const used = itemsOf(draft, items);
    const nameOf = (id: string) => items.find(i => i.id === id)?.name ?? "a missing item";
    const allTriggers = useTriggers();
    // An id of a deleted trigger stays in the routine but is not shown
    const runsOn = draft.triggerIds.map(id => allTriggers.find(t => t.id === id)).filter((t): t is Trigger => !!t);

    const saveReason = !draft.name.trim() ? "Give the routine a name." : planProblem(draft, items);
    const notTest = used.find(i => !i.testItem);
    const testReason = !used.length
        ? "Add a step to test."
        : !unchanged
            ? "Save the routine first, the test runs the saved one."
            : notTest ? `${notTest.name} is not a test item, and a test only uses test items.` : null;
    const running = run.status === "running";
    const testStatus = testError
        ?? (running
            ? `Running "${run.routineName}": ${run.step || "working"}. Do not touch the mouse.`
            : run.endedBecause && run.routineName === stored?.name ? `Test ended: ${run.endedBecause}` : null);

    const setStep = (index: number, patch: Partial<PlanStep>) =>
        setDraft(d => ({ ...d, steps: d.steps.map((st, i) => i === index ? { ...st, ...patch } : st) }));

    const setMode = (index: number, mode: StepMode) => setStep(index, mode === "once" ? { mode, count: null } : { mode });

    const addStep = (itemId: string) => {
        if (itemId === NEW_ITEM) return openItemEditor();
        setDraft(d => ({ ...d, steps: [...d.steps, { itemId, mode: "spam", count: null }] }));
    };

    const move = (from: number, to: number) => setDraft(d => ({ ...d, steps: reorder(d.steps, from, to) }));

    // A drag outlives the render that started it, so it calls the latest move
    const moveRef = React.useRef(move);
    moveRef.current = move;

    const startDrag = (index: number) => () => {
        dragging.current = index;
        const onMove = (ev: PointerEvent) => {
            const from = dragging.current;
            const row = document.elementFromPoint(ev.clientX, ev.clientY)?.closest<HTMLElement>("[data-plan-row]");
            if (from === null || !row) return;
            const to = Number(row.dataset.index);
            if (to === from) return;
            moveRef.current(from, to);
            dragging.current = to;
        };
        const end = () => {
            dragging.current = null;
            window.removeEventListener("pointermove", onMove);
        };
        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", end, { once: true });
    };

    const openPicker = (e: React.MouseEvent) => {
        const taken = takenTriggers(AutomationStore.get().plans, draft.id);
        openTriggerMenu(e, onClose => (
            <RunsOnMenu
                initial={draft.triggerIds}
                taken={taken}
                onChange={triggerIds => setDraft(d => ({ ...d, triggerIds }))}
                onClose={onClose}
            />
        ));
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
                    <span style={descriptionText}>A routine says which potions to use, in order. The clicks in the game are built in.</span>
                </div>
            </ModalHeader>

            <ModalContent>
                <div style={{ display: "flex", flexDirection: "column", padding: "4px 0 28px" }}>
                    <Section title="Name" hint="Shown in the lists and in the run history." first>
                        <TextInput value={draft.name} placeholder="Cyber" onChange={name => setDraft(d => ({ ...d, name }))} />
                    </Section>

                    <Section title="Runs on" hint="The triggers this routine runs on, after the biome is confirmed.">
                        <div style={{ ...card, display: "flex", flexDirection: "column", gap: 10, padding: "12px 16px" }}>
                            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6, minHeight: 28 }}>
                                {runsOn.length === 0 && <span style={descriptionText}>No trigger picked yet.</span>}
                                {runsOn.map(t => (
                                    <span key={t.id} style={{ ...chip(COLORS.text), display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, padding: "4px 6px 4px 10px" }}>
                                        <TriggerIcon src={t.iconUrl} size={14} />
                                        {t.name}
                                        <button
                                            type="button"
                                            aria-label={`Remove ${t.name}`}
                                            onClick={() => setDraft(d => ({ ...d, triggerIds: d.triggerIds.filter(id => id !== t.id) }))}
                                            style={{ display: "flex", padding: 2, border: "none", background: "transparent", color: "inherit", cursor: "pointer" }}
                                        >
                                            <CloseGlyph />
                                        </button>
                                    </span>
                                ))}
                            </div>
                            <div><Button size="small" variant="secondary" onClick={openPicker}>+ Pick triggers</Button></div>
                        </div>
                    </Section>

                    <Section title="Steps" hint="Runs from top to bottom, then stops.">
                        <div style={{ ...card, display: "flex", flexDirection: "column", gap: 8, padding: "12px 16px" }}>
                            {draft.steps.map((step, si) => (
                                <div
                                    key={si}
                                    data-plan-row
                                    data-index={si}
                                    style={{ display: "grid", gridTemplateColumns: ROW_COLUMNS, gap: 8, alignItems: "center", ...(si > 0 && { paddingTop: 8, borderTop: "1px solid var(--background-mod-strong)" }) }}
                                >
                                    <DragHandle label="Reorder step" visible onPointerDownHandle={startDrag(si)} onMoveUp={() => move(si, si - 1)} onMoveDown={() => move(si, si + 1)} />
                                    <span style={badge()}>{si + 1}</span>
                                    <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
                                        <ItemIcon item={items.find(i => i.id === step.itemId)} />
                                        <span style={{ ...labelText, fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{nameOf(step.itemId)}</span>
                                    </div>
                                    <DropSelect<StepMode> value={step.mode} options={MODE_OPTIONS} onChange={mode => setMode(si, mode)} />
                                    <div>
                                        {step.mode !== "once" && (
                                            <DropSelect<"all" | "some">
                                                value={step.count === null ? "all" : "some"}
                                                options={[{ value: "all", label: "All I have" }, { value: "some", label: "A number" }]}
                                                onChange={v => setStep(si, { count: v === "all" ? null : DEFAULT_COUNT })}
                                            />
                                        )}
                                    </div>
                                    <div>
                                        {step.mode !== "once" && step.count !== null && <NumberField value={step.count} label={`Number of ${nameOf(step.itemId)}`} onChange={count => setStep(si, { count })} />}
                                    </div>
                                    <SmallIconButton danger tooltip={`Remove step ${si + 1}`} onClick={() => setDraft(d => ({ ...d, steps: d.steps.filter((_, i) => i !== si) }))}><CloseGlyph /></SmallIconButton>
                                </div>
                            ))}
                            <div style={{ width: 240, ...(draft.steps.length > 0 && { marginTop: 4 }) }}>
                                <DropSelect
                                    placeholder="+ Add step"
                                    options={[...items.map(i => ({ value: i.id, label: i.name })), { value: NEW_ITEM, label: "New item…" }]}
                                    onChange={addStep}
                                />
                            </div>
                            <span style={descriptionText}>Use once: skipped if you have none. One after another: no waiting. Wait for each to end: for potions like Warp.</span>
                        </div>
                    </Section>

                    <Section title="Summary" hint="What this routine does when it runs.">
                        <div style={{ ...card, display: "flex", flexDirection: "column", gap: 6, padding: "12px 16px" }}>
                            <span style={{ color: COLORS.text, fontSize: 14, lineHeight: 1.5 }}>
                                {describePlan(draft, nameOf)}
                            </span>
                            <span style={descriptionText}>Also stops when the biome ends or you touch the mouse or keyboard.</span>
                        </div>

                        {saveReason && <span style={{ color: COLORS.warning, fontSize: 13 }}>{saveReason}</span>}
                        {testStatus && <span style={{ ...descriptionText, color: testError ? COLORS.danger : COLORS.muted }}>{testStatus}</span>}
                    </Section>
                </div>
            </ModalContent>

            <ModalFooter className="vc-sora-modal-footer">
                <div style={{ display: "flex", alignItems: "center", gap: 8, width: "100%" }}>
                    {running
                        ? <Button size="small" variant="dangerSecondary" onClick={() => stopRoutineRun("stopped by you")}>Stop test</Button>
                        : testReason
                            ? (
                                <Tooltip text={testReason}>
                                    {props => <span {...props}><Button size="small" variant="secondary" disabled>Test</Button></span>}
                                </Tooltip>
                            )
                            : <Button size="small" variant="secondary" onClick={() => confirmTest(draft, nameOf, test)}>Test</Button>}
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
