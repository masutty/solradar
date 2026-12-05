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
import { AutomationStore, Plan, PlanItem, useAutomation } from "../../stores/AutomationStore";
import { hasBiomeCheck, Trigger, useTriggers } from "../../stores/TriggerStore";
import { TriggerIcon } from "../tabs/stats/parts";
import { DragHandle } from "../ui/DragHandle";
import { DropSelect } from "../ui/DropSelect";
import { openTriggerMenu, TriggerMenu } from "../ui/TriggerMenu";
import { ModalContent, ModalFooter, ModalHeader, ModalProps, ModalRoot, ModalSize, openModal } from "../ui/LegacyModal";
import { badge, card, chip, COLORS, descriptionText, labelText } from "../ui/styles";
import { ItemIcon } from "./ItemIcon";
import { openItemEditor } from "./ItemEditorModal";
import { itemsOf } from "./planStatus";

const DEFAULT_LIMIT = 10;
const NEW_ITEM = "__new";

const heading: React.CSSProperties = { margin: 0, color: COLORS.text, fontSize: 15, fontWeight: 600 };

// The same column widths on every row, so the fields do not move when the limit field appears
const ROW_COLUMNS = "28px 40px minmax(0, 1fr) 170px 64px 116px 30px";

const START_COLUMNS = "28px minmax(0, 1fr) 116px 30px";
// Rows of the start list carry this in data-line, so a drag stays inside its own list
const START_LIST = -1;

const newPlan = (): Plan => ({ id: crypto.randomUUID(), name: "", lines: [{ items: [] }], startWith: [], triggerIds: [] });

function reorder<T>(list: T[], from: number, to: number): T[] {
    if (to < 0 || to >= list.length || from === to) return list;
    const next = [...list];
    next.splice(to, 0, next.splice(from, 1)[0]);
    return next;
}

type Position = { line: number; index: number; };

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

function SmallIconButton({ tooltip, children, onClick }: { tooltip: string; children: React.ReactNode; onClick: () => void; }) {
    return (
        <Tooltip text={tooltip}>
            {props => (
                <Button {...props} size="small" variant="secondary" style={{ minWidth: 30, width: 30, padding: 0 }} aria-label={tooltip} onClick={onClick}>
                    {children}
                </Button>
            )}
        </Tooltip>
    );
}

const icon = { width: 16, height: 16, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2.4, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true } as const;

