/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// @ts-nocheck
// Run by `node --test`, so imports use the .ts extension.
import assert from "node:assert/strict";
import { test } from "node:test";

import { isDetailEvent, OUTCOME_LABEL, outcomeOf, pruneRuns, PURCHASE_OPEN, PURCHASE_TITLE, usedSummary } from "../services/automation/history.ts";
import { amountHolds, amountReadMatches, atSlot, colorNear, describeMatches, exactSearch, firstSlotMatching, isTestItemName, looksLike, nameMatches, PIXEL_TOLERANCE, pixelsMatch, pngSize, readsRoll, settleGone, sizeMismatch, standsOut } from "../services/automation/match.ts";
import { capForTest, cleanPlan, describePlan, isWaitedFor, planProblem, planTotals, planUses, usedItemIds, waitNeed } from "../services/automation/plan.ts";
import { pictureScale, withIconTiles } from "../services/automation/scale.ts";

test("III read as Ill matches", () => assert.ok(nameMatches(["Fortune Potion Ill"], "Fortune Potion III")));
test("an empty expected name never matches", () => assert.ok(!nameMatches([""], "")));
test("II never matches III", () => assert.ok(!nameMatches(["Fortune Potion II"], "Fortune Potion III")));
test("size L is not the plain potion", () => assert.ok(!nameMatches(["Lucky Potion L", "Lucky Potion XL"], "Lucky Potion")));
test("Heavenly Potion is not Heavenly Potion I", () => assert.ok(!nameMatches(["Heavenly Potion"], "Heavenly Potion I")));
test("empty read never matches", () => assert.ok(!nameMatches(["", "Vortune"], "Fortune Potion III")));
test("popup title read loosely", () => assert.ok(looksLike("noily Rewords", "Daily Rewards")));
test("unrelated text is not a popup", () => assert.ok(!looksLike("Inventory", "Daily Rewards")));
test("first matching slot skips Lucky Potion L and XL", () => assert.equal(
    firstSlotMatching([["Lucky Potion L"], ["Lucky Potion XL"], ["Lucky Potion"]], "Lucky Potion"), 2));
test("the Roll button is read among the text around it", () => {
    assert.ok(readsRoll(["", "Auto roll : ON Roll 3/10 Quick roll : ON"]));
    assert.ok(readsRoll(["Player will automatically rejoin. RoII"]));
});
test("other text is not the Roll button", () => {
    assert.ok(!readsRoll(["", "", ""]));
    assert.ok(!readsRoll(["Play", "Most rolled", "Scroll"]));
});
test("no slot matches", () => assert.equal(firstSlotMatching([["Speed Potion"], [""]], "Lucky Potion"), -1));
test("slot 3 shifts x by two pitches and keeps the rest", () => assert.deepEqual(
    atSlot({ x: 44.22, y: 46.58 }, 5.31, 2), { x: 44.22 + 10.62, y: 46.58 }));
test("window size within 2 px is the same", () => {
    assert.ok(!sizeMismatch({ w: 1920, h: 1009 }, { w: 1918, h: 1011 }));
    assert.ok(sizeMismatch({ w: 1920, h: 1009 }, { w: 1920, h: 1006 }));
});
test("colors compare per channel", () => {
    assert.ok(colorNear("#ffffff", "#fafafa", 6));
    assert.ok(!colorNear("#808080", "#ffffff", 6));
    assert.ok(!colorNear("nope", "#ffffff", 6));
});
test("png size is read from the header", () => assert.deepEqual(
    pngSize("iVBORw0KGgoAAAANSUhEUgAAAAoAAAAUCAYAAACNiR0NAAAAEUlEQVR4nGNgGAWjYBSMAggAAAQAAAEb2OcAAAAASUVORK5CYII="), { w: 10, h: 20 }));
