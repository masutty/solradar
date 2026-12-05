// @ts-nocheck
// Run by `node --test`, so imports use the .ts extension.
import { test } from "node:test";
import assert from "node:assert/strict";
import { atSlot, colorNear, describeMatches, firstSlotMatching, isTestItemName, looksLike, nameMatches, PIXEL_TOLERANCE, pixelsMatch, pngSize, settleGone, sizeMismatch } from "../services/automation/match.ts";
import { outcomeOf, pruneRuns, usedSummary } from "../services/automation/history.ts";
import { describePlan, nextInLine, planProblem, startLines, waitNeed } from "../services/automation/plan.ts";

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

const NAMES = { w: "Warp Potion", t: "Transcendence", s: "Tidal Shifter", h: "Heavenly Potion II", o: "Oblivion Potion" };
const nameOf = id => NAMES[id];
const it = (itemId, limit = null, perUse = 1, wait = true) => ({ itemId, limit, perUse, wait });
const plan = (...lines) => ({ id: "p", name: "Plan", startWith: [], lines: lines.map(items => ({ items })) });
const withStart = (p, ...startWith) => ({ ...p, startWith });
const stock = ids => ids.map(id => ({ id, name: NAMES[id] ?? id }));

test("a line uses the first item with some left, min(perUse, left)", () => {
    const line = { items: [{ itemId: "h", left: 7, perUse: 10, wait: true, out: false }, { itemId: "o", left: 10, perUse: 1, wait: true, out: false }] };
    assert.deepEqual(nextInLine(line), { itemId: "h", amount: 7, wait: true });
});
test("a line skips out items and items with nothing left", () => {
    const line = { items: [{ itemId: "h", left: 3, perUse: 1, wait: true, out: true }, { itemId: "t", left: 0, perUse: 1, wait: true, out: false }, { itemId: "o", left: Infinity, perUse: 2, wait: true, out: false }] };
    assert.deepEqual(nextInLine(line), { itemId: "o", amount: 2, wait: true });
});
test("a line with every item out or used up is done", () => {
    assert.equal(nextInLine({ items: [{ itemId: "h", left: 0, perUse: 1, wait: true, out: false }, { itemId: "o", left: 4, perUse: 1, wait: true, out: true }] }), null);
    assert.equal(nextInLine({ items: [] }), null);
});
test("no limit starts as Infinity and stays usable", () => {
    const [line] = startLines(plan([it("w"), it("t", 5, 2)]));
    assert.deepEqual(line.items.map(i => i.left), [Infinity, 5]);
    line.items[0].left -= 1;
    assert.deepEqual(nextInLine(line), { itemId: "w", amount: 1, wait: true });
});

test("one line reads one after another, then the next items", () => {
    assert.equal(
        describePlan(plan([it("w"), it("t"), it("s")]), nameOf),
        "Keep Warp Potion on, waiting for each to end. When it runs out, use Transcendence, then Tidal Shifter.");
});
test("lines run at the same time", () => {
    assert.equal(
        describePlan(plan([it("w"), it("t")], [it("h", 50), it("o")]), nameOf),
        "Keep Warp Potion on, waiting for each to end. When it runs out, use Transcendence. At the same time, keep Heavenly Potion II on (up to 50), waiting for each to end. When it runs out, use Oblivion Potion.");
});
test("an amount per use shows N at a time", () => {
    assert.equal(
        describePlan(plan([it("w", null, 2), it("t", 6, 3)]), nameOf),
        "Keep Warp Potion (2 at a time) on, waiting for each to end. When it runs out, use Transcendence (3 at a time, up to 6).");
});

