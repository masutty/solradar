/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Logger } from "../../logger";
import type { Snipe } from "../../models/Snipe";
import type { WinInputCommand } from "../../native";
import { AutomationEvent, settings } from "../../settings";
import { Area, AutomationStore, CheckColor, CheckText, ImageRef, Item, OnFail, Routine, Spot, Step, TextRef } from "../../stores/AutomationStore";
import { RunHistoryStore } from "../../stores/RunHistoryStore";
import { expectedBiomes, formatBiomes, hasBiomeCheck } from "../../stores/TriggerStore";
import { Native } from "../../utils";
import { findRobloxWindow, Say, windowsAutoPlay } from "../WindowsAutoPlay";
import { armDisengage, stopReason, USER_BACK, USER_MOVED } from "./disengage";
import { call, isStop, Stop } from "./helper";
import { outcomeOf } from "./history";
import { atSlot, colorNear, describeMatches, firstSlotMatching, isTestItemName, looksLike, NAME_VARIANTS, nameMatches, planRound, pngSize, settleGone, sizeMismatch, TEST_ITEMS_NOTE } from "./match";
import { routineRun } from "./RoutineRunState";
import { BUILTIN_PICTURES } from "./template";
import { eventEnabled, sendAutomationEvent, wantsScreenshot } from "./webhook";

export { routineRun, useRoutineRun } from "./RoutineRunState";

const logger = new Logger("SolRadar.Routine");

const POLL_MS = 500;
const WATCH_MS = 1000;
const GUARD_RECHECK_MS = 10_000;
// Share of count-text pixels whose bright state changed, on this many probes in a row, for "the item was used"
const BRIGHT_MIN = 0.04;
const CHANGE_CONFIRMS = 2;

const DAILY_TITLE: Area = { x: 43.75, y: 34.19, w: 12.5, h: 3.57 };
const DAILY_BUTTON: Area = { x: 45.83, y: 60.95, w: 8.33, h: 3.57 };

const VK: Record<string, number> = { Escape: 0x1B, Enter: 0x0D, Tab: 0x09, Backspace: 0x08, Space: 0x20 };

type Fail = { failed: OnFail; };
type Entry = { item: Item; total: number; perUse: number; };
type Cmd = WinInputCommand extends infer C ? C extends unknown ? Omit<C, "runId"> : never : never;

interface Ctx {
    token: number;
    // The id of this run's history record
    rec: string;
    pid: number;
    say: Say;
    test: boolean;
    frame: { id: number; w: number; h: number; } | null;
    // The frame kept just before a click that may spend the item
    baseline: number | null;
    item: Item | null;
    amount: number;
    slot: { index: number; pitchX: number; nameArea: Area; } | null;
    // Set once the amount was typed in this item pass
    amountTyped: boolean;
    // Where the details panel shows the first line of the selected item's description
    selectedInfo: Area | null;
    // Set once a step that may spend the item passed the Use gate in this item pass
    spent: boolean;
    // Set once any step passed the Use gate in this run, after which an input with no item checked is refused
    gated: boolean;
    // Counts the amount as used, at the moment the gate lets the click through
    onSpend: (() => void) | null;
    // The items whose buff icon was seen after their Use in this round
    iconSeen: Set<string>;
    usedRound: { item: Item; amount: number; }[];
    loaded: Set<string>;
    // Re-reads the guards. Set while the run waits for the round to end.
    recheck: (() => Promise<void>) | null;
}

// What the webhook needs about the run that is going. Null for test runs, which send nothing.
interface Hook { snipe: Snipe | null; entries: Entry[]; pid: number; started: boolean; ended: boolean; }

// The history record of the run that is going, and what it needs to close
interface Recording { id: string; pid: number; unsubscribe: () => void; }

const SHOT_WIDTH = 960;
const SHOT_QUALITY = 70;
const END_SHOT_MS = 5000;

let hook: Hook | null = null;
let recording: Recording | null = null;
let currentSay: Say = { logInfo: m => logger.info(m), logWarn: m => logger.warn(m) };

const gone = (): Stop => ({ stop: "superseded" });
const isFail = (err: unknown): err is Fail => typeof err === "object" && err !== null && "failed" in err;
const stopFail = (reason: string): Fail => ({ failed: { action: "stop", reason } });

async function setRun(runId: number): Promise<boolean> {
    try {
        await Native.setAutomationRun(runId);
        return true;
    } catch (err) {
        logger.warn(`Could not set the run: ${(err as Error).message}. Fully restart Discord (quit from the tray) to load the new native code.`);
        return false;
    }
}

const STORAGE_FULL = /storage is full/i;
const OUT_OF_ITEM = /^out of the item/i;

