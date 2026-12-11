// @ts-nocheck
// Run by `node --test`. The modules import each other without an extension, so a small hook adds .ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

register("data:text/javascript," + encodeURIComponent(`export async function resolve(s, c, next) {
    try { return await next(s, c); } catch (e) { if (s.startsWith(".")) return next(s + ".ts", c); throw e; }
}`));

const { cleanCustomPreset, fromShareCode, inUsePresets, SHARE_PREFIX, toShareCode, withoutPreset, withSaved } = await import("../services/automation/customPresets.ts");
const { presetFor, resolveLayout, LAYOUT_KEYS, LAYOUT_POINTS } = await import("../services/automation/layout.ts");
const { PRESETS } = await import("../services/automation/presets.ts");
const { setCustomPresets } = await import("../services/automation/presetRegistry.ts");

const QHD = { w: 2560, h: 1369 };
const base = PRESETS.find(p => p.name === "1920x1080");
const custom = (over = {}) => ({ id: "c1", created: 1, inUse: false, name: "qhd", client: QHD, spots: structuredClone(base.spots), enterGame: structuredClone(base.enterGame), measured: "", ...over });
const encode = obj => SHARE_PREFIX + Buffer.from(JSON.stringify(obj), "utf8").toString("base64");
const shared = (over = {}) => ({ name: "qhd", client: QHD, spots: structuredClone(base.spots), enterGame: structuredClone(base.enterGame), ...over });

test("round trip keeps every value", () => {
    const p = custom({ name: "Quad HD ✓" });
    const back = fromShareCode(toShareCode(p));
    assert.equal(typeof back, "object");
    for (const k of ["name", "client", "spots", "enterGame"]) assert.deepEqual(back[k], p[k]);
    assert.equal(back.inUse, false);
    assert.ok(back.id);
});

test("rejects hostile codes", () => {
    const withSpot = (key, value) => shared({ spots: { ...structuredClone(base.spots), [key]: value } });
    const noSearch = shared(); delete noSearch.spots.SEARCH;
    const extra = JSON.parse(JSON.stringify(shared()).replace(/^\{/, '{"__proto__":{"x":1},'));
    const bad = [
        "x",
        SHARE_PREFIX + "%%%",
        SHARE_PREFIX + "A".repeat(20001),
        encode(withSpot("USE", { x: 101, y: 2 })),
        SHARE_PREFIX + Buffer.from(JSON.stringify(withSpot("USE", { x: 1, y: 2 })).replace('"x":1,"y":2', '"x":NaN,"y":2')).toString("base64"),
        encode(withSpot("USE", { x: 1, y: 2, extra: 3 })),
        encode(shared({ client: { w: 0, h: 1369 } })),
        encode(shared({ client: { w: 99999, h: 1369 } })),
        SHARE_PREFIX + Buffer.from(JSON.stringify(shared()).replace(/^\{/, '{"__proto__":{"x":1},')).toString("base64"),
        encode({ ...shared(), extra: 1 }),
        encode(shared({ enterGame: { play: [{ at: { x: 1, y: 1 }, rgb: "red" }], inGame: [] } })),
        encode(noSearch),
        encode(shared({ name: "" })),
    ];
    assert.ok(extra);
    for (const code of bad) assert.equal(typeof fromShareCode(code), "string", code.slice(0, 80));
    assert.equal(typeof fromShareCode(encode(shared())), "object");
});

test("cleanCustomPreset drops a damaged save", () => {
    assert.equal(typeof cleanCustomPreset(custom()), "object");
    assert.equal(typeof cleanCustomPreset({ ...custom(), id: 5 }), "string");
    assert.equal(typeof cleanCustomPreset(null), "string");
});

test("inUsePresets picks one per size", () => {
    const list = [custom({ id: "a", name: "a" }), custom({ id: "b", name: "b", inUse: true })];
    assert.deepEqual(inUsePresets(list).map(p => p.name), ["b"]);
});

test("a second preset for a size takes over, the first stays", () => {
    let list = withSaved([], custom({ id: "a", name: "a" }), true);
    list = withSaved(list, custom({ id: "b", name: "b" }), true);
    assert.deepEqual(list.map(p => [p.id, p.inUse]), [["a", false], ["b", true]]);
    list = withSaved(list, custom({ id: "c", name: "c", client: { w: 1366, h: 697 } }), false);
    assert.deepEqual(inUsePresets(list).map(p => p.name), ["b"]);
});

test("points picked by hand still win", () => {
    setCustomPresets(inUsePresets([custom({ inUse: true })]));
    const hand = { pickedAt: QHD, spots: Object.fromEntries(LAYOUT_KEYS.map(k => [k, LAYOUT_POINTS[k].kind === "spot" ? { x: 10, y: 20 } : { x: 10, y: 20, w: 5, h: 5 }])) };
    assert.equal(resolveLayout(hand, QHD).source, "user");
    assert.equal(resolveLayout(null, QHD).preset, "qhd");
    setCustomPresets([]);
});

test("deleting the one in use falls back", () => {
    let list = withSaved([], custom({ id: "a", inUse: true }), true);
    list = withSaved(list, custom({ id: "s", name: "small", client: { w: 1366, h: 697 } }), true);
    setCustomPresets(inUsePresets(list));
    assert.equal(presetFor({ w: 1366, h: 697 }).name, "small");
    list = withoutPreset(withoutPreset(list, "a"), "s");
    setCustomPresets(inUsePresets(list));
    assert.equal(presetFor({ w: 1366, h: 697 }).name, "1366x768");
    assert.equal(resolveLayout(null, QHD).source, "none");
    assert.equal(list.length, 0);
});