test("only the approved test items are allowed", () => {
    assert.ok(isTestItemName("Lucky Potion"));
    assert.ok(isTestItemName("Speed Potion"));
    assert.ok(isTestItemName("Fortune Potion Ill"));
    assert.ok(isTestItemName("Fortune Potion III"));
    assert.ok(!isTestItemName("Lucky Potion L"));
    assert.ok(!isTestItemName("Fortune Potion II"));
    assert.ok(!isTestItemName("Heavenly Potion"));
    assert.ok(!isTestItemName(""));
});
test("gone needs every probe for the hold time", () => {
    let r = settleGone(null, true, 1000);
    assert.deepEqual(r, { since: 1000, settled: false });
    r = settleGone(r.since, true, 6999);
    assert.ok(!r.settled);
    r = settleGone(r.since, false, 7000);
    assert.deepEqual(r, { since: null, settled: false });
    r = settleGone(r.since, true, 7500);
    r = settleGone(r.since, true, 13500);
    assert.ok(r.settled);
});

const LUCKY_1 = "Gives you 1 minute of [Lucky]";
const LUCKY_5 = "Gives you 5 minutes of [Lucky]";
const LUCKY_10 = "Gives you 10 minutes of [Lucky]";
test("a ] read as ) still matches the description", () => assert.ok(describeMatches(["Gives you 1 minute of [Lucky)"], LUCKY_1)));
test("the 5 and 10 minute lines never match the 1 minute line", () => {
    assert.ok(!describeMatches([LUCKY_5], LUCKY_1));
    assert.ok(!describeMatches([LUCKY_10], LUCKY_1));
});
test("the three Lucky descriptions never cross-match", () => {
    const all = [LUCKY_1, LUCKY_5, LUCKY_10];
    for (const a of all) for (const b of all) assert.equal(describeMatches([a], b), a === b);
});
test("a longer description is not a substring match", () => assert.ok(!describeMatches(["Gives you 1 minute of [Lucky] [Lucky]: +25% Luck"], LUCKY_1)));
test("an empty expected description never matches", () => {
    assert.ok(!describeMatches([""], ""));
    assert.ok(!describeMatches(["Gives you 1 minute of [Lucky]"], ""));
});


test("run outcomes", () => {
    assert.equal(outcomeOf("you came back", false), "cameBack");
    assert.equal(outcomeOf("Out of the item: the panel shows Empty for Lucky Potion", true), "outOfItem");
    assert.equal(outcomeOf("test round done", false), "finished");
    assert.equal(outcomeOf("every item was used or is out", false), "finished");
    assert.equal(outcomeOf("every step is done", false), "finished");
    assert.equal(outcomeOf("stopped by you", false), "stopped");
    assert.equal(outcomeOf("superseded", false), "stopped");
    assert.equal(outcomeOf("biome ended", false), "stopped");
    assert.equal(outcomeOf("Refused to use: the slot no longer shows Lucky Potion", true), "failed");
    assert.equal(outcomeOf("error: boom", true), "failed");
});
test("pruning keeps the newest runs", () => {
    const run = n => ({ id: String(n), startedAt: n });
    const { kept, dropped } = pruneRuns([5, 1, 3, 2, 4].map(run), 3);
    assert.deepEqual(kept.map(r => r.id), ["3", "4", "5"]);
    assert.deepEqual(dropped.map(r => r.id), ["1", "2"]);
    assert.equal(pruneRuns([run(1)], 3).dropped.length, 0);
});
test("used summary shows the totals", () => assert.equal(
    usedSummary({ "Lucky Potion": 2 }, { "Lucky Potion": 2, "Speed Potion": 3 }), "Lucky Potion 2/2, Speed Potion 0/3"));
test("used summary shows items with no total", () => assert.equal(
    usedSummary({ "Warp Potion": 7, "Heavenly Potion II": 12 }, { "Heavenly Potion II": 50 }), "Heavenly Potion II 12/50, Warp Potion 7"));