function reportLines(reason?: string): string[] {
    const { routineName, round, used } = routineRun.get();
    const lines = [`Routine: ${routineName}`];
    if (round) lines.push(`Round: ${round}`);
    for (const { item, total } of hook?.entries ?? []) lines.push(`${item.name}: used ${used[item.name] ?? 0} of ${total}`);
    if (reason) lines.push(`Reason: ${reason}`);
    return lines;
}

// Fire and forget: a slow or broken webhook must never hold up the runner. A screenshot is taken now, while Roblox is still in front.
// The mid-run snapshot is safe only because it is issued between awaited steps and the helper queue is FIFO. Never issue fire-and-forget helper calls inside the Use gate.
// Returns whether the event was queued.
function notify(kind: AutomationEvent, title: string, reason?: string, extra: string[] = []): boolean {
    const h = hook;
    if (!h || !eventEnabled(kind)) return false;
    const lines = [...extra, ...reportLines(reason)];
    const shot = wantsScreenshot(kind) && h.pid
        // No run id, so the picture is still taken after the run has stopped
        ? call<{ png?: string; visible?: boolean; }>({ op: "snapshot", pid: h.pid, save: true, look: true }).then(r => r.visible ? r.png : undefined, () => undefined)
        : Promise.resolve(undefined);
    void shot
        .then(png => sendAutomationEvent(kind, { snipe: h.snipe ?? undefined, title, lines, png }))
        .catch(err => logger.warn(`Webhook failed: ${(err as Error).message}`));
    return true;
}

// Every started run gets one closing message: the failure that ended it, or this one
function announceEnd(reason: string): void {
    const h = hook;
    if (h && !h.ended) announce(h, reason);
    hook = null;
}

function announce(h: Hook, reason: string): void {
    if (reason === "you came back" && notify("userBack", "You came back, routine stopped")) return;
    if (h.started) notify("finished", "Routine finished", reason);
}

// Recording must never stop or slow a run, so nothing in here throws
function recordEvent(id: string, level: "info" | "warn", text: string, jpg?: string): void {
    try {
        RunHistoryStore.event(id, level, text, jpg);
    } catch (err) {
        logger.warn(`Could not record the run: ${(err as Error).message}`);
    }
}

// The frame of the last snapshot, as a small picture kept with the event. A picture that cannot be taken is skipped.
async function recordShot(ctx: Ctx, text: string): Promise<void> {
    let jpg: string | undefined;
    try {
        jpg = (await send<{ jpg: string; }>(ctx, { op: "frameJpeg", w: SHOT_WIDTH, q: SHOT_QUALITY })).jpg;
    } catch { }
    recordEvent(ctx.rec, "info", text, jpg);
}

// A look only copies what shows where Roblox is, so it is safe when the user is back. The picture is kept only when the game is visible.
async function takeEndShot(pid: number): Promise<string | undefined> {
    try {
        const look = await call<{ visible?: boolean; }>({ op: "snapshot", pid, look: true });
        if (!look.visible) return undefined;
        return (await call<{ jpg: string; }>({ op: "frameJpeg", w: SHOT_WIDTH, q: SHOT_QUALITY })).jpg;
    } catch {
        return undefined;
    }
}

async function endRecording(rec: Recording, reason: string, warn: boolean, used: Record<string, number>): Promise<void> {
    try {
        const jpg = rec.pid ? await Promise.race([takeEndShot(rec.pid), new Promise<undefined>(r => setTimeout(r, END_SHOT_MS))]) : undefined;
        recordEvent(rec.id, warn ? "warn" : "info", `Ended: ${reason}`, jpg);
        RunHistoryStore.finish(rec.id, { endedBecause: reason, outcome: outcomeOf(reason, warn), used });
    } catch (err) {
        logger.warn(`Could not close the run record: ${(err as Error).message}`);
    }
}

function end(reason: string, warn: boolean): void {
    if (!routineRun.end(reason)) return;
    const rec = recording;
    recording = null;
    if (rec) {
        rec.unsubscribe();
        void endRecording(rec, reason, warn, routineRun.get().used);
    }
    announceEnd(reason);
    void setRun(0);
    (warn ? currentSay.logWarn : currentSay.logInfo).call(currentSay, `Routine: stopped, ${reason}`);
}

/** Stops the routine run and any click it still has queued. Does nothing when no run is going. */
export function stopRoutineRun(reason: string): void {
    end(reason, false);
}

// --- Helper access, every await is followed by a token check ---

function alive(ctx: Ctx): void {
    if (!routineRun.isCurrent(ctx.token)) throw gone();
}

async function send<T>(ctx: Ctx, cmd: Cmd): Promise<T> {
    alive(ctx);
    const res = await call<T>({ ...cmd, runId: ctx.token } as WinInputCommand);
    alive(ctx);
    return res;
}

async function pause(ctx: Ctx, ms: number): Promise<void> {
    await new Promise(r => setTimeout(r, ms));
    alive(ctx);
}

