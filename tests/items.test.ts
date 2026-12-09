// @ts-nocheck
// Run by `node --test`. The modules import each other without an extension, so a small hook adds .ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

register("data:text/javascript," + encodeURIComponent(`export async function resolve(s, c, next) {
    try { return await next(s, c); } catch (e) { if (s.startsWith(".")) return next(s + ".ts", c); throw e; }
}`));

const { adoptBuiltins, mergeItems, sameAsBuiltin, storedItem } = await import("../services/automation/items.ts");
const { BUILTIN_ITEMS } = await import("../services/automation/builtinItems.ts");
const { isTestItemName } = await import("../services/automation/match.ts");

const B = [
    { id: "builtin-lucky", name: "Lucky Potion", search: "Lucky Potion", readName: "Lucky Potion", icon: "AAA", iconTilePx: 53, lasts: "timer", durationSec: 60, describe: "Gives you 1 minute of [Lucky]", testItem: true },
    { id: "builtin-warp", name: "Warp Potion", search: "Warp Potion", readName: "Warp Potion", icon: "BBB", iconTilePx: 53, lasts: "roll", describe: "Sets the Rolling Cooltime", testItem: false },
];
const mine = { id: "u1", name: "Fortune Potion III", search: "Fortune", readName: "Fortune Potion III", lasts: "timer", durationSec: 600, describe: "x", testItem: true };
const plan = (...ids) => ({ id: "p", name: "P", triggerIds: [], steps: ids.map(itemId => ({ kind: "item", itemId, mode: "once", count: null })) });

test("merge puts built-ins first, then the user's items", () => {
    const list = mergeItems([mine], B);
    assert.deepEqual(list.map(i => [i.id, i.origin]), [["builtin-lucky", "builtin"], ["builtin-warp", "builtin"], ["u1", undefined]]);
});

test("a stored item with a built-in id replaces the built-in and shows as changed", () => {
    const list = mergeItems([{ ...B[1], describe: "mine" }], B);
    assert.equal(list.length, 2);
    assert.equal(list[1].describe, "mine");
    assert.equal(list[1].origin, "changed");
});

test("storedItem drops origin", () => {
    assert.equal("origin" in storedItem({ ...B[0], origin: "builtin" }), false);
});

test("sameAsBuiltin is true only when no field differs", () => {
    assert.equal(sameAsBuiltin({ ...B[0] }, B), true);
    assert.equal(sameAsBuiltin({ ...B[0], durationSec: 61 }, B), false);
    assert.equal(sameAsBuiltin({ ...mine }, B), false);
});

test("an item equal to a built-in is dropped and the routine moves to the built-in id", () => {
    const res = adoptBuiltins([{ ...B[0], id: "old" }, mine], [plan("old", "u1")], B);
    assert.deepEqual(res.items, [mine]);
    assert.deepEqual(res.plans[0].steps.map(s => s.itemId), ["builtin-lucky", "u1"]);
    assert.deepEqual(res.adopted, ["Lucky Potion"]);
});

test("an item that differs from its built-in is kept as the user's version", () => {
    const res = adoptBuiltins([{ ...B[1], id: "old", icon: "MINE" }], [plan("old")], B);
    assert.deepEqual(res.items.map(i => [i.id, i.icon]), [["builtin-warp", "MINE"]]);
    assert.equal(res.plans[0].steps[0].itemId, "builtin-warp");
});

test("the name match ignores case and spaces, and only one item takes a built-in", () => {
    const res = adoptBuiltins([{ ...mine, id: "a", readName: " lucky  POTION" }, { ...mine, id: "b", readName: "Lucky Potion" }], [], B);
    assert.deepEqual(res.items.map(i => i.id), ["builtin-lucky", "b"]);
});

test("a stored user version keeps its built-in, so a second look-alike stays the user's", () => {
    const res = adoptBuiltins([{ ...B[0], describe: "v" }, { ...mine, id: "c", readName: "Lucky Potion" }], [], B);
    assert.deepEqual(res.items.map(i => i.id), ["builtin-lucky", "c"]);
});

test("nothing to adopt returns the same arrays", () => {
    const items = [mine], plans = [plan("u1")];
    const res = adoptBuiltins(items, plans, B);
    assert.equal(res.items, items);
    assert.equal(res.plans, plans);
});

test("the shipped built-ins have unique ids, icons and descriptions, and only approved test items", () => {
    assert.equal(new Set(BUILTIN_ITEMS.map(i => i.id)).size, BUILTIN_ITEMS.length);
    for (const i of BUILTIN_ITEMS) {
        assert.ok(i.id.startsWith("builtin-") && i.icon && i.iconTilePx > 0 && i.describe, i.name);
        if (i.testItem) assert.ok(isTestItemName(i.readName), i.name);
    }
});