const NAMES = { w: "Warp Potion", t: "Transcendent Potion", l: "Lucky Potion", h: "Heavenly Potion", r: "Rune of Wind" };
const nameOf = id => NAMES[id];
const st = (itemId, mode = "spam", count = null) => ({ kind: "item", itemId, mode, count });
const wait = seconds => ({ kind: "wait", seconds });
const waitEnd = itemId => ({ kind: "waitEnd", itemId });
const shot = (note = "") => ({ kind: "screenshot", note });
const plan = (...steps) => ({ id: "p", name: "Plan", triggerIds: [], steps });
const stock = ids => ids.map(id => ({ id, name: NAMES[id] ?? id, lasts: "roll", icon: "x" }));

test("a once step reads as use one if you have it", () => assert.equal(
    describePlan(plan(st("l", "once")), nameOf), "Use 1 Lucky Potion if you have it. Then stop."));
test("steps read in order, the first one with Use and the rest with Then use", () => assert.equal(
    describePlan(plan(st("l", "once"), st("l", "spam", 10)), nameOf),
    "Use 1 Lucky Potion if you have it. Then use 10 Lucky Potions, one after another. Then stop."));
test("no count reads as all your potions", () => {
    assert.equal(describePlan(plan(st("h", "spam", null)), nameOf), "Use all your Heavenly Potions, one after another. Then stop.");
    assert.equal(describePlan(plan(st("r", "once"), st("w", "wait", null)), nameOf), "Use 1 Rune of Wind if you have it. Then use all your Warp Potions, waiting for each to end. Then stop.");
});
test("a wait step reads as waiting for each to end", () => assert.equal(
    describePlan(plan(st("w", "wait", 3), st("t", "wait", 1)), nameOf),
    "Use 3 Warp Potions, waiting for each to end. Then use 1 Transcendent Potion, waiting for each to end. Then stop."));
test("only the word Potion takes an s", () => {
    assert.equal(describePlan(plan(st("x", "spam", 2)), () => "Heavenly Potion II"), "Use 2 Heavenly Potions II, one after another. Then stop.");
    assert.equal(describePlan(plan(st("x", "spam", 2)), () => "Rune of Wind"), "Use 2 Rune of Wind, one after another. Then stop.");
});
test("an empty routine asks for a step", () => assert.equal(describePlan(plan(), nameOf), "Add a step to see what this routine does."));

test("a plan needs steps, known items and whole numbers", () => {
    const items = stock(["w", "t"]);
    assert.equal(planProblem(plan(st("w", "spam", 3)), items), null);
    assert.equal(planProblem(plan(), items), "The routine has no steps");
    assert.match(planProblem(plan(st("w"), st("x")), items), /Step 2 .*no longer exists/);
    assert.match(planProblem(plan(st("w", "spam", 0)), items), /number/);
    assert.match(planProblem(plan(st("w", "wait", 1.5)), items), /number/);
    assert.equal(planProblem(plan(st("w", "once", 0)), items), null);
    assert.equal(planProblem(plan(st("w"), st("w")), items), null);
});
test("only a wait step needs the icon or the duration", () => {
    const bare = [{ id: "h", name: "Heavenly", lasts: "roll" }, { id: "w", name: "Warp", lasts: "roll" }, { id: "t", name: "Timed", lasts: "timer", durationSec: 0 }];
    assert.equal(planProblem(plan(st("h", "spam"), st("h", "once")), bare), null);
    assert.deepEqual(waitNeed(plan(st("h", "spam"), st("w", "wait")), bare), { item: bare[1], need: "icon" });
    assert.match(planProblem(plan(st("w", "wait")), bare), /Warp has no buff icon/);
    assert.match(planProblem(plan(st("t", "wait", 2)), bare), /Timed has no duration/);
    assert.equal(planProblem(plan(st("w", "wait")), bare, false), null);
    assert.equal(waitNeed(plan(st("w", "wait")), [{ ...bare[1], icon: "x" }]), null);
    assert.ok(isWaitedFor([plan(st("w", "wait"))], "w"));
    assert.ok(!isWaitedFor([plan(st("w", "spam"), st("w", "once"))], "w"));
});
test("a plan uses the items of its steps", () => {
    assert.ok(planUses(plan(st("w"), st("t", "once")), "t"));
    assert.ok(!planUses(plan(st("w")), "t"));
});
test("totals add the step counts per item and stay open when a step has no limit", () => {
    const totals = planTotals(plan(st("l", "once"), st("l", "spam", 10), st("h", "spam", 3), st("h", "wait", null), st("w", "wait", 2)));
    assert.deepEqual([...totals], [["l", 11], ["h", null], ["w", 2]]);
});
test("a test caps every count at 2 and leaves a once step as one use", () => {
    const capped = capForTest(plan(st("r", "once"), st("l", "spam", 10), st("h", "spam", null), st("w", "wait", 1)));
    assert.deepEqual(capped.steps, [st("r", "once"), st("l", "spam", 2), st("h", "spam", 2), st("w", "wait", 1)]);
    assert.deepEqual([...planTotals(capped)], [["r", 1], ["l", 2], ["h", 2], ["w", 1]]);
});