// Stops when the user is back, and also when the helper cannot say (it failed, or it restarted and is no longer armed)
async function watchUser(ctx: Ctx): Promise<void> {
    const why = await stopReason(true);
    if (why) throw { stop: why } satisfies Stop;
    alive(ctx);
}

/** Polls `probe` until it is true or the time is up (0 is no limit). Checks that the user is still away every second. */
async function waitUntil(ctx: Ctx, timeoutMs: number, probe: () => Promise<boolean>, recheck = ctx.recheck): Promise<boolean> {
    const endsAt = timeoutMs > 0 ? Date.now() + timeoutMs : Infinity;
    let lastWatch = Date.now();
    let lastRecheck = Date.now();
    for (; ;) {
        if (await probe()) return true;
        const left = endsAt - Date.now();
        if (left <= 0) return false;
        await pause(ctx, Math.min(POLL_MS, left));
        if (Date.now() - lastWatch >= WATCH_MS) {
            lastWatch = Date.now();
            await watchUser(ctx);
        }
        if (recheck && Date.now() - lastRecheck >= GUARD_RECHECK_MS) {
            lastRecheck = Date.now();
            await recheck();
        }
    }
}

async function snap(ctx: Ctx) {
    const res = await send<{ frameId: number; w: number; h: number; }>(ctx, { op: "snapshot", pid: ctx.pid });
    ctx.frame = { id: res.frameId, w: res.w, h: res.h };
    return ctx.frame;
}

async function readAreas(ctx: Ctx, areas: Area[]): Promise<string[][]> {
    return (await send<{ texts: string[][]; }>(ctx, { op: "readText", areas, variants: NAME_VARIANTS })).texts;
}

// --- References ---

function textOf(ctx: Ctx, ref: TextRef): string {
    if ("literal" in ref) return ref.literal;
    if (!ctx.item) throw { stop: "A step needs an item but none is being used" } satisfies Stop;
    return ref.item === "search" ? ctx.item.search : ref.item === "name" ? ctx.item.readName : String(ctx.amount);
}

function place<T extends { x: number; slot?: true; }>(ctx: Ctx, p: T): T {
    if (!p.slot) return p;
    if (!ctx.slot) throw { stop: "A step uses the slot before one was found" } satisfies Stop;
    return atSlot(p, ctx.slot.pitchX, ctx.slot.index);
}

async function ensureTemplate(ctx: Ctx, id: string, png: string): Promise<void> {
    if (ctx.loaded.has(id)) return;
    await send(ctx, { op: "loadTemplate", templateId: id, png });
    ctx.loaded.add(id);
}

// The items whose buff icon an "item icon" reference stands for: the items used this round when no item is being used
function iconItems(ctx: Ctx): Item[] {
    const items = ctx.item ? [ctx.item] : ctx.usedRound.filter(u => u.item.lasts === "roll").map(u => u.item);
    return items.filter(i => i.icon);
}

async function pictures(ctx: Ctx, ref: ImageRef): Promise<{ id: string; png: string; }[]> {
    if ("templateId" in ref) {
        const png = ref.png ?? BUILTIN_PICTURES[ref.templateId];
        return png ? [{ id: `img-${ref.templateId}`, png }] : [];
    }
    return iconItems(ctx).map(i => ({ id: `icon-${i.id}`, png: i.icon! }));
}

async function bestMatch(ctx: Ctx, pics: { id: string; png: string; }[], area: Area, grid?: Extract<Step, { kind: "waitImage"; }>["grid"]) {
    let best = { score: -1, at: { x: 0, y: 0 }, png: "" };
    for (const pic of pics) {
        await ensureTemplate(ctx, pic.id, pic.png);
        const res = await send<{ score: number; at: { x: number; y: number; }; }>(ctx, {
            op: "findImage",
            templateId: pic.id,
            area,
            grid: grid && { first: place(ctx, grid.first), pitchX: grid.pitchX, cells: grid.cells },
        });
        if (res.score > best.score) best = { score: res.score, at: res.at, png: pic.png };
    }
    return best;
}

// --- Checks ---

async function textHolds(ctx: Ctx, ref: TextRef, reads: string[]): Promise<boolean> {
    // The typed amount is trusted, because the clear holds Ctrl+A. A lone digit cannot be read through the see-through box
    if ("item" in ref && ref.item === "amount") return true;
    return nameMatches(reads, textOf(ctx, ref));
}

async function colorHolds(ctx: Ctx, step: CheckColor): Promise<boolean> {
    const { rgb } = await send<{ rgb: string; }>(ctx, { op: "pixel", at: place(ctx, step.point) });
    return colorNear(rgb, step.color, step.tolerance);
}