test("a potion used one after another is the next in its line again and again", () => {
    const [line] = startLines(plan([it("h", 2, 1, false), it("o", null, 1, false)]));
    assert.deepEqual(nextInLine(line), { itemId: "h", amount: 1, wait: false });
    line.items[0].left -= 1;
    assert.deepEqual(nextInLine(line), { itemId: "h", amount: 1, wait: false });
    line.items[0].left -= 1;
    assert.deepEqual(nextInLine(line), { itemId: "o", amount: 1, wait: false });
});
test("one after another reads as use, with no waiting", () => {
    assert.equal(
        describePlan(plan([it("w", null, 1, true)], [it("h", 50, 1, false), it("o", null, 2, false)]), nameOf),
        "Keep Warp Potion on, waiting for each to end. At the same time, use Heavenly Potion II one after another (up to 50). When it runs out, use Oblivion Potion (one after another, 2 at a time).");
    assert.equal(describePlan(plan([it("h", null, 1, false)]), nameOf), "Use Heavenly Potion II one after another.");
});
test("only a potion a routine waits for needs its icon or duration", () => {
    const bare = [{ id: "h", name: "Heavenly", lasts: "roll" }, { id: "w", name: "Warp", lasts: "roll" }, { id: "t", name: "Timed", lasts: "timer", durationSec: 0 }];
    assert.equal(waitNeed(plan([it("h", null, 1, false)]), bare), null);
    assert.deepEqual(waitNeed(plan([it("h", null, 1, false)], [it("w")]), bare), { item: bare[1], need: "icon" });
    assert.deepEqual(waitNeed(plan([it("t")]), bare), { item: bare[2], need: "duration" });
    assert.equal(waitNeed(plan([it("w")]), [{ ...bare[1], icon: "x" }]), null);
    assert.equal(planProblem(plan([it("h", null, 1, false)]), bare), null);
});
test("a plan needs lines, items, known items and whole numbers", () => {
    const items = stock(["w", "t"]);
    assert.equal(planProblem(plan([it("w")]), items), null);
    assert.equal(planProblem(plan(), items), "The routine has no lines");
    assert.equal(planProblem(plan([it("w")], []), items), "Line 2 has no items");
    assert.match(planProblem(plan([it("x")]), items), /no longer exists/);
    assert.match(planProblem(plan([it("w")], [it("w")]), items), /more than once/);
    assert.match(planProblem(plan([it("w"), it("w")]), items), /more than once/);
    assert.match(planProblem(plan([it("w", 0)]), items), /limit/);
    assert.match(planProblem(plan([it("w", 1.5)]), items), /limit/);
    assert.match(planProblem(plan([it("w", null, 0)]), items), /per use/);
    assert.equal(planProblem(plan([it("w", null, 3)]), items), null);
});

test("start with reads first and names each item", () => {
    assert.equal(
        describePlan(withStart(plan([it("h", null, 1, false)]), { itemId: "w", perUse: 1 }, { itemId: "t", perUse: 2 }), nameOf),
        "Start with Warp Potion and Transcendence (2 at a time), if you have them. Use Heavenly Potion II one after another.");
    assert.equal(
        describePlan(withStart(plan([it("w")]), { itemId: "h", perUse: 1 }), nameOf),
        "Start with Heavenly Potion II, if you have them. Keep Warp Potion on, waiting for each to end.");
});
test("an item in start with may also be in a line, but not twice in start with", () => {
    const items = stock(["w", "t"]);
    assert.equal(planProblem(withStart(plan([it("w")]), { itemId: "w", perUse: 1 }), items), null);
    assert.match(planProblem(withStart(plan([it("w")]), { itemId: "t", perUse: 1 }, { itemId: "t", perUse: 1 }), items), /Start with more than once/);
    assert.match(planProblem(withStart(plan([it("w")]), { itemId: "x", perUse: 1 }), items), /Start with.*no longer exists/);
    assert.match(planProblem(withStart(plan([it("w")]), { itemId: "t", perUse: 0 }), items), /per use/);
    assert.match(planProblem(withStart(plan([it("w")]), { itemId: "t", perUse: 1.5 }), items), /per use/);
});
test("start with never needs an icon or a duration", () => {
    const bare = [{ id: "h", name: "Heavenly", lasts: "roll" }, { id: "w", name: "Warp", lasts: "roll", icon: "x" }];
    assert.equal(waitNeed(withStart(plan([it("w")]), { itemId: "h", perUse: 1 }), bare), null);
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

import { moveAutomationToPlans, planForTrigger, takenTriggers, tickOf, toggleTriggerIds } from "../services/automation/runsOn.ts";

const planOf = (id, name, triggerIds) => ({ id, name, lines: [], triggerIds });

test("the routine that lists a trigger runs on it", () => {
    const plans = [planOf("a", "A", ["t1"]), planOf("b", "B", ["t2"])];
    assert.equal(planForTrigger(plans, "t2").id, "b");
    assert.equal(planForTrigger(plans, "t3"), undefined);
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
