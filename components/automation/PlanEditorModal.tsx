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
import { describePlan, isItemStep, NOTE_MAX, planProblem, TEST_WAIT_SECONDS } from "../../services/automation/plan";
import { takenTriggers, tickOf, toggleTriggerIds } from "../../services/automation/runsOn";
import { AutomationStore, Item, ItemStep, Plan, PlanStep, StepMode, useAutomation } from "../../stores/AutomationStore";
import { hasBiomeCheck, Trigger, useTriggers } from "../../stores/TriggerStore";
import { DragHandle } from "../ui/DragHandle";
import { DropSelect } from "../ui/DropSelect";
import { CloseGlyph, SmallIconButton } from "../ui/IconButton";
import { ModalContent, ModalFooter, ModalHeader, ModalProps, ModalRoot, ModalSize, openModal } from "../ui/LegacyModal";
import { draggedRow, DropEdge, DropLine, useFlip } from "../ui/reorder";
import { badge, card, COLORS, descriptionText, labelText } from "../ui/styles";
import { openTriggerMenu, TriggerMenu } from "../ui/TriggerMenu";
import { TriggerPill } from "../ui/TriggerPill";
import { openItemEditor } from "./ItemEditorModal";
import { ItemIcon } from "./ItemIcon";
import { itemsOf } from "./planStatus";

const DEFAULT_COUNT = 10;
const NEW_ITEM = "__new";
const ADD_WAIT = "__wait";
const ADD_WAIT_END = "__waitEnd";
const ADD_SCREENSHOT = "__screenshot";
const DEFAULT_WAIT_SECONDS = 30;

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

