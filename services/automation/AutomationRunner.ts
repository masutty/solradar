/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Logger } from "../../logger";
import type { Snipe } from "../../models/Snipe";
import type { WinInputCommand } from "../../native";
import { settings } from "../../settings";
import { Area, AutomationStore, CheckColor, CheckText, ImageRef, Item, OnFail, Plan, Routine, Spot, Step, TextRef } from "../../stores/AutomationStore";
import { RunHistoryStore } from "../../stores/RunHistoryStore";
import { expectedBiomes, formatBiomes, hasBiomeCheck } from "../../stores/TriggerStore";
import { Native } from "../../utils";
import { clickPlayNow, findRobloxWindow, Say, windowsAutoPlay } from "../WindowsAutoPlay";
import { doneCard, failCard, nowText, RunInfo, runningCard, screenshotCard } from "./cards";
import { dailyWindow, isDailyTitle } from "./daily";
import { armDisengage, disarmDisengage, graceLeft, PURCHASE_OPEN, stopReason, USER_BACK, USER_MOVED } from "./disengage";
import { readEnterGame, seesGame, seesPixels, seesRoll } from "./enterGame";
import { enterGameAnywhere, enterGameBlock, NEEDS_ENTER_GAME, resolveEnterGame } from "./enterPixels";
import type { GameState } from "./gameLog";
import { watchGame } from "./gameWatch";
import { call, isStop, Stop } from "./helper";
import { outcomeOf } from "./history";
import { cleanSize, layoutProblem, pictureTilePx } from "./layout";
import type { LiveCard } from "./liveCard";
import { amountHolds, amountReadMatches, atSlot, colorNear, describeMatches, exactSearch, firstSlotMatching, isTestItemName, looksLike, NAME_VARIANTS, nameMatches, pngSize, settleGone, TEST_ITEMS_NOTE } from "./match";
import { capForTest, planProblem, planTotals, stepItemId, usedItemIds } from "./plan";
import { reportPurchase } from "./purchase";
import { eventEnabled, frameShot, liveCard, lookShot, marked, Message, noPictureNote, notifyFailure, PICTURE_QUALITY, PICTURE_WIDTH, playLineOf, post, reportNotStarted, sentence, Shot, wantsPicture } from "./report";
import { routineRun } from "./RoutineRunState";
import { runningPlanForTrigger } from "./runsOn";
import { pictureScale } from "./scale";
import { BUILTIN_PICTURES, BUILTIN_TILE_PX, routineForSize, TEMPLATE_ROUTINE_ID, templateLayoutProblem } from "./template";

export { routineRun, useRoutineRun } from "./RoutineRunState";

const logger = new Logger("SolRadar.Routine");

const POLL_MS = 500;
const WATCH_MS = 1000;
const GUARD_RECHECK_MS = 10_000;
// Share of count-text pixels whose bright state changed, on this many probes in a row, for "the item was used"
const BRIGHT_MIN = 0.04;
const CHANGE_CONFIRMS = 2;
// How often the wait looks at the buff bar, and the longest pause between two looks that still counts as continuous
const PROBE_MS = 1000;
const PROBE_GAP_MS = 3000;
// How long the start looks at the buff bar. One frame can miss an icon behind a toast, so any frame that shows it counts.
const DETECT_MS = 2500;

// A Daily Rewards window that stays after this many clicks on its X ends the run like before
const MAX_DAILY_CLOSES = 3;

const VK: Record<string, number> = { Escape: 0x1B, Enter: 0x0D, Tab: 0x09, Backspace: 0x08, Space: 0x20 };

type Fail = { failed: OnFail; };
// `total` is null for an item with no limit
type Entry = { item: Item; total: number | null; };
type IconStep = Extract<Step, { kind: "waitImage"; }>;
// `tilePx` is the buff tile height where the picture was cut, unset when unknown
type Picture = { id: string; png: string; tilePx?: number; builtin?: true; };
type Cmd = WinInputCommand extends infer C ? C extends unknown ? Omit<C, "runId"> : never : never;

interface Ctx {
    token: number;
    // The id of this run's history record
    rec: string;
    pid: number;
    // The Roblox client size read when the run started
    size: { w: number; h: number; } | null;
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
    // The slot of the last pass that used its item, kept for a repeat use of the same item. Any click or typing in between clears it.
    // The slot of the last use and the amount known to be in the box, kept only while no other input happened
    repeat: { itemId: string; slot: NonNullable<Ctx["slot"]>; amount: number | null; } | null;
    // Set once the amount box was read as the wanted amount in this item pass
    amountRead: boolean;
    // Set once the amount check passed in this item pass, because the amount was typed or read. The Use gate needs it.
    amountVerified: boolean;
    // Where the details panel shows the first line of the selected item's description
    selectedInfo: Area | null;
    // Set once a step that may spend the item passed the Use gate in this item pass
    spent: boolean;
    // Set once any step passed the Use gate in this run, after which an input with no item checked is refused
    gated: boolean;
    // Counts the amount as used, at the moment the gate lets the click through
    onSpend: (() => void) | null;
    // The items whose buff icon was seen after their Use in this item pass
    iconSeen: Set<string>;
    // The item of this pass is not waited for, so its buff icon is not looked for after the Use
    spam: boolean;
    // The per-item step that waits for the buff icon, which also tells what is active
    iconStep: IconStep | null;
    loaded: Set<string>;
    // Re-reads the guards. Set while the run waits for an effect to end.
    recheck: (() => Promise<void>) | null;
    proof: Proof | null;
    // The search box gets the item's plain search text in this item pass, because its exact name found nothing
    plainSearch: boolean;
    // Set once the plain text found an item the exact one did not, so the game no longer reads patterns and the rest of the run skips them
    noPatterns: boolean;
    // How often the Daily Rewards window was closed in this run
    dailyCloses: number;
    // Set when it was closed since the steps started: it may have taken a click of theirs, so a step that then fails starts them over
    dailyClosed: boolean;
}

// What the webhook needs about the run that is going. Null for test runs, which send nothing.
interface Hook {
    snipe: Snipe | null;
    routine: string;
    entries: Entry[];
    pid: number;
    started: boolean;
    startedAt: number;
    /** The message that follows the run, when there is one. */
    card: LiveCard<Message> | null;
    /** Names of the items that ran out. */
    out: Set<string>;
    failure: { item?: string; spent: boolean; proof: Proof | null; shot?: Promise<Shot>; } | null;
}

// What the last check looked at, so a failure can show it. A point has no size.
interface Proof { area: { x: number; y: number; w?: number; h?: number; }; want?: string; got?: string; }

// The history record of the run that is going, and what it needs to close
interface Recording { id: string; pid: number; unsubscribe: () => void; }