async function click(ctx: Ctx, spot: Spot): Promise<void> {
    const at = place(ctx, spot);
    const res = await send<{ clicked?: boolean; }>(ctx, { op: "click", pid: ctx.pid, fx: at.x, fy: at.y });
    if (!res.clicked) throw { stop: "Roblox did not come to the front, so nothing was clicked" } satisfies Stop;
}

// Runs checks on one snapshot. A text check with `fixBySpot` clicks it and reads once more before it fails.
async function runChecks(ctx: Ctx, checks: (CheckText | CheckColor)[]): Promise<void> {
    await snap(ctx);
    const texts = checks.filter((c): c is CheckText => c.kind === "checkText");
    const reads = texts.length ? await readAreas(ctx, texts.map(c => place(ctx, c.area))) : [];

    for (const check of checks) {
        let ok: boolean;
        if (check.kind === "checkColor") {
            ok = await colorHolds(ctx, check);
        } else {
            const area = place(ctx, check.area);
            ok = await textHolds(ctx, check.text, reads[texts.indexOf(check)]);
            if (!ok && check.fixBySpot) {
                // A test must not change the game, such as turning Auto roll on outside a biome
                if (ctx.test) throw stopFail("Turn Auto roll on first");
                await beforeClick(ctx, check.noSpend);
                await click(ctx, check.fixBySpot);
                await pause(ctx, 400);
                await snap(ctx);
                ok = await textHolds(ctx, check.text, (await readAreas(ctx, [area]))[0]);
            }
        }
        if (!ok) throw { failed: check.onFail } satisfies Fail;
    }
}

// The last gate before an item is spent: one fresh frame, with the slot tile and the selected item's description read from it
async function checkBeforeUse(ctx: Ctx): Promise<void> {
    const { item, slot, selectedInfo } = ctx;
    if (!item || !slot) refuse(ctx, "Refused to use: no slot was found for the item");
    if (!selectedInfo) refuse(ctx, "Refused to use: where the selected item description shows is not set");
    if (item && !item.describe) refuse(ctx, `Refused to use: the description of ${item.name} is not set`);
    if (!ctx.amountTyped) refuse(ctx, "Refused to use: the amount was never typed");

    await snap(ctx);
    const [tile, panel] = await readAreas(ctx, [slot.nameArea, selectedInfo]);
    if (!nameMatches(tile, item.readName)) throw stopFail(`Refused to use: the slot no longer shows ${item.readName}`);
    // A used-up item leaves the panel reading "Empty": the item is out, not wrong
    if (panel.some(read => looksLike(read, "Empty"))) throw { failed: { action: "skip", reason: `Out of the item: the panel shows Empty for ${item.name}` } } satisfies Fail;
    // Use acts on the selected item, which can differ from the tile that was clicked. The panel shows no name, so its description tells the items apart
    if (!describeMatches(panel, item.describe!)) throw stopFail(`Refused to use: the selected item does not show "${item.describe}"`);
    await recordShot(ctx, `Gate passed for ${item.name}`);
    ctx.baseline = (await send<{ frameId: number; }>(ctx, { op: "keepFrame" })).frameId;
}

// With an item slot selected any click or key may spend the item, so each one passes the gate unless it opts out.
// The amount counts as used here, before the click, so a failure after it can never leave the total short.
async function beforeClick(ctx: Ctx, noSpend?: true): Promise<void> {
    if (noSpend) return;
    if (!ctx.slot) {
        // The game keeps the last item selected, so after the first Use any ungated input could spend it again
        if (ctx.gated) refuse(ctx, "An input step ran with no item checked");
        return;
    }
    if (ctx.spent) refuse(ctx, "A second input in the same item pass could use the item again");
    await checkBeforeUse(ctx);
    ctx.gated = true;
    ctx.spent = true;
    ctx.onSpend?.();
}

// Reading a popup title only explains a stop, it never decides a click
async function explainFailure(ctx: Ctx): Promise<string | null> {
    try {
        if (!ctx.frame) return null;
        const [title, button] = await readAreas(ctx, [DAILY_TITLE, DAILY_BUTTON]);
        if (title.some(r => looksLike(r, "Daily Rewards")) || button.some(r => looksLike(r, "Claim"))) return "a Daily Rewards window covers the game";
    } catch { }
    return null;
}

// A stop because a check or the Use gate said no
function failRun(ctx: Ctx, reason: string): void {
    // A run that was replaced must not speak for the new one
    if (!routineRun.isCurrent(ctx.token)) return;
    const kind = STORAGE_FULL.test(reason) ? "storageFull" : OUT_OF_ITEM.test(reason) ? "outOfItem" : "checkFailed";
    // When the event is off, the run end still sends "finished" with the reason
    if (notify(kind, kind === "storageFull" ? "Aura storage is full" : kind === "outOfItem" ? "Out of the item" : "A check failed", reason) && hook) hook.ended = true;
}