function Section({ title, hint, first, action, children }: { title: string; hint: string; first?: boolean; action?: React.ReactNode; children: React.ReactNode; }) {
    return (
        <section style={{ display: "flex", flexDirection: "column", gap: 10, padding: "20px 0", ...(first ? { paddingTop: 8 } : { borderTop: "1px solid var(--background-mod-strong)" }) }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
                <div style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
                    <h3 style={heading}>{title}</h3>
                    <span style={descriptionText}>{hint}</span>
                </div>
                {action}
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

const glyph = { width: 18, height: 18, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true } as const;

// Stands in for the item icon on a step that has no item
function GlyphTile({ kind }: { kind: "clock" | "camera"; }) {
    return (
        <span style={{ width: 32, height: 32, borderRadius: 8, flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center", background: "var(--background-mod-strong)", color: COLORS.muted }}>
            {kind === "clock"
                ? <svg {...glyph}><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>
                : <svg {...glyph}><path d="M4 8h3l2-3h6l2 3h3v11H4z" /><circle cx="12" cy="13" r="3.5" /></svg>}
        </span>
    );
}

// Says what the trigger card means, on hover
function InfoTip({ text }: { text: string; }) {
    return (
        <Tooltip text={<div style={{ whiteSpace: "pre-line" }}>{text}</div>}>
            {props => (
                <span {...props} tabIndex={0} aria-label={text} style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", width: 28, height: 28, borderRadius: 6, color: COLORS.muted, cursor: "help", flexShrink: 0 }}>
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
                        <circle cx="12" cy="12" r="9.5" />
                        <path d="M12 11v6M12 7.5v.5" />
                    </svg>
                </span>
            )}
        </Tooltip>
    );
}

// The first card of the steps: which triggers start the routine
function TriggerCard({ triggers, onOpen, onClear }: { triggers: Trigger[]; onOpen: (e: React.MouseEvent) => void; onClear: () => void; }) {
    return (
        <div style={{ ...card, display: "flex", alignItems: "center", gap: 10, padding: "12px 16px", boxShadow: "inset 0 0 0 1px color-mix(in srgb, var(--brand-500) 35%, transparent)" }}>
            <span style={{ width: 24, height: 24, borderRadius: "50%", flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center", background: "color-mix(in srgb, var(--brand-500) 22%, transparent)", color: "var(--brand-360, #aab1ff)" }}>
                <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden><path d="M13 2 4 14h7l-1 8 9-12h-7Z" /></svg>
            </span>
            <div style={{ ...labelText, fontWeight: 600, flex: 1, minWidth: 0, display: "flex", alignItems: "center", gap: 8 }}>
                <span>On</span>
                <TriggerPill triggers={triggers} emptyLabel="No triggers" clearLabel="Remove every trigger" onOpen={onOpen} onClear={onClear} />
                <span style={{ whiteSpace: "nowrap" }}>biome confirmation</span>
            </div>
            <InfoTip text={"Starts only once the biome is confirmed.\nEach trigger can start one routine."} />
        </div>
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
    const firstReal = plan.steps.findIndex(s => isItemStep(s) && s.mode !== "once");
    const tried = plan.steps.slice(0, firstReal < 0 ? undefined : firstReal + 1);
    const names = [...new Set(tried.filter(isItemStep).map(s => nameOf(s.itemId)))];
    const longWait = tried.some(s => s.kind === "wait" && s.seconds > TEST_WAIT_SECONDS);
    Alerts.show({
        title: "Run a test",
        body: (
            <>
                <Paragraph>It clicks in Roblox and uses one of these test items, then stops:</Paragraph>
                <ul style={{ margin: "8px 0", paddingLeft: 20 }}>{names.map(text => <li key={text}><Paragraph>{text}</Paragraph></li>)}</ul>
                {longWait && <Paragraph>A test cuts every wait step to {TEST_WAIT_SECONDS} seconds.</Paragraph>}
                <Paragraph>Open Sol's RNG first. If it is on the Play menu, the test clicks Play too.</Paragraph>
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

/** Opens the trigger menu of a routine. Triggers that other routines hold show who holds them and cannot be picked. */
export function openRunsOnMenu(e: React.MouseEvent, planId: string, initial: string[], onChange: (ids: string[]) => void): void {
    const taken = takenTriggers(AutomationStore.get().plans, planId);
    openTriggerMenu(e, onClose => <RunsOnMenu initial={initial} taken={taken} onChange={onChange} onClose={onClose} />);
}

const stepLabel: React.CSSProperties = { ...labelText, fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" };

// The cells of one row after the number badge. They fill grid columns 3 to 6.
// The select has no groups, so each group starts with a title row that cannot be picked
function itemOptions(items: Item[]): { value: string; label: string; disabled?: boolean; }[] {
    const group = (label: string, list: Item[]) => list.length
        ? [{ value: `group:${label}`, label, disabled: true }, ...list.map(i => ({ value: i.id, label: i.origin === "changed" ? `${i.name} (changed)` : i.name }))]
        : [];
    return [...group("Built-in", items.filter(i => i.origin)), ...group("Yours", items.filter(i => !i.origin))];
}

const isGroup = (value: string) => value.startsWith("group:");

function StepFields({ step, items, onChange, setMode }: { step: PlanStep; items: Item[]; onChange: (step: PlanStep) => void; setMode: (mode: StepMode) => void; }) {
    const itemOf = (id: string) => items.find(i => i.id === id);
    const title = (icon: React.ReactNode, text: string) => (
        <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
            {icon}
            <span style={stepLabel}>{text}</span>
        </div>
    );

    switch (step.kind) {
        case "wait":
            return (
                <>
                    {title(<GlyphTile kind="clock" />, "Wait")}
                    <div style={{ gridColumn: "span 3", display: "flex", alignItems: "center", gap: 8 }}>
                        <div style={{ width: 90 }}><NumberField value={step.seconds} label="Seconds to wait" onChange={seconds => onChange({ ...step, seconds })} /></div>
                        <span style={descriptionText}>seconds</span>
                    </div>
                </>
            );
        case "waitEnd":
            return (
                <>
                    {title(<ItemIcon item={itemOf(step.itemId)} />, "Wait until it ends")}
                    <DropSelect value={step.itemId} options={itemOptions(items)} onChange={itemId => !isGroup(itemId) && onChange({ ...step, itemId })} />
                    <span style={{ gridColumn: "span 2" }} />
                </>
            );
        case "screenshot":
            return (
                <>
                    {title(<GlyphTile kind="camera" />, "Screenshot")}
                    <div style={{ gridColumn: "span 3" }}>
                        <TextInput aria-label="Screenshot note" placeholder="Note (optional)" maxLength={NOTE_MAX} value={step.note} onChange={note => onChange({ ...step, note: note.slice(0, NOTE_MAX) })} />
                    </div>
                </>
            );
    }

    const name = itemOf(step.itemId)?.name ?? "a missing item";
    return (
        <>
            {title(<ItemIcon item={itemOf(step.itemId)} />, name)}
            <DropSelect<StepMode> value={step.mode} options={MODE_OPTIONS} onChange={setMode} />
            <div>
                {step.mode !== "once" && (
                    <DropSelect<"all" | "some">
                        value={step.count === null ? "all" : "some"}
                        options={[{ value: "all", label: "All I have" }, { value: "some", label: "A number" }]}
                        onChange={v => onChange({ ...step, count: v === "all" ? null : DEFAULT_COUNT })}
                    />
                )}
            </div>
            <div>
                {step.mode !== "once" && step.count !== null && <NumberField value={step.count} label={`Number of ${name}`} onChange={count => onChange({ ...step, count })} />}
            </div>
        </>
    );
}

function PlanEditor({ modalProps, plan, onSaved }: { modalProps: ModalProps; plan?: Plan; onSaved?: (plan: Plan) => void; }) {
    const { items } = useAutomation();
    const run = useRoutineRun();
    const [draft, setDraft] = React.useState<Plan>(() => plan ? structuredClone(plan) : newPlan());
    const [testError, setTestError] = React.useState<string | null>(null);
    const dragging = React.useRef<number | null>(null);
    const [drag, setDrag] = React.useState<{ index: number; edge: DropEdge; } | null>(null);
    // A key for every row, so a row that moves keeps its element and can slide
    const [keys, setKeys] = React.useState(() => draft.steps.map(() => crypto.randomUUID()));
    const rows = useFlip<HTMLDivElement>(keys);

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

    const setStep = (index: number, next: PlanStep) =>
        setDraft(d => ({ ...d, steps: d.steps.map((st, i) => i === index ? next : st) }));

    const setMode = (step: ItemStep, index: number, mode: StepMode) => setStep(index, mode === "once" ? { ...step, mode, count: null } : { ...step, mode });

    const pushStep = (step: PlanStep) => {
        setDraft(d => ({ ...d, steps: [...d.steps, step] }));
        setKeys(k => [...k, crypto.randomUUID()]);
    };

    const addStep = (choice: string) => {
        if (isGroup(choice)) return;
        if (choice === NEW_ITEM) return openItemEditor();
        if (choice === ADD_WAIT) return pushStep({ kind: "wait", seconds: DEFAULT_WAIT_SECONDS });
        if (choice === ADD_SCREENSHOT) return pushStep({ kind: "screenshot", note: "" });
        if (choice === ADD_WAIT_END) {
            const item = items.find(i => i.icon) ?? items[0];
            return item ? pushStep({ kind: "waitEnd", itemId: item.id }) : openItemEditor();
        }
        pushStep({ kind: "item", itemId: choice, mode: "spam", count: null });
    };

    const removeStep = (index: number) => {
        setDraft(d => ({ ...d, steps: d.steps.filter((_, i) => i !== index) }));
        setKeys(k => k.filter((_, i) => i !== index));
    };

    const move = (from: number, to: number) => {
        setDraft(d => ({ ...d, steps: reorder(d.steps, from, to) }));
        setKeys(k => reorder(k, from, to));
    };

    // A drag outlives the render that started it, so it calls the latest move
    const moveRef = React.useRef(move);
    moveRef.current = move;

    const startDrag = (index: number) => () => {
        dragging.current = index;
        setDrag({ index, edge: "top" });
        document.body.style.cursor = "grabbing";
        const onMove = (ev: PointerEvent) => {
            const from = dragging.current;
            const row = document.elementFromPoint(ev.clientX, ev.clientY)?.closest<HTMLElement>("[data-plan-row]");
            if (from === null || !row) return;
            const to = Number(row.dataset.index);
            if (to === from) return;
            moveRef.current(from, to);
            dragging.current = to;
            setDrag({ index: to, edge: to > from ? "bottom" : "top" });
        };
        const end = () => {
            dragging.current = null;
            setDrag(null);
            document.body.style.cursor = "";
            window.removeEventListener("pointermove", onMove);
        };
        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", end, { once: true });
    };

    const openPicker = (e: React.MouseEvent) => openRunsOnMenu(e, draft.id, draft.triggerIds, triggerIds => setDraft(d => ({ ...d, triggerIds })));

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

                    <Section title="Steps" hint="Runs from top to bottom, then stops.">
                        <div style={{ display: "flex", flexDirection: "column" }}>
                            <TriggerCard triggers={runsOn} onOpen={openPicker} onClear={() => setDraft(d => ({ ...d, triggerIds: [] }))} />
                            <div style={{ width: 2, height: 12, marginLeft: 27, background: "var(--background-mod-strong)" }} />
                        <div style={{ ...card, display: "flex", flexDirection: "column", gap: 8, padding: "12px 16px" }}>
                            <div ref={rows} style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                                {draft.steps.map((step, si) => (
                                    <div
                                        key={keys[si]}
                                        data-plan-row
                                        data-index={si}
                                        data-flip-key={keys[si]}
                                        style={{
                                            position: "relative", display: "grid", gridTemplateColumns: ROW_COLUMNS, gap: 8, alignItems: "center",
                                            ...(si > 0 && { paddingTop: 8, borderTop: "1px solid var(--background-mod-strong)" }),
                                            ...(drag?.index === si && draggedRow),
                                        }}
                                    >
                                        {drag?.index === si && <DropLine edge={drag.edge} />}
                                        <DragHandle label="Reorder step" visible onPointerDownHandle={startDrag(si)} onMoveUp={() => move(si, si - 1)} onMoveDown={() => move(si, si + 1)} />
                                        <span style={badge()}>{si + 1}</span>
                                        <StepFields step={step} items={items} onChange={next => setStep(si, next)} setMode={mode => step.kind === "item" && setMode(step, si, mode)} />
                                        <SmallIconButton danger tooltip={`Remove step ${si + 1}`} onClick={() => removeStep(si)}><CloseGlyph /></SmallIconButton>
                                    </div>
                                ))}
                            </div>
                            <div style={{ width: 240, ...(draft.steps.length > 0 && { marginTop: 4 }) }}>
                                <DropSelect
                                    placeholder="+ Add step"
                                    options={[
                                        ...itemOptions(items),
                                        { value: ADD_WAIT, label: "Wait…" },
                                        { value: ADD_WAIT_END, label: "Wait until a buff ends…" },
                                        { value: ADD_SCREENSHOT, label: "Take a screenshot" },
                                        { value: NEW_ITEM, label: "New item…" },
                                    ]}
                                    onChange={addStep}
                                />
                            </div>
                            <span style={descriptionText}>Use once: skipped if you have none. One after another: no waiting. Wait for each to end: for potions like Warp.</span>
                        </div>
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