const SHOT_WIDTH = 960;
const SHOT_QUALITY = 70;
const END_SHOT_MS = 5000;
// The exact search shows its item at once or not at all, so it gets less time than the plain one after it
const EXACT_SEARCH_MS = 4000;
// The game can flash the whole screen white for a moment, and then nothing is read. A check that fails is read again for this long.
const READ_AGAIN_MS = 4000;
const HIDDEN_GAME_MS = 12_000;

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
// Play tells the user itself, so a run that stops because of it stays quiet
const PLAY_FAILED = "Click Play did not get into the game";

const runInfo = (h: Hook, used: Record<string, number>): RunInfo => ({
    trigger: h.snipe?.trigger.name,
    routine: h.routine,
    play: h.snipe ? playLineOf(h.snipe.id) : undefined,
    items: h.entries.map(({ item, total }) => ({ name: item.name, used: used[item.name] ?? 0, total })),
    out: [...h.out],
});

function showProgress(): void {
    if (!hook?.started) return;
    const { step, used } = routineRun.get();
    if (step) hook.card?.update({ card: runningCard({ ...runInfo(hook, used), now: nowText(step), at: Math.floor(hook.startedAt / 1000) }) });
}

// What the user reads about a failure, from the reason the run logs
function failureText(h: Hook, reason: string): { title: string; why: string; fix?: string; } {
    const f = h.failure;
    if (STORAGE_FULL.test(reason)) return { title: "Aura storage is full", why: "The routine stopped, because the Roll button was not there.", fix: "make room in the aura storage" };
    const title = !h.started ? `${h.routine} did not start` : f?.item ? `Stopped ${f.spent ? "after" : "before"} using ${f.item}` : `${h.routine} stopped`;
    const why = /^Refused to use: the selected item does not show/.test(reason) ? "The wrong item was selected, so nothing was used." : sentence(reason.replace(/^Refused to use: /, ""));
    return { title, why };
}

// The picture of a failure that had no check behind it is taken here, before the notification could cover the game
async function tellFailure(h: Hook, reason: string, endShot: Promise<unknown>): Promise<void> {
    const kind = STORAGE_FULL.test(reason) ? "storageFull" : "checkFailed";
    const { title, why, fix } = failureText(h, reason);
    const { proof, shot } = h.failure ?? {};
    const taken = await (shot ?? (h.pid && wantsPicture(kind) ? lookShot(h.pid) : {}));
    const jpg = await marked(taken, proof?.area);
    post(kind, { jpg, card: failCard({ trigger: h.snipe?.trigger.name, routine: h.routine, title, why, want: proof?.want, got: proof?.got, fix, soft: kind === "storageFull", noPicture: noPictureNote(taken) }) });
    // The notification must not show on the last picture of the run
    await endShot;
    notifyFailure(title, why);
}

