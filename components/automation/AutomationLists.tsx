/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Button } from "@components/Button";
import { Paragraph } from "@components/Paragraph";
import { Alerts, React } from "@webpack/common";

import { call } from "../../services/automation/helper";
import { AutomationStore, Item, Routine, Step, useAutomation } from "../../stores/AutomationStore";
import { Native } from "../../utils";
import { COLORS, descriptionText, labelText, rowCard } from "../ui/styles";
import { openItemEditor } from "./ItemEditorModal";
import { openRoutineEditor } from "./RoutineEditorModal";
import { needsPicture } from "./stepInfo";

const tag: React.CSSProperties = {
    fontSize: 10,
    fontWeight: 600,
    color: COLORS.muted,
    background: "var(--background-mod-strong)",
    borderRadius: 4,
    padding: "1px 5px",
    letterSpacing: "0.04em",
    textTransform: "uppercase",
};

function Row({ title, description, children }: { title: React.ReactNode; description?: React.ReactNode; children?: React.ReactNode; }) {
    return (
        <div style={rowCard}>
            <div style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0, flex: 1 }}>
                <span style={labelText}>{title}</span>
                {description && <span style={descriptionText}>{description}</span>}
            </div>
            {children && <div style={{ display: "flex", alignItems: "center", gap: 8, flexShrink: 0 }}>{children}</div>}
        </div>
    );
}

export function OcrStatusRow() {
    const [status, setStatus] = React.useState<{ ready: boolean; language?: string; error?: string; } | null>(null);
    const [checking, setChecking] = React.useState(false);

    const check = async () => {
        setChecking(true);
        try {
            const res = await call<{ ready: boolean; language?: string; error?: string; }>({ op: "ocrStatus" });
            setStatus(res);
        } catch (err) {
            setStatus({ ready: false, error: (err as { stop?: string; }).stop ?? String(err) });
        } finally {
            setChecking(false);
        }
    };

    React.useEffect(() => { void check(); }, []);

    const openLanguages = () => void Native.openUri("ms-settings:regionlanguage", "shell");

    return (
        <Row
            title="Reading the screen"
            description={status === null
                ? "Checking"
                : status.ready
                    ? `Ready, reading ${status.language ?? "text"}.`
                    : <span style={{ color: COLORS.warning }}>Windows cannot read text yet. Add English in your Windows language settings, then check again. {status.error}</span>}
        >
            {status && !status.ready && <Button size="small" variant="secondary" onClick={openLanguages}>Language settings</Button>}
            <Button size="small" variant="secondary" disabled={checking} onClick={check}>Check again</Button>
        </Row>
    );
}

function confirmDeleteItem(item: Item): void {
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
        onConfirm: () => AutomationStore.deleteItem(item.id),
    });
}

export function ItemsList() {
    const { items } = useAutomation();

    return (
        <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            {items.map(item => (
                <Row
                    key={item.id}
                    title={
                        <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                            {item.icon && <img src={`data:image/png;base64,${item.icon}`} style={{ height: 20, imageRendering: "pixelated", borderRadius: 3 }} />}
                            {item.name}
                            {item.testItem && <span style={tag}>Test item</span>}
                        </span>
                    }
                    description={<>{`Searches "${item.search}", reads "${item.readName}"`}{!item.describe && <span style={{ color: COLORS.warning }}> · Needs a description</span>}</>}
                >
                    <Button size="small" variant="secondary" onClick={() => openItemEditor(item)}>Edit</Button>
                    <Button size="small" variant="dangerSecondary" onClick={() => confirmDeleteItem(item)}>Delete</Button>
                </Row>
            ))}
            {!items.length && <span style={{ ...descriptionText, padding: "4px 14px" }}>No items yet.</span>}
            <div><Button size="small" variant="secondary" onClick={() => openItemEditor()}>Add item</Button></div>
        </div>
    );
}

const allSteps = (r: Routine): Step[] => [...r.before, ...(r.loop ? [...r.loop.guards, ...r.loop.perItem] : [])];

export function RoutinesList() {
    const { routines } = useAutomation();

    return (
        <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            {routines.map(r => {
                const steps = allSteps(r);
                const missing = steps.filter(needsPicture).length + (r.selectedInfo ? 0 : 1);
                return (
                    <Row
                        key={r.id}
                        title={r.name}
                        description={<>{steps.length} steps{missing > 0 && <span style={{ color: COLORS.warning }}> · Needs picture or spot ({missing})</span>}</>}
                    >
                        <Button size="small" variant="secondary" onClick={() => openRoutineEditor(r)}>Edit</Button>
                    </Row>
                );
            })}
        </div>
    );
}
