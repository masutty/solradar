/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import "./ui/modal.css";

import { Heading } from "@components/Heading";
import { React } from "@webpack/common";

import { useChannel } from "../stores/ChannelStore";
import { runTourAction, TourStore, useTourAction } from "../stores/TourStore";
import { UIState } from "../stores/UIStateStore";
import { hasUpdate, isDeveloper, isTester } from "../utils";
import { DeveloperTab } from "./tabs/developer";
import { RecentJoinsTab } from "./tabs/recentJoins";
import { SettingsTab } from "./tabs/settings";
import { StatsTab } from "./tabs/stats";
import { TesterTab } from "./tabs/tester";
import { TriggersTab } from "./tabs/triggers";
import { UpdatesTab } from "./tabs/updates";
import { UtilsTab } from "./tabs/utils";
import { HeaderActions } from "./tour/ReplayTourButton";
import { TourOverlay } from "./tour/TourOverlay";
import { ModalContent, ModalHeader, ModalProps, ModalRoot, ModalSize, openModal } from "./ui/LegacyModal";

// --- Tabs ---

type TabId = "recentJoins" | "triggers" | "settings" | "about" | "dev" | "stats" | "utilities" | "updates" | "tester" | "testtab2" | "testtab3";

interface Tab {
    id: TabId;
    label: string;
    component: React.ComponentType;
    devOnly?: boolean;
    testerOnly?: boolean;
}

const TABS: Tab[] = [
    { id: "recentJoins", label: "Snipe History", component: RecentJoinsTab },
    { id: "triggers", label: "Triggers", component: TriggersTab },
    { id: "settings", label: "Settings", component: SettingsTab },
    { id: "stats", label: "Stats", component: StatsTab },
    { id: "utilities", label: "Utilities", component: UtilsTab },
    // { id: "about", label: "About", component: AboutTab },
    { id: "updates", label: "Updates", component: UpdatesTab },
    { id: "tester", label: "Tester", component: TesterTab, testerOnly: true },
    { id: "dev", label: "Developer", component: DeveloperTab, devOnly: true },
];

const FALLBACK_TAB: TabId = "recentJoins";

function getVisibleTabs(): Tab[] {
    return TABS.filter(tab => (!tab.devOnly || isDeveloper()) && (!tab.testerOnly || isTester()));
}

function resolveTab(tab: TabId): TabId {
    const visible = getVisibleTabs();
    return visible.some(t => t.id === tab) ? tab : FALLBACK_TAB;
}

// --- Main modal ---

interface SolsRadarModalProps {
    modalProps: ModalProps;
    initialTab?: TabId;
}
export function SolsRadarModal({ modalProps, initialTab }: SolsRadarModalProps) {
    const [activeTab, setActiveTab] = React.useState<TabId>(() =>
        resolveTab(initialTab ?? UIState.get("activeTab"))
    );
    const updatePending = hasUpdate(useChannel());

    const tabsRef = React.useRef<HTMLDivElement>(null);

    const visibleTabs = getVisibleTabs();
    const ActiveComponent = visibleTabs.find(t => t.id === activeTab)!.component;

    const handleTabChange = (tab: TabId) => {
        if (tab === activeTab) return;
        // A tour points at the old tab's elements
        TourStore.end("tab", true);
        setActiveTab(tab);
        UIState.set("activeTab", tab);
    };

    // Lets a banner jump to one setting: switch to Settings, unfold its block, scroll to it
    useTourAction("modal.openSetting", (block: string, setting: string) => {
        handleTabChange("settings");
        setTimeout(() => {
            runTourAction("settings.reveal", block);
            setTimeout(() => document.querySelector(`[data-sora-setting="${setting}"]`)?.scrollIntoView({ behavior: "smooth", block: "center" }), 100);
        }, 100);
    });

    // The triggers tab keeps the modal at full height, so opening folders or filtering doesn't resize it
    return (
        <ModalRoot {...modalProps} size={ModalSize.MEDIUM} className={activeTab === "triggers" ? "vc-sora-modal-full" : undefined}>
            <ModalHeader className="vc-sora-modal-header vc-sora-modal-header-tall">
                <div style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    width: "100%",
                }}>
                    {/* A className drops Heading's default bottom margin, which pushed the title above the buttons */}
                    <Heading tag="h2" className="vc-sora-modal-title" style={{ margin: 0 }}>Sol Radar</Heading>
                    <HeaderActions tourId={activeTab} onClose={modalProps.onClose} />
                </div>
            </ModalHeader>

            <div
                ref={tabsRef}
                onWheel={e => {
                    e.preventDefault();
                    e.currentTarget.scrollLeft += e.deltaY;
                }}
                style={{
                    display: "flex",
                    gap: 2,
                    overflowX: "auto",
                    overflowY: "hidden",
                    scrollbarWidth: "none",
                    borderBottom: "1px solid var(--background-modifier-accent)",
                    flexShrink: 0,
                    paddingTop: 4,
                }}
            >
                {visibleTabs.map(tab => (
                    <button
                        key={tab.id}
                        onClick={() => handleTabChange(tab.id)}
                        style={{
                            flexShrink: 0,

                            background: "none",
                            border: "none",

                            borderBottom: activeTab === tab.id
                                ? "2px solid var(--brand-500)"
                                : "2px solid transparent",

                            marginBottom: -1,

                            padding: "8px 14px",

                            color: activeTab === tab.id
                                ? "var(--text-default)"
                                : "var(--text-muted)",

                            fontWeight: activeTab === tab.id ? 600 : 400,
                            cursor: "pointer",
                            fontSize: 14,
                            whiteSpace: "nowrap",

                            position: "relative",
                            zIndex: 1,
                        }}
                    >
                        {tab.label}
                        {tab.id === "updates" && updatePending && (
                            <span
                                style={{
                                    position: "absolute",
                                    top: 6,
                                    right: 6,

                                    width: 8,
                                    height: 8,

                                    borderRadius: "50%",

                                    background: "var(--status-danger)",

                                    boxShadow: "0 0 0 2px var(--background-primary)",
                                }}
                            />
                        )}
                    </button>
                ))}
            </div>

            <ModalContent
                separator
                style={{
                    overflowX: "hidden",
                }}
            >
                <ActiveComponent />
            </ModalContent>
            <TourOverlay />
        </ModalRoot>
    );
}

// --- Open helper ---

export const openSolsRadarModal = (initialTab?: TabId) =>
    openModal(p => <SolsRadarModal modalProps={p} initialTab={initialTab} />);