test("wait, wait until and screenshot steps read in order with Then", () => {
    assert.equal(describePlan(plan(wait(30), st("w", "wait", 1), waitEnd("w"), shot(), shot("after the warps")), nameOf),
        "Wait 30 seconds. Then use 1 Warp Potion, waiting for each to end. Then wait until Warp Potion ends. Then take a screenshot. Then take a screenshot (\"after the warps\"). Then stop.");
    assert.equal(describePlan(plan(waitEnd("w"), wait(1)), nameOf), "Wait until Warp Potion ends. Then wait 1 second. Then stop.");
    assert.equal(describePlan(plan(shot("  x ")), nameOf), "Take a screenshot (\"x\"). Then stop.");
});
test("only item steps count in the totals, and a waited item counts as used by the plan", () => {
    const p = plan(wait(5), st("l", "spam", 3), waitEnd("w"), shot());
    assert.deepEqual([...planTotals(p)], [["l", 3]]);
    assert.ok(planUses(p, "w") && planUses(p, "l") && !planUses(p, "t"));
    assert.deepEqual(usedItemIds(p), ["l"]);
});
test("a test caps a wait at 10 seconds and leaves the other new steps alone", () => {
    const capped = capForTest(plan(wait(600), wait(4), waitEnd("w"), shot("a")));
    assert.deepEqual(capped.steps, [wait(10), wait(4), waitEnd("w"), shot("a")]);
});
test("a wait needs 1 to 3600 whole seconds and a wait until needs the icon", () => {
    const bare = [{ id: "w", name: "Warp", lasts: "roll" }];
    assert.equal(planProblem(plan(wait(3600), shot()), bare), null);
    assert.match(planProblem(plan(wait(0)), bare), /Step 1: the wait/);
    assert.match(planProblem(plan(wait(3601)), bare), /Step 1: the wait/);
    assert.match(planProblem(plan(st("w", "once"), wait(1.5)), bare), /Step 2: the wait/);
    assert.equal(planProblem(plan(waitEnd("w")), bare), "Step 1 waits for Warp, which has no buff icon");
    assert.equal(planProblem(plan(waitEnd("w")), bare, false), null);
    assert.equal(planProblem(plan(waitEnd("w")), [{ ...bare[0], icon: "x" }]), null);
    assert.match(planProblem(plan(wait(2), waitEnd("x")), bare), /Step 2 uses an item that no longer exists/);
    assert.deepEqual(waitNeed(plan(waitEnd("w")), bare), { item: bare[0], need: "icon" });
    assert.ok(isWaitedFor([plan(waitEnd("w"))], "w"));
});
test("new steps load, a step with no kind is an item step, bad ones are dropped", () => {
    const result = cleanPlan({ id: "p", name: "X", steps: [
        { itemId: "l", mode: "spam", count: 2 }, { kind: "item", itemId: "w", mode: "once", count: null },
        { kind: "wait", seconds: 30 }, { kind: "wait", seconds: 0 }, { kind: "wait", seconds: 3601 }, { kind: "wait", seconds: "5" },
        { kind: "waitEnd", itemId: "w" }, { kind: "waitEnd" },
        { kind: "screenshot", note: "x".repeat(100) }, { kind: "screenshot" }, { kind: "other" },
    ] });
    assert.deepEqual(result.steps, [st("l", "spam", 2), st("w", "once"), wait(30), waitEnd("w"), shot("x".repeat(80)), shot()]);
});

