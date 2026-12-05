// @ts-nocheck
// Run by `node --test`, so imports use the .ts extension.
import { test } from "node:test";
import assert from "node:assert/strict";
import { amountMatches, atSlot, colorNear, digitWins, firstSlotMatching, looksLike, nameMatches, planRound, pngSize, sizeMismatch } from "../services/automation/match.ts";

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