// Tells how the run ended: a failure gets its own message, because an edit does not notify anyone. Never waits and never throws.
function announceEnd(h: Hook, reason: string, warn: boolean, used: Record<string, number>, endShot: Promise<string | undefined>): void {
    const outcome = outcomeOf(reason, warn);
    const failed = outcome === "failed" || outcome === "outOfItem";
    if (failed && reason !== PLAY_FAILED) void tellFailure(h, reason, endShot).catch(err => logger.warn(`Could not report the failure: ${(err as Error).message}`));
    // Before the start the card is still the one of Play, which stays true
    if (!h.started) return;

    const told = outcome === "purchase" || (failed && eventEnabled(STORAGE_FULL.test(reason) ? "storageFull" : "checkFailed"));
    const card = doneCard({ ...runInfo(h, used), reason, outcome, tookMs: Date.now() - h.startedAt, told });
    const withPicture = outcome === "finished" && wantsPicture("finished");
    void endShot.then(jpg => {
        const message = { card, jpg: withPicture ? jpg : undefined };
        if (h.card) h.card.close(message);
        else if (!told) post("finished", message);
    });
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

async function endRecording(rec: Recording, reason: string, warn: boolean, used: Record<string, number>, shot: Promise<string | undefined>): Promise<void> {
    try {
        const jpg = await shot;
        recordEvent(rec.id, warn ? "warn" : "info", `Ended: ${reason}`, jpg);
        RunHistoryStore.finish(rec.id, { endedBecause: reason, outcome: outcomeOf(reason, warn), used });
    } catch (err) {
        logger.warn(`Could not close the run record: ${(err as Error).message}`);
    }
}

function end(reason: string, warn: boolean): void {
    if (!routineRun.end(reason)) return;
    const { used } = routineRun.get();
    const rec = recording;
    const h = hook;
    recording = null;
    hook = null;
    const shot: Promise<string | undefined> = rec?.pid ? Promise.race([takeEndShot(rec.pid), new Promise<undefined>(r => setTimeout(r, END_SHOT_MS))]) : Promise.resolve(undefined);
    if (rec) {
        rec.unsubscribe();
        void endRecording(rec, reason, warn, used, shot);
    }
    if (h) announceEnd(h, reason, warn, used, shot);
    void setRun(0);
    void disarmDisengage();
    (warn ? currentSay.logWarn : currentSay.logInfo).call(currentSay, `Routine: stopped, ${reason}`);
}

/** Stops watching the user unless a routine run or the Play click still needs it. */
export function disarmWhenIdle(): void {
    if (routineRun.get().status === "idle" && windowsAutoPlay.get().status === "idle") void disarmDisengage();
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

/** Asks again for a short while before a no counts. Each ask must look at a new frame. */
async function readAgain(ctx: Ctx, probe: () => Promise<boolean>, forMs = READ_AGAIN_MS): Promise<boolean> {
    return waitUntil(ctx, forMs, unlessDaily(ctx, probe), null);
}

// A look that did not find its thing may have found the Daily Rewards window over it: that one is closed before the next look
const unlessDaily = (ctx: Ctx, probe: () => Promise<boolean>) => async () => {
    if (await probe()) return true;
    await closeDaily(ctx);
    return false;
};

/** Closes the Daily Rewards window with its X when the last snapshot shows its title. Never claims, and never clicks without the title. */
async function closeDaily(ctx: Ctx): Promise<boolean> {
    if (!ctx.frame || ctx.dailyCloses >= MAX_DAILY_CLOSES) return false;
    const { title, close } = dailyWindow(ctx.frame);
    if (!isDailyTitle((await readAreas(ctx, [title]))[0])) return false;
    ctx.dailyCloses++;
    ctx.dailyClosed = true;
    ctx.say.logInfo("Routine: closed the Daily Rewards window");
    await click(ctx, close);
    await pause(ctx, 600);
    return true;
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
    if (ref.item === "search") return ctx.plainSearch ? ctx.item.search : exactSearch(ctx.item.readName);
    return ref.item === "name" ? ctx.item.readName : String(ctx.amount);
}

function place<T extends { x: number; slot?: true; }>(ctx: Ctx, p: T): T {
    if (!p.slot) return p;
    if (!ctx.slot) throw { stop: "A step uses the slot before one was found" } satisfies Stop;
    return atSlot(p, ctx.slot.pitchX, ctx.slot.index);
}

const OUTDATED_HELPER = "the input helper is outdated, restart Discord";

// A helper from before resizing ignores the scale and returns no size, so a run stops before it clicks
async function probeScale(ctx: Ctx) {
    const res = await send<{ w?: number; }>(ctx, { op: "loadTemplate", templateId: "probe-scale", png: BUILTIN_PICTURES["buff-bar-plus-2"], scale: 0.5 });
    if (res.w === undefined) throw { stop: OUTDATED_HELPER } satisfies Stop;
}

// Returns the id the picture is loaded under, one per scale
async function ensureTemplate(ctx: Ctx, pic: Picture): Promise<string> {
    const scale = pictureScale(pic.tilePx, pictureTilePx(AutomationStore.layout(), ctx.size ?? undefined, !!pic.builtin));
    const id = `${pic.id}@${scale.toFixed(3)}`;
    if (ctx.loaded.has(id)) return id;
    const res = await send<{ w?: number; }>(ctx, { op: "loadTemplate", templateId: id, png: pic.png, scale });
    if (scale !== 1 && res.w === undefined) throw { stop: OUTDATED_HELPER } satisfies Stop;
    ctx.loaded.add(id);
    return id;
}

// The items whose buff icon an "item icon" reference stands for: the item that is being used
function iconItems(ctx: Ctx): Item[] {
    return ctx.item?.icon ? [ctx.item] : [];
}

const iconPicture = (item: Item): Picture => ({ id: `icon-${item.id}`, png: item.icon!, tilePx: item.iconTilePx });

async function pictures(ctx: Ctx, ref: ImageRef): Promise<Picture[]> {
    if ("templateId" in ref) {
        if (ref.png) return [{ id: `img-${ref.templateId}`, png: ref.png, tilePx: ref.tilePx }];
        const builtin = BUILTIN_PICTURES[ref.templateId];
        return builtin ? [{ id: `img-${ref.templateId}`, png: builtin, tilePx: BUILTIN_TILE_PX, builtin: true }] : [];
    }
    return iconItems(ctx).map(iconPicture);
}

async function matchPicture(ctx: Ctx, pic: Picture, area: Area, grid?: IconStep["grid"]) {
    const templateId = await ensureTemplate(ctx, pic);
    return send<{ score: number; at: { x: number; y: number; }; }>(ctx, {
        op: "findImage",
        templateId,
        area,
        grid: grid && { first: place(ctx, grid.first), pitchX: grid.pitchX, cells: grid.cells },
    });
}

async function bestMatch(ctx: Ctx, pics: Picture[], area: Area, grid?: IconStep["grid"]) {
    let best = { score: -1, at: { x: 0, y: 0 }, png: "" };
    for (const pic of pics) {
        const res = await matchPicture(ctx, pic, area, grid);
        if (res.score > best.score) best = { score: res.score, at: res.at, png: pic.png };
    }
    return best;
}

// One snapshot, then each item's icon is looked for in the buff bar. Items with no icon never show as active.
async function activeIcons(ctx: Ctx, items: Item[]): Promise<Set<string>> {
    const showing = new Set<string>();
    const step = ctx.iconStep;
    const withIcon = items.filter(i => i.icon);
    if (!step || !withIcon.length) return showing;
    const area = place(ctx, step.area);
    await snap(ctx);
    for (const item of withIcon) {
        const { score } = await matchPicture(ctx, iconPicture(item), area, step.grid);
        if (score >= step.minScore) showing.add(item.id);
    }
    return showing;
}

// --- Checks ---

const proofOf = (area: Area, want: string, reads: string[]): Proof => ({ area, want, got: reads.find(r => r.trim()) ?? "" });

async function textHolds(ctx: Ctx, ref: TextRef, reads: string[], area: Area): Promise<boolean> {
    ctx.proof = proofOf(area, textOf(ctx, ref), reads);
    // A typed amount is trusted, because the clear holds Ctrl+A. A lone digit cannot always be read through the see-through box,
    // so an amount that was neither typed nor read as the wanted one this pass never passes.
    if ("item" in ref && ref.item === "amount") {
        ctx.amountVerified = ctx.amountTyped || ctx.amountRead;
        return ctx.amountVerified;
    }
    return nameMatches(reads, textOf(ctx, ref));
}

async function colorHolds(ctx: Ctx, step: CheckColor): Promise<boolean> {
    const at = place(ctx, step.point);
    const { rgb } = await send<{ rgb: string; }>(ctx, { op: "pixel", at });
    ctx.proof = { area: at, want: step.color, got: rgb };
    return colorNear(rgb, step.color, step.tolerance);
}

async function click(ctx: Ctx, spot: Spot): Promise<void> {
    ctx.repeat = null;
    const at = place(ctx, spot);
    const res = await send<{ clicked?: boolean; }>(ctx, { op: "click", pid: ctx.pid, fx: at.x, fy: at.y });
    if (!res.clicked) throw { stop: "Roblox did not come to the front, so nothing was clicked" } satisfies Stop;
}

// The first check that does not hold on one new snapshot, or null
async function firstFailing(ctx: Ctx, checks: (CheckText | CheckColor)[]): Promise<CheckText | CheckColor | null> {
    await snap(ctx);
    const texts = checks.filter((c): c is CheckText => c.kind === "checkText");
    const reads = texts.length ? await readAreas(ctx, texts.map(c => place(ctx, c.area))) : [];
    for (const check of checks) {
        const ok = check.kind === "checkColor"
            ? await colorHolds(ctx, check)
            : await textHolds(ctx, check.text, reads[texts.indexOf(check)], place(ctx, check.area));
        if (!ok) return check;
    }
    return null;
}

// Runs checks until they all hold on one snapshot, or one keeps failing. A text check with `fixBySpot` clicks it once before it fails.
async function runChecks(ctx: Ctx, checks: (CheckText | CheckColor)[]): Promise<void> {
    const fixed = new Set<CheckText | CheckColor>();
    for (; ;) {
        let bad: CheckText | CheckColor | null = null;
        // Read again before the click too: a missed "Auto roll : ON" would be clicked off
        if (await readAgain(ctx, async () => !(bad = await firstFailing(ctx, checks)))) return;
        const check = bad! as CheckText | CheckColor;
        if (check.kind !== "checkText" || !check.fixBySpot || fixed.has(check)) throw { failed: check.onFail } satisfies Fail;
        // A test must not change the game, such as turning Auto roll on outside a biome
        if (ctx.test) throw stopFail("Turn Auto roll on first");
        fixed.add(check);
        await beforeClick(ctx, check.noSpend);
        await click(ctx, check.fixBySpot);
        await pause(ctx, 400);
    }
}

// Why the item may not be used on one new snapshot, or null. It reads the slot tile and the description of the selected item.
async function gateProblem(ctx: Ctx, item: Item, nameArea: Area, selectedInfo: Area): Promise<Fail | null> {
    await snap(ctx);
    const [tile, panel] = await readAreas(ctx, [nameArea, selectedInfo]);
    ctx.proof = proofOf(nameArea, item.readName, tile);
    if (!nameMatches(tile, item.readName)) return stopFail(`Refused to use: the slot no longer shows ${item.readName}`);
    // A used-up item leaves the panel reading "Empty": the item is out, not wrong
    if (panel.some(read => looksLike(read, "Empty"))) return { failed: { action: "skip", reason: `Out of the item: the panel shows Empty for ${item.name}` } };
    // Use acts on the selected item, which can differ from the tile that was clicked. The panel shows no name, so its description tells the items apart
    ctx.proof = proofOf(selectedInfo, item.describe!, panel);
    if (!describeMatches(panel, item.describe!)) return stopFail(`Refused to use: the selected item does not show "${item.describe}"`);
    return null;
}

// The last gate before an item is spent: one fresh frame, with the slot tile and the selected item's description read from it
async function checkBeforeUse(ctx: Ctx): Promise<void> {
    const { item, slot, selectedInfo } = ctx;
    ctx.proof = null;
    if (!item || !slot) refuse(ctx, "Refused to use: no slot was found for the item");
    if (!selectedInfo) refuse(ctx, "Refused to use: where the selected item description shows is not set");
    if (item && !item.describe) refuse(ctx, `Refused to use: the description of ${item.name} is not set`);
    if (!ctx.amountVerified) refuse(ctx, "Refused to use: the amount was not checked in this item pass");

    let problem: Fail | null = null;
    // Everything must hold on one frame, the last one before the click. Out of the item is an answer, so it is not asked again.
    await readAgain(ctx, async () => {
        problem = await gateProblem(ctx, item, slot.nameArea, selectedInfo);
        return !problem || problem.failed.action === "skip";
    });
    if (problem) throw problem;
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
        const { title } = dailyWindow(ctx.frame);
        if (isDailyTitle((await readAreas(ctx, [title]))[0])) {
            ctx.proof = { area: title };
            return "a Daily Rewards window covers the game and did not close";
        }
    } catch { }
    return null;
}

// A stop because a check or the Use gate said no: keeps what it looked at, for the message the run end sends
function failRun(ctx: Ctx, reason: string): void {
    // A run that was replaced must not speak for the new one
    if (!hook || !routineRun.isCurrent(ctx.token)) return;
    const kind = STORAGE_FULL.test(reason) ? "storageFull" : "checkFailed";
    hook.failure = {
        item: ctx.item?.name,
        spent: ctx.spent,
        proof: ctx.proof,
        // Taken now, while the frame that failed is still the last one
        shot: ctx.frame && wantsPicture(kind) ? frameShot(ctx.pid, ctx.frame.w) : undefined,
    };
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
    if (when.text && "item" in when.text && when.text.item === "amount") {
        // A real read of the box: it only counts when it shows the wanted amount. Anything else, even no read, means the amount is typed.
        present = amountReadMatches((await readAreas(ctx, [area]))[0], ctx.amount);
        ctx.amountRead = present;
    } else if (when.text) {
        const { text } = when;
        present = await textHolds(ctx, text, (await readAreas(ctx, [area]))[0], area);
        // A window that is open but was not read would be clicked closed. With the Roll button read on the same frame the screen is clear, so the window is really not there.
        if (!present && !when.present && !await seesRoll(cmd => send<any>(ctx, cmd as Cmd))) {
            present = await readAgain(ctx, async () => {
                await snap(ctx);
                return textHolds(ctx, text, (await readAreas(ctx, [area]))[0], area);
            });
        }
    } else if (when.image) present = (await bestMatch(ctx, await pictures(ctx, when.image), area)).score >= 0.8;
    return present === when.present;
}

async function exec(ctx: Ctx, step: Step): Promise<void> {
    routineRun.update({ step: `${ctx.item?.name ?? "Setup"}: ${step.kind}` });
    ctx.proof = null;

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
            ctx.repeat = null;
            if (step.enterAfter) await beforeClick(ctx, step.noSpend);
            await send(ctx, { op: "type", pid: ctx.pid, text: textOf(ctx, step.text), clear: step.clearFirst, enter: step.enterAfter });
            if ("item" in step.text && step.text.item === "amount") ctx.amountTyped = true;
            await pause(ctx, 150);
            return;
        case "key": {
            const vk = VK[step.key] ?? (/^[A-Za-z0-9]$/.test(step.key) ? step.key.toUpperCase().charCodeAt(0) : undefined);
            if (vk === undefined) throw { stop: `Unknown key ${step.key}` } satisfies Stop;
            ctx.repeat = null;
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
                return textHolds(ctx, step.text, (await readAreas(ctx, [area]))[0], area);
            });
            if (!ok) throw { failed: step.onFail } satisfies Fail;
            return;
        }
        case "checkText":
        case "checkColor":
            await runChecks(ctx, [step]);
            return;
        case "waitImage": {
            // A potion used one after another may be gone from the buff bar before this looks
            if ("item" in step.image && step.until === "seen" && ctx.spam) return;
            const pics = await pictures(ctx, step.image);
            if (!pics.length) return;
            const area = place(ctx, step.area);
            ctx.proof = { area };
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
            ctx.proof = { area };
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
            const ok = await waitUntil(ctx, ctx.plainSearch ? step.timeoutMs : Math.min(step.timeoutMs, EXACT_SEARCH_MS), unlessDaily(ctx, async () => {
                await snap(ctx);
                const reads = await readAreas(ctx, areas);
                found = firstSlotMatching(reads, expected);
                ctx.proof = { area: { ...areas[0], w: step.pitchX * (step.count - 1) + step.nameArea.w }, want: expected, got: reads.map(r => r.find(t => t.trim())).filter(Boolean).join(", ") };
                return found >= 0;
            }));
            if (!ok) throw { failed: step.onFail } satisfies Fail;
            ctx.slot = { index: found, pitchX: step.pitchX, nameArea: areas[found] };
            if (ctx.plainSearch && !ctx.noPatterns) {
                ctx.noPatterns = true;
                ctx.say.logInfo(`Routine: the exact search did not find ${expected}, the plain one did. Using the plain one from here on.`);
            }
            return;
        }
    }
}

