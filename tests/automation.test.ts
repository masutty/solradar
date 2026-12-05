// @ts-nocheck
// Run by `node --test`, so imports use the .ts extension.
import { test } from "node:test";
import assert from "node:assert/strict";
import { atSlot, colorNear, describeMatches, firstSlotMatching, isTestItemName, looksLike, nameMatches, planRound, pngSize, settleGone, sizeMismatch } from "../services/automation/match.ts";
import { outcomeOf, pruneRuns, usedSummary } from "../services/automation/history.ts";

test("III read as Ill matches", () => assert.ok(nameMatches(["Fortune Potion Ill"], "Fortune Potion III")));
test("an empty expected name never matches", () => assert.ok(!nameMatches([""], "")));
test("II never matches III", () => assert.ok(!nameMatches(["Fortune Potion II"], "Fortune Potion III")));
test("size L is not the plain potion", () => assert.ok(!nameMatches(["Lucky Potion L", "Lucky Potion XL"], "Lucky Potion")));
test("Heavenly Potion is not Heavenly Potion I", () => assert.ok(!nameMatches(["Heavenly Potion"], "Heavenly Potion I")));
test("empty read never matches", () => assert.ok(!nameMatches(["", "Vortune"], "Fortune Potion III")));
test("popup title read loosely", () => assert.ok(looksLike("noily Rewords", "Daily Rewards")));
test("unrelated text is not a popup", () => assert.ok(!looksLike("Inventory", "Daily Rewards")));
test("plan uses min(perUse, left) and skips out items", () => assert.deepEqual(
    planRound([{ itemId: "h", left: 7, perUse: 10, out: false }, { itemId: "o", left: 10, perUse: 1, out: true }, { itemId: "b", left: 0, perUse: 1, out: false }]),
    [{ itemId: "h", amount: 7 }]));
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