const CloseGlyph = () => <svg {...icon}><path d="M6 6l12 12M18 6L6 18" /></svg>;
const TrashGlyph = () => <svg {...icon} strokeWidth={2}><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6" /></svg>;
const CheckGlyph = () => <svg {...icon} width={14} height={14} strokeWidth={2.6}><path d="M4.5 12.5l5 5 10-11" /></svg>;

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
    const dragging = React.useRef<Position | null>(null);

    const stored = AutomationStore.plan(draft.id);
    const unchanged = !!stored && JSON.stringify(stored) === JSON.stringify(draft);
    const used = itemsOf(draft, items);
    const taken = new Set(draft.lines.flatMap(l => l.items.map(i => i.itemId)));
    const startTaken = new Set(draft.startWith.map(s => s.itemId));
    const nameOf = (id: string) => items.find(i => i.id === id)?.name ?? "a missing item";
    const allTriggers = useTriggers();
    // An id of a deleted trigger stays in the routine but is not shown
    const runsOn = draft.triggerIds.map(id => allTriggers.find(t => t.id === id)).filter((t): t is Trigger => !!t);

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
        setLine(line, list => [...list, { itemId, limit: null, perUse: 1, wait: false }]);
    };

    const move = (line: number, from: number, to: number) => {
        if (line === START_LIST) return setDraft(d => ({ ...d, startWith: reorder(d.startWith, from, to) }));
        setLine(line, list => reorder(list, from, to));
    };

    const addStart = (itemId: string) => {
        if (itemId === NEW_ITEM) return openItemEditor();
        setDraft(d => ({ ...d, startWith: [...d.startWith, { itemId, perUse: 1 }] }));
    };

    const setStart = (index: number, perUse: number) =>
        setDraft(d => ({ ...d, startWith: d.startWith.map((s, i) => i === index ? { ...s, perUse } : s) }));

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
                            <h3 style={heading}>Start with</h3>
                            <span style={descriptionText}>Used once each at the start, in this order. Skipped when you do not have it. Nothing waits for them, for example a rune.</span>
                        </div>
                        <div style={{ ...card, display: "flex", flexDirection: "column", gap: 8, padding: "12px 16px" }}>
                            {draft.startWith.map((s, si) => (
                                <div
                                    key={s.itemId}
                                    data-plan-row
                                    data-line={START_LIST}
                                    data-index={si}
                                    style={{ display: "grid", gridTemplateColumns: START_COLUMNS, gap: 8, alignItems: "center" }}
                                >
                                    <DragHandle label="Reorder item" visible onPointerDownHandle={startDrag(START_LIST, si)} onMoveUp={() => move(START_LIST, si, si - 1)} onMoveDown={() => move(START_LIST, si, si + 1)} />
                                    <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
                                        <ItemIcon item={items.find(i => i.id === s.itemId)} />
                                        <span style={{ ...labelText, fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{nameOf(s.itemId)}</span>
                                    </div>
                                    <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
                                        <div style={{ width: 52, flexShrink: 0 }}><NumberField value={s.perUse} label={`${nameOf(s.itemId)} at a time`} onChange={n => setStart(si, n)} /></div>
                                        <span style={{ ...descriptionText, whiteSpace: "nowrap" }}>at a time</span>
                                    </div>
                                    <SmallIconButton tooltip={`Remove ${nameOf(s.itemId)}`} onClick={() => setDraft(d => ({ ...d, startWith: d.startWith.filter((_, i) => i !== si) }))}><CloseGlyph /></SmallIconButton>
                                </div>
                            ))}
                            <div style={{ width: 240 }}>
                                <DropSelect
                                    placeholder="+ Add item"
                                    options={[...items.filter(i => !startTaken.has(i.id)).map(i => ({ value: i.id, label: i.name })), { value: NEW_ITEM, label: "New item…" }]}
                                    onChange={addStart}
                                />
                            </div>
                        </div>
                    </section>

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
                                        <SmallIconButton tooltip={`Remove line ${li + 1}`} onClick={() => setDraft(d => ({ ...d, lines: d.lines.filter((_, i) => i !== li) }))}><TrashGlyph /></SmallIconButton>
                                    </div>

                                    {line.items.map((it, ii) => {
                                        const item = items.find(i => i.id === it.itemId);
                                        return (
                                            <div
                                                key={it.itemId}
                                                data-plan-row
                                                data-line={li}
                                                data-index={ii}
                                                style={{ display: "grid", gridTemplateColumns: ROW_COLUMNS, gap: 8, alignItems: "center", paddingTop: 8, borderTop: "1px solid var(--background-mod-strong)" }}
                                            >
                                                <DragHandle label="Reorder item" visible onPointerDownHandle={startDrag(li, ii)} onMoveUp={() => move(li, ii, ii - 1)} onMoveDown={() => move(li, ii, ii + 1)} />
                                                <span style={{ ...descriptionText, fontWeight: 600 }}>{ii === 0 ? "First" : "Then"}</span>
                                                <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
                                                    <ItemIcon item={item} />
                                                    <span style={{ ...labelText, fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{nameOf(it.itemId)}</span>
                                                </div>
                                                <DropSelect<"all" | "some">
                                                    value={it.limit === null ? "all" : "some"}
                                                    options={[{ value: "all", label: "As many as I have" }, { value: "some", label: "Up to a number" }]}
                                                    onChange={v => setItem(li, ii, { limit: v === "all" ? null : DEFAULT_LIMIT })}
                                                />
                                                <div>
                                                    {it.limit !== null && <NumberField value={it.limit} label={`Limit of ${nameOf(it.itemId)}`} onChange={limit => setItem(li, ii, { limit })} />}
                                                </div>
                                                <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
                                                    <div style={{ width: 52, flexShrink: 0 }}><NumberField value={it.perUse} label={`${nameOf(it.itemId)} at a time`} onChange={perUse => setItem(li, ii, { perUse })} /></div>
                                                    <span style={{ ...descriptionText, whiteSpace: "nowrap" }}>at a time</span>
                                                </div>
                                                <SmallIconButton tooltip={`Remove ${nameOf(it.itemId)}`} onClick={() => setLine(li, list => list.filter((_, i) => i !== ii))}><CloseGlyph /></SmallIconButton>
                                                <div style={{ gridColumn: "3 / -1", display: "flex", alignItems: "center", gap: 10, minHeight: 36 }}>
                                                    <div style={{ width: 200, flexShrink: 0 }}>
                                                        <DropSelect<"spam" | "wait">
                                                            value={it.wait ? "wait" : "spam"}
                                                            options={[{ value: "spam", label: "One after another" }, { value: "wait", label: "Wait until it ends" }]}
                                                            onChange={v => setItem(li, ii, { wait: v === "wait" })}
                                                        />
                                                    </div>
                                                    <span style={descriptionText}>{it.wait ? "Uses the next one when its effect ends." : "Uses the next one right away, without waiting."}</span>
                                                </div>
                                            </div>
                                        );
                                    })}

                                    <div style={{ paddingTop: 8, borderTop: "1px solid var(--background-mod-strong)" }}>
                                        <div style={{ width: 240 }}>
                                            <DropSelect
                                                placeholder="+ Add item"
                                                options={[...free.map(i => ({ value: i.id, label: i.name })), { value: NEW_ITEM, label: "New item…" }]}
                                                onChange={id => addItem(li, id)}
                                            />
                                        </div>
                                    </div>
                                </div>
                            );
                        })}

                        <div><Button size="small" variant="secondary" onClick={() => setDraft(d => ({ ...d, lines: [...d.lines, { items: [] }] }))}>+ Add a line</Button></div>
                    </section>

                    <section style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                        <h3 style={heading}>Runs on</h3>
                        <div style={{ ...card, display: "flex", flexDirection: "column", gap: 10, padding: "12px 16px" }}>
                            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6, minHeight: 28 }}>
                                {runsOn.length === 0 && <span style={descriptionText}>Pick the triggers this routine runs on. It runs after the biome is confirmed.</span>}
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
                    </section>

                    <section style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                        <h3 style={heading}>Stop when</h3>
                        <div style={{ ...card, display: "flex", flexDirection: "column", gap: 8, padding: "12px 16px" }}>
                            {["The biome ends", "Every line is out of potions", "You touch the mouse or keyboard"].map(text => (
                                <div key={text} style={{ display: "flex", gap: 10, alignItems: "center", color: COLORS.text, fontSize: 14 }}>
                                    <span style={{ color: COLORS.positive, display: "flex" }}><CheckGlyph /></span>
                                    <span>{text}</span>
                                </div>
                            ))}
                        </div>
                    </section>

                    <div style={{ ...card, display: "flex", flexDirection: "column", gap: 6, padding: "14px 16px", border: "1px solid var(--brand-500)" }}>
                        <span style={{ color: COLORS.brand, fontSize: 12, fontWeight: 700, letterSpacing: "0.04em" }}>IN SHORT</span>
                        <span style={{ color: COLORS.text, fontSize: 14, lineHeight: 1.5 }}>
                            {used.length ? `${describePlan(draft, nameOf)} Stop when the biome ends.` : "Add an item to see what this routine does."}
                        </span>
                    </div>

                    <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                        <span style={{ color: COLORS.warning, fontSize: 13, minHeight: 18 }}>{saveReason}</span>
                        <span style={{ ...descriptionText, minHeight: 18, color: testError ? COLORS.danger : COLORS.muted }}>
                            {testError
                                ?? (running
                                    ? `Running "${run.routineName}": ${run.step || "working"}. Do not touch the mouse.`
                                    : (run.endedBecause && run.routineName === stored?.name ? `Test ended: ${run.endedBecause}` : "The test uses each test item once. Do not touch the mouse while it runs."))}
                        </span>
                    </div>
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
                            : <Button size="small" variant="secondary" onClick={test}>Test</Button>}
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