test("a routine of lines becomes steps: start items first, then each line in order", () => {
    const migrated = [];
    const result = cleanPlan({
        id: "p", name: "Glitched", triggerIds: ["t1"],
        startWith: [{ itemId: "r", perUse: 1 }, { itemId: "l", perUse: 2 }],
        lines: [
            { items: [{ itemId: "w", limit: 1, perUse: 1, wait: true }, { itemId: "h", limit: null, perUse: 1, wait: false }] },
            { items: [{ itemId: "t", limit: 5, perUse: 3, wait: false }] },
        ],
    }, name => migrated.push(name));
    assert.deepEqual(result, {
        id: "p", name: "Glitched", triggerIds: ["t1"],
        steps: [st("r", "once"), st("l", "once"), st("w", "wait", 1), st("h", "spam", null), st("t", "spam", 5)],
    });
    assert.ok(!("lines" in result) && !("startWith" in result));
    assert.deepEqual(migrated, ["Glitched"]);
});
test("a stored line item with no wait choice keeps waiting", () => assert.deepEqual(
    cleanPlan({ id: "p", name: "Old", lines: [{ items: [{ itemId: "w", limit: null, perUse: 1 }] }] }).steps, [st("w", "wait", null)]));
test("a routine of steps loads as it is and is not reported as migrated", () => {
    const migrated = [];
    const raw = { id: "p", name: "New", triggerIds: [], steps: [st("l", "once"), st("l", "spam", 10)] };
    assert.deepEqual(cleanPlan(raw, n => migrated.push(n)), raw);
    assert.deepEqual(migrated, []);
});
test("loading drops bad steps and fixes the count", () => {
    const result = cleanPlan({ id: "p", name: "X", steps: [
        st("l", "spam", 0), st("l", "spam", 1.5), { itemId: 3, mode: "spam", count: null }, st("l", "other", null),
        st("l", "spam", 4), { itemId: "w", mode: "once", count: 7 }, { itemId: "h", mode: "wait" },
    ] });
    assert.deepEqual(result.steps, [st("l", "spam", 4), st("w", "once")]);
    assert.deepEqual(result.triggerIds, []);
});
test("a turned off routine stays off after loading, and an on one stores no flag", () => {
    assert.equal(cleanPlan({ id: "p", name: "X", triggerIds: [], steps: [], disabled: true }).disabled, true);
    assert.ok(!("disabled" in cleanPlan({ id: "p", name: "X", triggerIds: [], steps: [], disabled: "yes" })));
});
test("something that is not a routine does not load", () => {
    assert.equal(cleanPlan({ id: "p", name: "X" }), null);
    assert.equal(cleanPlan({ name: "X", steps: [] }), null);
    assert.equal(cleanPlan(null), null);
});

test("every pixel near its color matches", () => {
    const checks = [{ rgb: "#102030" }, { rgb: "#ffffff" }];
    assert.ok(pixelsMatch(["#1a2a3a", "#f0f0f0"], checks, PIXEL_TOLERANCE));
});
test("one far pixel fails the set", () => {
    const checks = [{ rgb: "#102030" }, { rgb: "#ffffff" }];
    assert.ok(!pixelsMatch(["#102030", "#808080"], checks, PIXEL_TOLERANCE));
});
test("an empty set or a missing read never matches", () => {
    assert.ok(!pixelsMatch([], [], PIXEL_TOLERANCE));
    assert.ok(!pixelsMatch(["#102030"], [{ rgb: "#102030" }, { rgb: "#ffffff" }], PIXEL_TOLERANCE));
});
test("a channel just past the tolerance fails", () => {
    assert.ok(pixelsMatch(["#303030"], [{ rgb: "#121212" }], PIXEL_TOLERANCE));
    assert.ok(!pixelsMatch(["#313030"], [{ rgb: "#121212" }], PIXEL_TOLERANCE));
});

