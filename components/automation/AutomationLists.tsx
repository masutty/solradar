/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Button } from "@components/Button";
import { React } from "@webpack/common";

import { call } from "../../services/automation/helper";
import { TEMPLATE_ROUTINE_ID } from "../../services/automation/template";
import { useAutomation } from "../../stores/AutomationStore";
import { Native } from "../../utils";
import { COLORS, descriptionText, labelText, rowCard } from "../ui/styles";
import { openRoutineEditor } from "./RoutineEditorModal";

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

export type OcrStatus = { ready: boolean; language?: string; error?: string; };

/** Asks the helper whether Windows can read text. Null while it checks. */
export function useOcrStatus() {
    const [status, setStatus] = React.useState<OcrStatus | null>(null);
    const [checking, setChecking] = React.useState(false);

    const check = async () => {
        setChecking(true);
        try {
            setStatus(await call<OcrStatus>({ op: "ocrStatus" }));
        } catch (err) {
            setStatus({ ready: false, error: (err as { stop?: string; }).stop ?? String(err) });
        } finally {
            setChecking(false);
        }
    };

    React.useEffect(() => { void check(); }, []);

    return { status, checking, check };
}

export function OcrStatusRow() {
    const { status, checking, check } = useOcrStatus();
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

export function ClickPathRow() {
    const { routines } = useAutomation();
    const path = routines.find(r => r.id === TEMPLATE_ROUTINE_ID);

    return (
        <Row title="How the game is clicked" description="The Sol's RNG inventory clicks, built in. Edit only if the game changes its layout.">
            {path && <Button size="small" variant="secondary" onClick={() => openRoutineEditor(path)}>Edit</Button>}
        </Row>
    );
}