async function giveUp(ctx: Ctx, onFail: OnFail): Promise<never> {
    const reason = await explainFailure(ctx) ?? onFail.reason;
    failRun(ctx, reason);
    throw { stop: reason } satisfies Stop;
}

function refuse(ctx: Ctx, reason: string): never {
    failRun(ctx, reason);
    throw { stop: reason } satisfies Stop;
}

// --- Steps ---

async function holds(ctx: Ctx, when: NonNullable<Step["when"]>): Promise<boolean> {
    await snap(ctx);
    const area = place(ctx, when.area);
    let present = true;
    if (when.text) present = await textHolds(ctx, when.text, (await readAreas(ctx, [area]))[0]);
    else if (when.image) present = (await bestMatch(ctx, await pictures(ctx, when.image), area)).score >= 0.8;
    return present === when.present;
}

async function exec(ctx: Ctx, step: Step): Promise<void> {
    routineRun.update({ step: `${ctx.item?.name ?? "Setup"}: ${step.kind}` });

    switch (step.kind) {
        case "click":
            await beforeClick(ctx, step.noSpend);
            await click(ctx, step.spot);
            if (step.afterMs > 0) await pause(ctx, step.afterMs);
            return;
        case "clickIfSeen": {
            const pics = await pictures(ctx, step.image);
            if (!pics.length) return;
            const area = place(ctx, step.area);
            await snap(ctx);
            const best = await bestMatch(ctx, pics, area);
            const size = pngSize(best.png);
            if (best.score < step.minScore || !size) return;
            const { w, h } = ctx.frame!;
            await beforeClick(ctx, step.noSpend);
            await click(ctx, { x: best.at.x + size.w / w * 50, y: best.at.y + size.h / h * 50 });
            return;
        }
        case "type":
            if (step.enterAfter) await beforeClick(ctx, step.noSpend);
            await send(ctx, { op: "type", pid: ctx.pid, text: textOf(ctx, step.text), clear: step.clearFirst, enter: step.enterAfter });
            if ("item" in step.text && step.text.item === "amount") ctx.amountTyped = true;
            await pause(ctx, 150);
            return;
        case "key": {
            const vk = VK[step.key] ?? (/^[A-Za-z0-9]$/.test(step.key) ? step.key.toUpperCase().charCodeAt(0) : undefined);
            if (vk === undefined) throw { stop: `Unknown key ${step.key}` } satisfies Stop;
            await beforeClick(ctx, step.noSpend);
            await send(ctx, { op: "key", pid: ctx.pid, vk });
            return;
        }
        case "wait":
            if (step.ms > 0) await waitUntil(ctx, step.ms, async () => false);
            return;
        case "waitText": {
            const area = place(ctx, step.area);
            const ok = await waitUntil(ctx, step.timeoutMs, async () => {
                await snap(ctx);
                return textHolds(ctx, step.text, (await readAreas(ctx, [area]))[0]);
            });
            if (!ok) throw { failed: step.onFail } satisfies Fail;
            return;
        }
        case "checkText":
        case "checkColor":
            await runChecks(ctx, [step]);
            return;
        case "waitImage": {
            const pics = await pictures(ctx, step.image);
            if (!pics.length) return;
            const area = place(ctx, step.area);
            const icon = "item" in step.image;
            // "Gone" means something only if the icon was there first
            const unseen = icon && step.until === "gone" ? iconItems(ctx).find(i => !ctx.iconSeen.has(i.id)) : undefined;
            if (unseen) throw stopFail(`Could not see the ${unseen.name} icon after using it`);

            let goneSince: number | null = null;
            const ok = await waitUntil(ctx, step.timeoutMs, async () => {
                await snap(ctx);
                const seen = (await bestMatch(ctx, pics, area, step.grid)).score >= step.minScore;
                if (step.until === "seen") return seen;
                // A toast over the buff bar must not end the wait
                const settled = settleGone(goneSince, !seen, Date.now());
                goneSince = settled.since;
                return settled.settled;
            });
            // An item icon wait guards the pacing of the rounds, so it never skips or retries
            if (!ok) throw icon ? stopFail(step.until === "seen" ? `Could not see the ${ctx.item?.name ?? "item"} icon after using it` : step.onFail.reason) : { failed: step.onFail } satisfies Fail;
            if (icon && step.until === "seen" && ctx.spent) for (const i of iconItems(ctx)) ctx.iconSeen.add(i.id);
            return;
        }
        case "waitChange": {
            const area = place(ctx, step.area);
            if (ctx.baseline === null) {
                await snap(ctx);
                ctx.baseline = (await send<{ frameId: number; }>(ctx, { op: "keepFrame" })).frameId;
            }
            // Against the frame from before the click, so background motion that stops again does not count
            let streak = 0;
            const ok = await waitUntil(ctx, step.timeoutMs, async () => {
                await snap(ctx);
                const { diff } = await send<{ diff: number; }>(ctx, { op: "frameDiff", area, since: ctx.baseline!, bright: true });
                streak = diff >= BRIGHT_MIN ? streak + 1 : 0;
                return streak >= CHANGE_CONFIRMS;
            });
            if (!ok) throw { failed: step.onFail } satisfies Fail;
            return;
        }
        case "findSlot": {
            const expected = textOf(ctx, step.text);
            const areas = Array.from({ length: step.count }, (_, i) => atSlot(step.nameArea, step.pitchX, i));
            let found = -1;
            const ok = await waitUntil(ctx, step.timeoutMs, async () => {
                await snap(ctx);
                found = firstSlotMatching(await readAreas(ctx, areas), expected);
                return found >= 0;
            });
            if (!ok) throw { failed: step.onFail } satisfies Fail;
            ctx.slot = { index: found, pitchX: step.pitchX, nameArea: areas[found] };
            return;
        }
    }
}