function stepLabel(step: Step): string {
    return step.kind === "type" && "item" in step.text ? `type ${step.text.item}` : step.kind;
}

// The step to go back to for another search: the click on the search box before the text is typed, or the typing itself. -1 when no search was typed.
function searchStart(steps: Step[], from: number): number {
    for (let i = from - 1; i >= 0; i--) {
        const s = steps[i];
        if (s.kind === "type" && "item" in s.text && s.text.item === "search") return steps[i - 1]?.kind === "click" ? i - 1 : i;
    }
    return -1;
}

/** "out" means the item was not found, so its remaining steps are skipped. */
async function runSteps(ctx: Ctx, steps: Step[]): Promise<"done" | "nextRound" | "out"> {
    const retries = new Map<number, number>();
    // One line per pass in the run history, so it never fills the event list
    const times: string[] = [];
    try {
        return await stepLoop(ctx, steps, retries, times);
    } finally {
        if (ctx.item && times.length) recordEvent(ctx.rec, "info", `Step times: ${times.join(", ")}`);
    }
}

async function stepLoop(ctx: Ctx, steps: Step[], retries: Map<number, number>, times: string[]): Promise<"done" | "nextRound" | "out"> {
    ctx.dailyClosed = false;
    for (let i = 0; i < steps.length;) {
        const step = steps[i];
        const started = Date.now();
        try {
            if (!step.when || await holds(ctx, step.when)) {
                await exec(ctx, step);
                times.push(`${stepLabel(step)} ${Date.now() - started} ms`);
            } else {
                times.push(`${stepLabel(step)} skipped ${Date.now() - started} ms`);
            }
            i++;
        } catch (err) {
            if (!isFail(err)) throw err;
            // Once the item may be spent, a skip or a retry could spend it again
            const failed: OnFail = ctx.spent ? { ...err.failed, action: "stop" } : err.failed;
            // Its window may have taken a click, such as the one on the slot, so nothing the steps did so far counts
            if (ctx.dailyClosed && !ctx.spent) {
                ctx.dailyClosed = false;
                ctx.slot = null;
                ctx.amountTyped = ctx.amountRead = ctx.amountVerified = false;
                i = 0;
                continue;
            }
            const searchAt = step.kind === "findSlot" && !ctx.plainSearch ? searchStart(steps, i) : -1;
            if (searchAt >= 0) {
                ctx.plainSearch = true;
                i = searchAt;
                continue;
            }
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
        // It leaves the Roll buttons free, so the guards pass with it open
        await closeDaily(ctx);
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

function iconStepOf(routine: Routine): IconStep | null {
    return routine.loop?.perItem.find((s): s is IconStep => s.kind === "waitImage" && s.until === "seen" && "item" in s.image) ?? null;
}

// `once` is a test that ends after the first use, so it never waits for an effect to end
function problem(routine: Routine, plan: Plan, items: Item[], once: boolean): string | null {
    const invalid = planProblem(plan, items, false);
    if (invalid) return invalid;
    // An item that is only waited for is never used, so it needs no description
    const used = usedItemIds(plan);
    for (const item of items.filter(i => used.includes(i.id))) {
        if (!item.describe) return `Set the description of ${item.name} first`;
    }
    // Only a potion the routine waits for needs its icon or its duration
    const needs = once ? null : planProblem(plan, items);
    if (needs) return needs;
    if (!once && !iconStepOf(routine)) {
        const waited = plan.steps.find(s => s.kind === "item" && s.mode === "wait" && items.find(i => i.id === s.itemId)?.lasts === "roll");
        if (waited?.kind === "item") return `${items.find(i => i.id === waited.itemId)!.name} lasts for rolls, but the click path has no step that waits for the buff icon`;
    }
    if (!once && !iconStepOf(routine) && plan.steps.some(s => s.kind === "waitEnd")) return "A step waits for a buff to end, but the click path has no step that waits for the buff icon";
    // The run reads the window size itself and checks the layout at it, so a stale size never blocks it
    return routineProblem(routine, { liveSizeLater: true });
}

/** The part of the validity check that needs no trigger, so the editor can show the same message. With `liveSizeLater`, the template's layout check is left to the run. */
export function routineProblem(routine: Routine, opts: { liveSizeLater?: boolean; } = {}): string | null {
    if (!routine.loop) return "the routine has no loop";
    // The template follows the game layout, so a hand-edited copy is not blocked by it
    if (!opts.liveSizeLater) {
        const layout = templateLayoutProblem(routine, AutomationStore.layout());
        if (layout) return layout;
    }
    if (!routine.selectedInfo) return "Pick where the selected item's description shows first";
    const steps = routine.loop.perItem;
    const found = steps.findIndex(step => step.kind === "findSlot");
    if (found < 0 || !steps.slice(found + 1).some(isGated)) return "This routine has no Use step after the item check";
    return null;
}

// Returns the routine to run: the template is rebuilt for the window size
async function prepare(ctx: Ctx, routine: Routine, uri: string): Promise<Routine> {
    const pid = await findRobloxWindow(uri, ctx.say);
    alive(ctx);
    if (pid === null) throw { stop: "no Roblox window" } satisfies Stop;
    ctx.pid = pid;
    await probeScale(ctx);

    if (settings.store.winMaximize) await send(ctx, { op: "maximize", pid });
    const size = await send<{ w: number; h: number; }>(ctx, { op: "info", pid });
    AutomationStore.noteSize(size);
    ctx.size = cleanSize(size);
    const active = routineForSize(routine, AutomationStore.layout(), size);
    if ("stop" in active) throw active satisfies Stop;
    // The check before the run read an older size
    if (routine.id === TEMPLATE_ROUTINE_ID && !routine.edited) {
        const blocked = layoutProblem(AutomationStore.layout(), size);
        if (blocked) throw { stop: AutomationStore.presetReason(blocked, size) } satisfies Stop;
    }

    // A routine clicks inside the game, so it never starts anywhere else
    const saved = AutomationStore.enterGame();
    const enter = resolveEnterGame(saved, size);
    if (!enter) throw { stop: AutomationStore.presetReason(enterGameBlock(saved, size) ?? NEEDS_ENTER_GAME, size) } satisfies Stop;
    const ask = (cmd: WinInputCommand) => send<any>(ctx, cmd as Cmd);
    const watch = await watchGame(pid);
    alive(ctx);
    let onMenu = false;
    let log: GameState | null = null;
    const look = async () => {
        log = await watch.read();
        await snap(ctx);
        const reads = await readEnterGame(ask, enter);
        onMenu = log === "menu" || log !== "game" && seesPixels(reads.play, enter.play);
        return await seesGame(ask, reads, enter) || !onMenu && seesRoll(ask);
    };
    // A snipe clicked Play before its routine starts. A test has no snipe, so it does it here.
    const testing = !hook;
    let inGame = await readAgain(ctx, async () => await look() || testing && onMenu);
    // The game is open for sure, so what hides it is a scene or a flash that ends by itself
    if (!inGame && log === "game") inGame = await readAgain(ctx, look, HIDDEN_GAME_MS);
    if (testing && onMenu) {
        routineRun.update({ step: "Clicking Play" });
        const failed = await clickPlayNow({ pid, enter, say: ctx.say, alive: () => routineRun.isCurrent(ctx.token) });
        alive(ctx);
        if (failed) throw { stop: [PURCHASE_OPEN, USER_BACK, USER_MOVED].includes(failed.reason) ? failed.reason : failed.text } satisfies Stop;
        inGame = await readAgain(ctx, look);
    }
    if (!inGame) throw { stop: onMenu ? "Roblox is on the Play menu. Click Play and wait for the Roll button, then try again" : log === "game" ? "The Roll button is not on the screen. Close what covers it, then try again" : "Roblox is not in the game. Join Sol's RNG and wait for the Roll button, then try again" } satisfies Stop;
    return active;
}

// Runs the per-item steps for one item. `spam` skips the check for its icon after Use.
async function useItem(ctx: Ctx, perItem: Step[], item: Item, amount: number, spam: boolean, onSpend: () => void, again = false): Promise<"done" | "nextRound" | "out"> {
    if (again && await fastRepeat(ctx, perItem, item, amount, spam, onSpend)) return "done";
    ctx.repeat = null;
    ctx.item = item;
    ctx.amount = amount;
    ctx.slot = null;
    ctx.amountTyped = false;
    ctx.amountRead = false;
    ctx.amountVerified = false;
    ctx.baseline = null;
    ctx.spent = false;
    ctx.iconSeen.delete(item.id);
    ctx.spam = spam;
    ctx.plainSearch = ctx.noPatterns;
    ctx.onSpend = onSpend;
    try {
        const result = await runSteps(ctx, perItem);
        if (result === "done" && ctx.spent && ctx.slot) ctx.repeat = { itemId: item.id, slot: ctx.slot, amount: ctx.amountTyped || ctx.amountRead ? ctx.amount : null };
        return result;
    } finally {
        ctx.item = null;
        ctx.slot = null;
        ctx.onSpend = null;
    }
}

// A repeat use of the item just used: the saved slot is reused and the search, the slot click and the amount steps are skipped.
// Nothing is clicked or typed before the checks pass. Returns false when any read fails, and the full steps run instead.
async function fastRepeat(ctx: Ctx, perItem: Step[], item: Item, amount: number, spam: boolean, onSpend: () => void): Promise<boolean> {
    const kept = ctx.repeat;
    const amountAt = perItem.findIndex(s => s.kind === "checkText" && "item" in s.text && s.text.item === "amount");
    const amountStep = perItem[amountAt];
    if (!kept || kept.itemId !== item.id || !ctx.selectedInfo || !item.describe || amountStep?.kind !== "checkText") return false;

    ctx.repeat = null;
    ctx.item = item;
    ctx.amount = amount;
    ctx.slot = kept.slot;
    ctx.amountTyped = false;
    ctx.amountRead = false;
    ctx.amountVerified = false;
    ctx.baseline = null;
    ctx.spent = false;
    ctx.iconSeen.delete(item.id);
    ctx.spam = spam;
    ctx.onSpend = onSpend;
    try {
        // One fresh frame: the slot name, the description panel and the amount, all of this pass
        await snap(ctx);
        const [tile, panel, box] = await readAreas(ctx, [kept.slot.nameArea, ctx.selectedInfo, place(ctx, amountStep.area)]);
        // Says which read failed and what it saw, so a repeat that keeps searching can be tracked down
        const misses = [
            !nameMatches(tile, item.readName) && `slot name read ${JSON.stringify(tile)}`,
            panel.some(read => looksLike(read, "Empty")) && "panel shows Empty",
            !describeMatches(panel, item.describe) && `description read ${JSON.stringify(panel)}`,
            !amountHolds(box, amount, kept.amount) && `amount read ${JSON.stringify(box)}`,
        ].filter(Boolean);
        if (misses.length) {
            ctx.say.logInfo(`Fast repeat: running every step, ${misses.join("; ")}`);
            return false;
        }
        ctx.amountRead = true;
        ctx.amountVerified = true;
        // The Use click still runs the whole gate, with its own fresh frame
        const result = await runSteps(ctx, perItem.slice(amountAt + 1));
        // The item ran out between the reads and the gate, before any click: the full steps find out
        if (result === "out" && !ctx.spent) return false;
        if (result !== "done" || !ctx.spent) throw { stop: `The click path finished ${item.name} without using it` } satisfies Stop;
        // Use leaves the amount box as it was, so the known amount carries over
        ctx.repeat = { itemId: item.id, slot: kept.slot, amount: kept.amount };
        return true;
    } finally {
        ctx.item = null;
        ctx.slot = null;
        ctx.onSpend = null;
    }
}

// Pops one item: the guards, the per-item steps and the bookkeeping. Returns false when the item is out.
// The kept slot is only reused for the item it belongs to, so every pop may try it, across steps too
async function pop(ctx: Ctx, routine: Routine, item: Item, spam: boolean, used: Record<string, number>): Promise<boolean> {
    // A stop between two pops must end the run before the next one
    await watchUser(ctx);
    await runGuards(ctx, routine);

    const result = await useItem(ctx, routine.loop!.perItem, item, 1, spam, () => {
        used[item.name] = (used[item.name] ?? 0) + 1;
        routineRun.update({ used: { ...used } });
    }, true);
    if (result === "out") {
        if (routineRun.isCurrent(ctx.token)) hook?.out.add(item.name);
        return false;
    }
    if (result === "nextRound") throw { stop: `A step skipped ${item.name}, which a routine cannot do` } satisfies Stop;
    // An item that was never used would be used again forever
    if (!ctx.spent) throw { stop: `The click path finished ${item.name} without using it` } satisfies Stop;

    ctx.say.logInfo(`Routine: used 1 ${item.name}`);
    return true;
}

// True while the item's buff icon shows. One frame can miss an icon behind a toast, so any frame in the window that shows it counts.
async function iconShows(ctx: Ctx, item: Item): Promise<boolean> {
    if (!item.icon) return false;
    return waitUntil(ctx, DETECT_MS, async () => (await activeIcons(ctx, [item])).has(item.id), null);
}

// Waits until the icon is gone for GONE_HOLD_MS of probes that follow each other closely
async function waitIconGone(ctx: Ctx, routine: Routine, item: Item): Promise<void> {
    let since: number | null = null;
    let lastProbe: number | null = null;
    routineRun.update({ step: `Waiting for ${item.name} to end` });
    ctx.recheck = () => runGuards(ctx, routine);
    try {
        await waitUntil(ctx, 0, async () => {
            const now = Date.now();
            if (lastProbe !== null && now - lastProbe < PROBE_MS) return false;
            if (lastProbe !== null && now - lastProbe > PROBE_GAP_MS) since = null;
            lastProbe = now;
            const showing = await activeIcons(ctx, [item]);
            const settled = settleGone(since, !showing.has(item.id), Date.now());
            since = settled.since;
            return settled.settled;
        });
    } finally {
        ctx.recheck = null;
    }
}

async function waitSeconds(ctx: Ctx, routine: Routine, seconds: number): Promise<void> {
    const until = Date.now() + seconds * 1000;
    ctx.recheck = () => runGuards(ctx, routine);
    try {
        await waitUntil(ctx, 0, async () => Date.now() >= until);
    } finally {
        ctx.recheck = null;
    }
}

async function waitTimer(ctx: Ctx, routine: Routine, item: Item): Promise<void> {
    routineRun.update({ step: `Waiting for ${item.name} to end` });
    await waitSeconds(ctx, routine, item.durationSec ?? 0);
}

// A look only, so it never focuses Roblox or moves the mouse. A picture that cannot be taken is a warning, and the run goes on.
async function takeScreenshot(ctx: Ctx, note: string): Promise<void> {
    const wanted = hook && eventEnabled("screenshot");
    let jpg: string | undefined;
    try {
        const look = await send<{ visible?: boolean; w: number; }>(ctx, { op: "snapshot", pid: ctx.pid, look: true });
        if (!look.visible) throw new Error("Roblox is not visible");
        if (wanted) ({ jpg } = await send<{ jpg: string; }>(ctx, { op: "frameJpeg", w: Math.min(PICTURE_WIDTH, look.w), q: PICTURE_QUALITY }));
    } catch (err) {
        if (isStop(err)) throw err;
        ctx.say.logWarn(`Routine: could not take the screenshot, going on: ${(err as Error).message}`);
        return;
    }
    await recordShot(ctx, note ? `Screenshot: ${note}` : "Screenshot");
    if (hook && jpg) post("screenshot", { jpg, card: screenshotCard({ trigger: hook.snipe?.trigger.name, routine: hook.routine, note }) });
}

// Runs the steps top to bottom. Every pop is one use of one item.
async function playSteps(ctx: Ctx, routine: Routine, plan: Plan, items: Map<string, Item>): Promise<void> {
    const used: Record<string, number> = {};

    if (hook) {
        hook.started = true;
        hook.startedAt = Date.now();
        hook.card = hook.snipe && eventEnabled("started") ? liveCard(hook.snipe.id) : null;
    }
    routineRun.update({ step: "Checking the game" });
    await runGuards(ctx, routine);
    await runSteps(ctx, routine.before);

    for (const [i, step] of plan.steps.entries()) {
        if (step.kind === "wait") {
            routineRun.update({ step: `Step ${i + 1}: waiting ${step.seconds} s` });
            await waitSeconds(ctx, routine, step.seconds);
            continue;
        }
        if (step.kind === "screenshot") {
            routineRun.update({ step: `Step ${i + 1}: screenshot` });
            await takeScreenshot(ctx, step.note.trim());
            continue;
        }
        const item = items.get(step.itemId)!;
        if (step.kind === "waitEnd") {
            routineRun.update({ step: `Step ${i + 1}: wait until ${item.name} ends` });
            if (await iconShows(ctx, item)) await waitIconGone(ctx, routine, item);
            else ctx.say.logInfo(`Routine: ${item.name} is not on, going on`);
            continue;
        }
        routineRun.update({ step: `Step ${i + 1}: ${item.name}` });

        if (step.mode === "once") {
            if (!await pop(ctx, routine, item, true, used)) {
                ctx.say.logInfo(`Routine: no ${item.name}, skipped`);
                continue;
            }
            if (ctx.test) return end("test round done", false);
            continue;
        }

        if (step.mode === "wait") {
            // A potion that already runs is not used again: wait for it to end first
            if (await iconShows(ctx, item)) {
                if (ctx.test) return end("test round done: the item was already on", false);
                ctx.say.logInfo(`Routine: ${item.name} is already on, waiting for it to end`);
                await waitIconGone(ctx, routine, item);
            }
        }

        for (let n = 0; step.count === null || n < step.count; n++) {
            if (!await pop(ctx, routine, item, step.mode === "spam", used)) {
                ctx.say.logInfo(`Routine: out of ${item.name}`);
                break;
            }
            if (ctx.test) return end("test round done", false);
            if (step.mode === "wait") {
                if (item.lasts === "timer") await waitTimer(ctx, routine, item);
                else await waitIconGone(ctx, routine, item);
            }
        }
    }

    end("every step is done", false);
}

// Only an item with a limit has a total
const totalsOf = (entries: Entry[]) => Object.fromEntries(entries.filter(e => e.total !== null).map(e => [e.item.name, e.total!]));

// Takes the run slot before any await, so a stop that comes while the run is still starting finds it.
// Returns the say the run must use, which also writes every line to the run's record.
function open(name: string, planId: string, snipeId: number | null, say: Say, report: { snipe: Snipe | null; entries: Entry[]; } | null, entries: Entry[], test: boolean): { token: number; rec: string; say: Say; } {
    if (routineRun.get().status === "running") stopRoutineRun("superseded");
    const token = routineRun.begin(snipeId, name, "Starting");
    currentSay = say;
    // Taken with the token, so a stop during the start still announces its end
    hook = report && { ...report, routine: name || "The routine", pid: 0, started: false, startedAt: Date.now(), card: null, out: new Set(), failure: null };

    const trigger = report?.snipe?.trigger;
    const rec = RunHistoryStore.begin({
        test,
        routineName: name,
        planId,
        snipeId: snipeId ?? undefined,
        triggerName: trigger?.name ?? null,
        biome: trigger && hasBiomeCheck(trigger.type) ? formatBiomes(expectedBiomes(trigger)) : null,
        totals: totalsOf(entries),
    });
    let lastStep = "Starting";
    const unsubscribe = routineRun.subscribe(s => {
        showProgress();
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

async function run(token: number, opts: { routine: Routine; plan: Plan; items: Map<string, Item>; entries: Entry[]; uri: string; say: Say; rec: string; test: boolean; }): Promise<void> {
    const { routine, plan, items, entries, uri, say, rec, test } = opts;
    const ctx: Ctx = {
        token, rec, pid: 0, size: null, say, test, frame: null, baseline: null, item: null, amount: 0, slot: null, repeat: null, amountTyped: false, amountRead: false, amountVerified: false,
        selectedInfo: routine.selectedInfo ?? null, spent: false, gated: false, onSpend: null, iconSeen: new Set(), spam: false,
        iconStep: iconStepOf(routine), loaded: new Set(), recheck: null, proof: null, plainSearch: false, noPatterns: false, dailyCloses: 0, dailyClosed: false,
    };
    routineRun.update({ totals: totalsOf(entries) });

    try {
        // The first helper call comes before the run id is set: a helper that starts now forgets the id
        await watchUser(ctx);
        if (!await setRun(token)) return end(OUTDATED_HELPER, true);
        alive(ctx);

        // A late Play click would land on the inventory, so it goes first
        while (windowsAutoPlay.get().status !== "idle") {
            routineRun.update({ step: "Waiting for the Play click to end" });
            await pause(ctx, 1000);
        }
        await watchUser(ctx);
        // A Play click that never got into the game leaves nothing for a real run to click
        if (hook && windowsAutoPlay.get().entered === false) throw { stop: PLAY_FAILED } satisfies Stop;

        // Play waits for this too, but a snipe that opens Roblox another way has no Play click
        if (graceLeft()) await pause(ctx, graceLeft());
        const active = await prepare(ctx, routine, uri);
        ctx.selectedInfo = active.selectedInfo ?? null;
        ctx.iconStep = iconStepOf(active);
        if (hook) hook.pid = ctx.pid;
        if (recording?.id === rec) recording.pid = ctx.pid;
        await snap(ctx);
        await recordShot(ctx, "Started");
        await playSteps(ctx, active, plan, items);
    } catch (err) {
        if (!routineRun.isCurrent(token)) return;
        if (!isStop(err)) return end(`error: ${(err as Error)?.message ?? String(err)}`, true);
        if (err.stop === USER_BACK || err.stop === USER_MOVED) return end("you came back", false);
        if (err.stop === PURCHASE_OPEN) {
            void reportPurchase(ctx.pid || hook?.pid, [hook?.snipe?.trigger.name, hook?.routine].filter(Boolean).join(" · ") || undefined);
            return end(PURCHASE_OPEN, true);
        }
        // This run is still current, so the helper dropped its command: it restarted and no longer knows the run
        if (err.stop === "superseded") return end("the input helper restarted", true);
        end(err.stop, true);
    }
}

function lookup(plan: Plan, routineId = TEMPLATE_ROUTINE_ID) {
    const routine = AutomationStore.routine(routineId);
    if (!routine) return "the click path no longer exists";
    const items = new Map<string, Item>();
    for (const itemId of new Set(plan.steps.map(stepItemId))) {
        if (itemId === null) continue;
        const item = AutomationStore.item(itemId);
        if (!item) return "an item no longer exists";
        items.set(itemId, item);
    }
    const entries: Entry[] = [...planTotals(plan)].map(([itemId, total]) => ({ item: items.get(itemId)!, total }));
    return { routine, plan, items, entries };
}

/** Runs the routine that lists this snipe's trigger on the Roblox window of this snipe. Does nothing unless every start rule holds. */
export function startRoutineRun(snipe: Snipe): void {
    const planOfTrigger = runningPlanForTrigger(AutomationStore.get().plans, snipe.trigger.id);
    if (!settings.store.inputAutomationEnabled || !planOfTrigger) return;

    const refuse = (why: string) => {
        snipe.logWarn(`Routine: not started, ${why}`);
        reportNotStarted(snipe, planOfTrigger.name || "The routine", why);
        disarmWhenIdle();
    };
    // Pixels of any size let it start: the run checks them at the live size
    if (!enterGameAnywhere(AutomationStore.enterGame())) return refuse(NEEDS_ENTER_GAME);

    const found = lookup(planOfTrigger);
    if (typeof found === "string") return refuse(found);
    const reason = problem(found.routine, found.plan, [...found.items.values()], false);
    if (reason) return refuse(reason);

    const { token, rec, say } = open(found.plan.name, found.plan.id, snipe.id, snipe, { snipe, entries: found.entries }, found.entries, false);
    void run(token, { ...found, uri: snipe.getJoinUri() ?? "", say, rec, test: false });
}

/** Runs a routine as a test with only test items, every count capped at 2. With `once` it ends after the first use, with no wait. Not tied to a snipe, so it sends no webhook. Returns why it refused, or null once it ran. */
export function testPlan(planId: string, once: boolean): Promise<string | null> {
    const plan = AutomationStore.plan(planId);
    return testRun(TEMPLATE_ROUTINE_ID, plan, once);
}

const onePotion = (itemId: string, count: number): Plan => ({ id: "test", name: "Test", triggerIds: [], steps: [{ kind: "item", itemId, mode: "wait", count }] });

/** Runs the click path once with a test item and amount 1, with no wait after it. Not tied to a snipe. Returns why it refused, or null once it ran. */
export function testRoutineOnce(routineId: string, itemId: string): Promise<string | null> {
    return testRun(routineId, onePotion(itemId, 1), true);
}

/** Uses a test item twice like a real run: it waits for the effect to end before the second use. Not tied to a snipe, so it sends no webhook. Returns why it refused, or null once it ran. */
export function testRoutineTwice(routineId: string, itemId: string): Promise<string | null> {
    return testRun(routineId, onePotion(itemId, 2), false);
}

async function testRun(routineId: string, stored: Plan | undefined, once: boolean): Promise<string | null> {
    const say: Say = { logInfo: m => logger.info(m), logWarn: m => logger.warn(m) };
    const refuseTest = (why: string) => {
        say.logWarn(`Routine: test refused, ${why}`);
        return why;
    };
    if (!stored) return refuseTest("the routine no longer exists");
    const plan = capForTest(stored);
    const found = lookup(plan, routineId);
    if (typeof found === "string") return refuseTest(found);
    const used = usedItemIds(plan);
    for (const item of [...found.items.values()].filter(i => used.includes(i.id))) {
        if (!item.testItem) return refuseTest(`${item.name} is not marked as a test item`);
        if (!isTestItemName(item.readName)) return refuseTest(TEST_ITEMS_NOTE);
    }
    if (!settings.store.inputAutomationEnabled) return refuseTest("input automation is off");
    if (!enterGameAnywhere(AutomationStore.enterGame())) return refuseTest(NEEDS_ENTER_GAME);
    const reason = problem(found.routine, found.plan, [...found.items.values()], once);
    if (reason) return refuseTest(reason);

    const started = open(plan.name, plan.id, null, say, null, found.entries, true);
    // The click on the test button must not count as the user coming back
    await armDisengage();
    await run(started.token, { ...found, uri: "", say: started.say, rec: started.rec, test: once });
    return null;
}