import { assignTrigger, moveAutomationToPlans, planForTrigger, runningPlanForTrigger, takenTriggers, tickOf, toggleTriggerIds } from "../services/automation/runsOn.ts";

const planOf = (id, name, triggerIds) => ({ id, name, steps: [], triggerIds });

test("the routine that lists a trigger runs on it", () => {
    const plans = [planOf("a", "A", ["t1"]), planOf("b", "B", ["t2"])];
    assert.equal(planForTrigger(plans, "t2").id, "b");
    assert.equal(planForTrigger(plans, "t3"), undefined);
});
test("a turned off routine keeps its trigger but does not run on it", () => {
    const plans = [{ ...planOf("a", "A", ["t1"]), disabled: true }, planOf("b", "B", ["t2"])];
    assert.equal(planForTrigger(plans, "t1").id, "a");
    assert.equal(runningPlanForTrigger(plans, "t1"), undefined);
    assert.equal(runningPlanForTrigger(plans, "t2").id, "b");
    assert.deepEqual([...takenTriggers(plans, "b")], [["t1", "A"]]);
});
test("taken triggers name the other routine and skip the one being edited", () => {
    const taken = takenTriggers([planOf("a", "A", ["t1"]), planOf("b", "B", ["t2"])], "a");
    assert.deepEqual([...taken], [["t2", "B"]]);
});
test("the move adds enabled triggers to the routine they named", () => {
    const { plans, moved } = moveAutomationToPlans(
        [planOf("a", "A", []), planOf("b", "B", ["t3"])],
        [
            { triggerId: "t1", enabled: true, planId: "a" },
            { triggerId: "t2", enabled: false, planId: "a" },
            { triggerId: "t3", enabled: true, planId: "a" },
            { triggerId: "t4", enabled: true, planId: "gone" },
        ]);
    assert.deepEqual(plans.map(p => p.triggerIds), [["t1"], ["t3"]]);
    assert.deepEqual(moved, [{ triggerId: "t1", planId: "a" }]);
});
test("the move changes nothing when nothing moves", () => {
    const list = [planOf("a", "A", [])];
    assert.equal(moveAutomationToPlans(list, [{ triggerId: "t1", enabled: false, planId: "a" }]).plans, list);
});
test("a picker toggle never adds a trigger that another routine holds", () => {
    const taken = new Map([["t2", "B"]]);
    assert.deepEqual(toggleTriggerIds(["t0"], ["t1", "t2"], taken), ["t0", "t1"]);
    assert.equal(tickOf(["t1"], ["t1", "t2"], taken), "on");
    assert.deepEqual(toggleTriggerIds(["t0", "t1"], ["t1", "t2"], taken), ["t0"]);
    assert.equal(tickOf([], ["t2"], taken), "off");
    assert.equal(tickOf(["t1"], ["t1", "t3"], taken), "part");
});

test("a purchase stop is its own outcome, warn or not", () => {
    assert.equal(outcomeOf(PURCHASE_OPEN, true), "purchase");
    assert.equal(outcomeOf(PURCHASE_OPEN, false), "purchase");
    assert.equal(OUTCOME_LABEL.purchase, "Stopped: a purchase window opened");
    assert.equal(PURCHASE_TITLE, "Stopped: a purchase window opened");
});
test("the purchase stop reason says nothing was clicked", () => assert.equal(PURCHASE_OPEN, "a Roblox purchase window is open, so nothing was clicked"));
test("other stops keep their outcome", () => {
    assert.equal(outcomeOf("you came back", false), "cameBack");
    assert.equal(outcomeOf("a check failed", true), "failed");
});