/** "out" means the item was not found, so its remaining steps are skipped. */
async function runSteps(ctx: Ctx, steps: Step[]): Promise<"done" | "nextRound" | "out"> {
    const retries = new Map<number, number>();
    for (let i = 0; i < steps.length;) {
        const step = steps[i];
        try {
            if (!step.when || await holds(ctx, step.when)) await exec(ctx, step);
            i++;
        } catch (err) {
            if (!isFail(err)) throw err;
            // Once the item may be spent, a skip or a retry could spend it again
            const failed: OnFail = ctx.spent ? { ...err.failed, action: "stop" } : err.failed;
            if (failed.action === "skip" && (step.kind === "findSlot" || OUT_OF_ITEM.test(failed.reason))) return "out";
            if (failed.action === "skip") { i++; continue; }
            if (failed.action === "nextRound") return "nextRound";
            const tried = retries.get(i) ?? 0;
            if (failed.action === "retry" && tried < (failed.retries ?? 1)) {
                retries.set(i, tried + 1);
                i = Math.max(0, i - (failed.backSteps ?? 0));
                continue;
            }
            await giveUp(ctx, failed);
        }
    }
    return "done";
}

async function runGuards(ctx: Ctx, routine: Routine): Promise<void> {
    const guards = routine.loop?.guards ?? [];
    if (!guards.length) return;
    try {
        await runChecks(ctx, guards);
    } catch (err) {
        if (isFail(err)) await giveUp(ctx, err.failed);
        throw err;
    }
}

// --- The run ---

// Typing without Enter does not spend, every other input step is gated while a slot is selected
function isGated(step: Step): boolean {
    if ("noSpend" in step && step.noSpend) return false;
    switch (step.kind) {
        case "click": case "clickIfSeen": case "key": return true;
        case "type": return step.enterAfter;
        case "checkText": return !!step.fixBySpot;
        default: return false;
    }
}

function problem(routine: Routine, entries: Entry[], test: boolean): string | null {
    if (!entries.length) return "the trigger has no items";
    for (const { item } of entries) {
        if (!item.describe) return `Set the description of ${item.name} first`;
    }
    for (const { item } of entries) {
        if (test) break;
        if (item.lasts === "roll" && !item.icon) return `${item.name} has no buff icon, so the end of a round cannot be seen`;
        if (item.lasts === "timer" && !(item.durationSec && item.durationSec > 0)) return `${item.name} has no duration`;
    }
    const invalid = routineProblem(routine);
    if (invalid) return invalid;
    // Without this wait the next round could use the item again while the effect still runs
    const waitsForBuff = routine.loop!.afterRound.some(s => s.kind === "waitImage" && s.until === "gone" && "item" in s.image);
    if (!test && entries.some(e => e.item.lasts === "roll") && !waitsForBuff) return "This routine has no wait for the buff to end";
    return null;
}

/** The part of the validity check that needs no trigger, so the editor can show the same message. */
export function routineProblem(routine: Routine): string | null {
    if (!routine.loop) return "the routine has no loop";
    if (!routine.selectedInfo) return "Pick where the selected item's description shows first";
    const steps = routine.loop.perItem;
    const found = steps.findIndex(step => step.kind === "findSlot");
    if (found < 0 || !steps.slice(found + 1).some(isGated)) return "This routine has no Use step after the item check";
    return null;
}

async function prepare(ctx: Ctx, routine: Routine, uri: string): Promise<void> {
    const pid = await findRobloxWindow(uri, ctx.say);
    alive(ctx);
    if (pid === null) throw { stop: "no Roblox window" } satisfies Stop;
    ctx.pid = pid;

    if (settings.store.winMaximize) await send(ctx, { op: "maximize", pid });
    const size = await send<{ w: number; h: number; }>(ctx, { op: "info", pid });
    if (sizeMismatch(size, routine.pickedAt)) {
        throw { stop: `Roblox is ${size.w}x${size.h}, the routine was set up at ${routine.pickedAt.w}x${routine.pickedAt.h}` } satisfies Stop;
    }
}

