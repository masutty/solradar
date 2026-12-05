// @ts-nocheck
// Run by `node --test`, so imports use the .ts extension.
import { test } from "node:test";
import assert from "node:assert/strict";
import { amountMatches, atSlot, colorNear, describeMatches, digitWins, firstSlotMatching, isTestItemName, looksLike, nameMatches, planRound, pngSize, readCount, settleGone, singleDigitAmounts, sizeMismatch } from "../services/automation/match.ts";

test("III read as Ill matches", () => assert.ok(nameMatches(["Fortune Potion Ill"], "Fortune Potion III")));
test("an empty expected name never matches", () => assert.ok(!nameMatches([""], "")));
test("II never matches III", () => assert.ok(!nameMatches(["Fortune Potion II"], "Fortune Potion III")));
test("size L is not the plain potion", () => assert.ok(!nameMatches(["Lucky Potion L", "Lucky Potion XL"], "Lucky Potion")));
test("Heavenly Potion is not Heavenly Potion I", () => assert.ok(!nameMatches(["Heavenly Potion"], "Heavenly Potion I")));
test("empty read never matches", () => assert.ok(!nameMatches(["", "Vortune"], "Fortune Potion III")));
test("amount 150 reads", () => assert.ok(amountMatches(["150"], 150)));
test("amount 15 is not 150", () => assert.ok(!amountMatches(["15"], 150)));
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
test("a digit needs 0.95 and must beat the others", () => {
    assert.ok(digitWins({ 1: 0.97, 2: 0.6 }, 1));
    assert.ok(!digitWins({ 1: 0.9, 2: 0.6 }, 1));
    assert.ok(!digitWins({ 1: 0.97, 7: 0.98 }, 1));
    assert.ok(!digitWins({ 2: 0.99 }, 1));
});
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
    r = settleGone(r.since, true, 8999);
    assert.ok(!r.settled);
    r = settleGone(r.since, false, 9000);
    assert.deepEqual(r, { since: null, settled: false });
    r = settleGone(r.since, true, 9500);
    r = settleGone(r.since, true, 17500);
    assert.ok(r.settled);
});
test("single digit amounts a plan types", () => {
    assert.deepEqual(singleDigitAmounts(10, 5), [5]);
    assert.deepEqual(singleDigitAmounts(23, 10), [3]);
    assert.deepEqual(singleDigitAmounts(7, 10), [7]);
    assert.deepEqual(singleDigitAmounts(25, 4), [1, 4]);
    assert.deepEqual(singleDigitAmounts(100, 50), []);
    assert.deepEqual(singleDigitAmounts(3, 1), [1]);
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

test("readCount takes the number most reads agree on", () => {
    assert.equal(readCount(["x105025A", "x105025", "x105025A"]), 105025);
    assert.equal(readCount(["x1,234", "x1234", "x12"]), 1234);
    assert.equal(readCount(["", "abc"]), null);
});