test("an amount box that reads 1 matches 1", () => assert.ok(amountReadMatches(["1", "1", "l"], 1)));
test("an amount box that reads 10 never matches 1", () => assert.ok(!amountReadMatches(["10"], 1)));
test("one read of another amount blocks the skip", () => assert.ok(!amountReadMatches(["1", "11"], 1)));
test("an unreadable amount box never matches", () => assert.ok(!amountReadMatches(["", " "], 1)));
test("an empty read holds the amount this run put in the box", () => assert.ok(amountHolds(["", "", ""], 1, 1)));
test("an empty read holds nothing when the run did not set the box", () => assert.ok(!amountHolds(["", ""], 1, null)));
test("a read of another amount never holds, even when the run set the box", () => assert.ok(!amountHolds(["", "10"], 1, 1)));

const ev = (text, level = "info", shot) => ({ at: 0, level, text, ...(shot && { shot }) });

test("a click path action and the step times are details of a run", () => {
    assert.ok(isDetailEvent(ev("Lucky Potion: click")));
    assert.ok(isDetailEvent(ev("Setup: findSlot")));
    assert.ok(isDetailEvent(ev("Step times: click 657 ms, type search 2021 ms")));
});
test("milestones, warnings and pictures are never details", () => {
    assert.ok(!isDetailEvent(ev("Step 1: Lucky Potion")));
    assert.ok(!isDetailEvent(ev("Step 2: screenshot")));
    assert.ok(!isDetailEvent(ev("Routine: used 1 Lucky Potion")));
    assert.ok(!isDetailEvent(ev("Ended: stopped")));
    assert.ok(!isDetailEvent(ev("Lucky Potion: click", "warn")));
    assert.ok(!isDetailEvent(ev("Lucky Potion: click", "info", "s1")));
});

test("a picture with no capture tile is never resized", () => assert.equal(pictureScale(undefined, 40), 1));
test("a tile within 2 percent is not resized", () => assert.equal(pictureScale(53.477, 53.9), 1));
test("a smaller tile scales the picture down by the ratio", () => assert.ok(Math.abs(pictureScale(53.477, 41.1) - 0.7686) < 0.0001));
test("only items with an icon and no tile get the tile", () => {
    const items = [
        { id: "a", icon: "png" },
        { id: "b" },
        { id: "c", icon: "png", iconTilePx: 41.1 },
    ];
    const out = withIconTiles(items, 5.3 * 1009 / 100);
    assert.ok(Math.abs(out[0].iconTilePx - 53.477) < 1e-9);
    assert.equal(out[1], items[1]);
    assert.equal(out[2], items[2]);
    assert.equal(items[0].iconTilePx, undefined);
});

test("assignTrigger moves a trigger to one routine and returns only the changed ones", () => {
    const mk = (id: string, triggerIds: string[]) => ({ id, name: id, triggerIds, steps: [] });
    const plans = [mk("a", ["t1", "t2"]), mk("b", []), mk("c", ["t3"])];
    assert.deepEqual(assignTrigger(plans, "t1", "b").map(p => [p.id, p.triggerIds]), [["a", ["t2"]], ["b", ["t1"]]]);
    assert.deepEqual(assignTrigger(plans, "t1", null).map(p => [p.id, p.triggerIds]), [["a", ["t2"]]]);
    assert.deepEqual(assignTrigger(plans, "t1", "a"), []);
    assert.deepEqual(assignTrigger(plans, "new", "c").map(p => p.triggerIds), [["t3", "new"]]);
});

test("the exact search ends at the name and types no symbol a keyboard could change", () => {
    assert.equal(exactSearch("Lucky Potion"), "Lucky Potion$");
    assert.equal(exactSearch(" Pump King's Blood (x2) "), "Pump King.s Blood .x2.$");
    const found = name => new RegExp(exactSearch("Lucky Potion"), "i").test(name);
    assert.deepEqual(["Lucky Potion", "Lucky Potion L", "Lucky Potion XL"].map(found), [true, false, false]);
});

test("white text on a button stands out, a white screen does not", () => {
    assert.ok(standsOut(["#2a2f2c", "#ffffff", "#ffffff", "#ffffff"], "#ffffff"));
    assert.ok(!standsOut(["#ffffff", "#f4f4f6", "#e8e8ea", "#ffffff"], "#ffffff"));
    assert.ok(!standsOut([], "#ffffff"));
});