async function playRounds(ctx: Ctx, routine: Routine, entries: Entry[]): Promise<void> {
    const loop = routine.loop!;
    const state = entries.map(e => ({ itemId: e.item.id, left: e.total, perUse: e.perUse, out: false }));
    const used: Record<string, number> = {};

    if (hook) {
        hook.started = true;
        notify("started", "Routine started");
    }
    routineRun.update({ step: "Checking the game" });
    await runGuards(ctx, routine);
    await runSteps(ctx, routine.before);

    for (let round = 1; ; round++) {
        ctx.recheck = null;
        await runGuards(ctx, routine);

        const plan = planRound(state);
        if (!plan.length) return end("every item was used or is out", false);

        routineRun.update({ round });
        ctx.usedRound = [];
        for (const { itemId, amount } of plan) {
            const entry = entries.find(e => e.item.id === itemId)!;
            const row = state.find(s => s.itemId === itemId)!;
            ctx.item = entry.item;
            ctx.amount = amount;
            ctx.slot = null;
            ctx.amountTyped = false;
            ctx.baseline = null;
            ctx.spent = false;
            ctx.iconSeen.delete(entry.item.id);
            ctx.onSpend = () => {
                row.left -= amount;
                used[entry.item.name] = (used[entry.item.name] ?? 0) + amount;
                ctx.usedRound.push({ item: entry.item, amount });
                routineRun.update({ used: { ...used } });
            };

            const result = await runSteps(ctx, loop.perItem);
            if (result === "out") {
                row.out = true;
                ctx.say.logInfo(`Routine: out of ${entry.item.name}`);
                if (routineRun.isCurrent(ctx.token)) notify("outOfItem", `Out of ${entry.item.name}`, undefined, [`Item: ${entry.item.name}`]);
            } else if (result === "done") {
                // An item that was never used would be planned again forever
                if (!ctx.spent) throw { stop: `The routine finished ${entry.item.name} without using it` } satisfies Stop;
                if (routineRun.isCurrent(ctx.token)) notify("itemUsed", `Used ${entry.item.name}`, undefined, [`Used ${amount} ${entry.item.name}`]);
            } else {
                break;
            }
        }
        ctx.item = null;
        ctx.slot = null;
        ctx.onSpend = null;

        ctx.say.logInfo(`Routine: round ${round}, used ${ctx.usedRound.map(u => `${u.amount} ${u.item.name}`).join(", ") || "nothing"}`);
        if (ctx.test) return end("test round done", false);

        ctx.recheck = () => runGuards(ctx, routine);
        await runSteps(ctx, loop.afterRound);

        const timers = ctx.usedRound.filter(u => u.item.lasts === "timer");
        if (timers.length) {
            routineRun.update({ step: "Waiting for the timers" });
            const ms = Math.max(...timers.map(u => u.amount * (u.item.durationSec ?? 0) * 1000));
            if (ms > 0) await waitUntil(ctx, ms, async () => false);
        }
    }
}

// Takes the run slot before any await, so a stop that comes while the run is still starting finds it.
// Returns the say the run must use, which also writes every line to the run's record.
function open(routine: Routine, snipeId: number | null, say: Say, report: { snipe: Snipe | null; entries: Entry[]; } | null, entries: Entry[], test: boolean): { token: number; rec: string; say: Say; } {
    if (routineRun.get().status === "running") stopRoutineRun("superseded");
    const token = routineRun.begin(snipeId, routine.name, "Starting");
    currentSay = say;
    // Taken with the token, so a stop during the start still announces its end
    hook = report && { ...report, pid: 0, started: false, ended: false };

    const trigger = report?.snipe?.trigger;
    const rec = RunHistoryStore.begin({
        test,
        routineName: routine.name,
        triggerName: trigger?.name ?? null,
        biome: trigger && hasBiomeCheck(trigger.type) ? formatBiomes(expectedBiomes(trigger)) : null,
        totals: Object.fromEntries(entries.map(e => [e.item.name, e.total])),
    });
    let lastStep = "Starting";
    const unsubscribe = routineRun.subscribe(s => {
        if (!s.step || s.step === lastStep) return;
        lastStep = s.step;
        recordEvent(rec, "info", s.step);
    });
    recording = { id: rec, pid: 0, unsubscribe };

    const recorded: Say = {
        logInfo: m => { say.logInfo(m); recordEvent(rec, "info", m); },
        logWarn: m => { say.logWarn(m); recordEvent(rec, "warn", m); },
    };
    return { token, rec, say: recorded };
}

async function run(token: number, opts: { routine: Routine; entries: Entry[]; uri: string; say: Say; rec: string; test: boolean; }): Promise<void> {
    const { routine, entries, uri, say, rec, test } = opts;
    const ctx: Ctx = {
        token, rec, pid: 0, say, test, frame: null, baseline: null, item: null, amount: 0, slot: null, amountTyped: false,
        selectedInfo: routine.selectedInfo ?? null, spent: false, gated: false, onSpend: null, iconSeen: new Set(),
        usedRound: [], loaded: new Set(), recheck: null,
    };
    routineRun.update({ totals: Object.fromEntries(entries.map(e => [e.item.name, e.total])) });

    try {
        // The first helper call comes before the run id is set: a helper that starts now forgets the id
        await watchUser(ctx);
        if (!await setRun(token)) return end("the input helper is outdated, restart Discord", true);
        alive(ctx);

        // A late Play click would land on the inventory, so it goes first
        while (windowsAutoPlay.get().status !== "idle") {
            routineRun.update({ step: "Waiting for the Play click to end" });
            await pause(ctx, 1000);
        }
        await watchUser(ctx);

        await prepare(ctx, routine, uri);
        if (hook) hook.pid = ctx.pid;
        if (recording?.id === rec) recording.pid = ctx.pid;
        await snap(ctx);
        await recordShot(ctx, "Started");
        await playRounds(ctx, routine, entries);
    } catch (err) {
        if (!routineRun.isCurrent(token)) return;
        if (!isStop(err)) return end(`error: ${(err as Error)?.message ?? String(err)}`, true);
        if (err.stop === USER_BACK || err.stop === USER_MOVED) return end("you came back", false);
        // This run is still current, so the helper dropped its command: it restarted and no longer knows the run
        if (err.stop === "superseded") return end("the input helper restarted", true);
        end(err.stop, true);
    }
}

function lookup(routineId: string, itemIds: { itemId: string; total: number; perUse: number; }[]) {
    const routine = AutomationStore.routine(routineId);
    if (!routine) return "the routine no longer exists";
    const entries: Entry[] = [];
    for (const { itemId, total, perUse } of itemIds) {
        const item = AutomationStore.item(itemId);
        if (!item) return "an item no longer exists";
        entries.push({ item, total, perUse });
    }
    return { routine, entries };
}

/** Runs the trigger's routine on the Roblox window of this snipe. Does nothing unless every start rule holds. */
export function startRoutineRun(snipe: Snipe): void {
    const auto = snipe.trigger.automation;
    if (!settings.store.inputAutomationEnabled || !auto?.enabled) return;

    const found = lookup(auto.routineId, auto.items);
    const reason = typeof found === "string" ? found : problem(found.routine, found.entries, false);
    if (reason || typeof found === "string") return snipe.logWarn(`Routine: not started, ${reason}`);

    const { token, rec, say } = open(found.routine, snipe.id, snipe, { snipe, entries: found.entries }, found.entries, false);
    void run(token, { ...found, uri: snipe.getJoinUri() ?? "", say, rec, test: false });
}

/** Runs one round of a routine with a test item and amount 1, with no wait after the round. Not tied to a snipe. Returns why it refused, or null once it ran. */
export function testRoutineOnce(routineId: string, itemId: string): Promise<string | null> {
    return testRun(routineId, itemId, 1, true);
}

/** Runs every round of a routine like a real run, with a test item used once per round, up to 3 times. Not tied to a snipe, so it sends no webhook. Returns why it refused, or null once it ran. */
export function testRoutineFull(routineId: string, itemId: string, total: number): Promise<string | null> {
    return testRun(routineId, itemId, Math.min(3, Math.max(1, Math.floor(total))), false);
}

async function testRun(routineId: string, itemId: string, total: number, test: boolean): Promise<string | null> {
    const say: Say = { logInfo: m => logger.info(m), logWarn: m => logger.warn(m) };
    const refuseTest = (why: string) => {
        say.logWarn(`Routine: test refused, ${why}`);
        return why;
    };
    const found = lookup(routineId, [{ itemId, total, perUse: 1 }]);
    if (typeof found === "string") return refuseTest(found);
    if (!found.entries[0].item.testItem) return refuseTest(`${found.entries[0].item.name} is not marked as a test item`);
    if (!isTestItemName(found.entries[0].item.readName)) return refuseTest(TEST_ITEMS_NOTE);
    if (!settings.store.inputAutomationEnabled) return refuseTest("input automation is off");
    const reason = problem(found.routine, found.entries, test);
    if (reason) return refuseTest(reason);

    const started = open(found.routine, null, say, null, found.entries, true);
    // The click on the test button must not count as the user coming back
    await armDisengage();
    await run(started.token, { ...found, uri: "", say: started.say, rec: started.rec, test });
    return null;
}
