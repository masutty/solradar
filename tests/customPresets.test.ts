/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// @ts-nocheck
// Run by `node --test`. The modules import each other without an extension, so a small hook adds .ts.
import assert from "node:assert/strict";
import { register } from "node:module";
import { test } from "node:test";

register("data:text/javascript," + encodeURIComponent(`export async function resolve(s, c, next) {
    try { return await next(s, c); } catch (e) { if (s.startsWith(".")) return next(s + ".ts", c); throw e; }
}`));

const { cleanCustomPreset, fromShareCode, inUsePresets, SHARE_PREFIX, toShareCode, withoutPreset, withSaved } = await import("../services/automation/customPresets.ts");
const { presetFor, resolveLayout, LAYOUT_KEYS, LAYOUT_POINTS } = await import("../services/automation/layout.ts");
const { PRESETS } = await import("../services/automation/presets.ts");
const { notSelectedNote, setCustomPresets } = await import("../services/automation/presetRegistry.ts");

// A 4K monitor: no built-in preset is for it
const QHD = { w: 3840, h: 2089 };
const base = PRESETS.find(p => p.name === "1920x1080");
const custom = (over = {}) => ({ id: "c1", created: 1, inUse: false, setUp: true, name: "qhd", client: QHD, spots: structuredClone(base.spots), enterGame: structuredClone(base.enterGame), measured: "", ...over });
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

const more = await import("../services/automation/customPresets.ts");

test("a stored preset without setUp counts as set up", () => {
    const p = cleanCustomPreset(custom({ inUse: true }));
    assert.equal(p.setUp, true);
    assert.equal(p.inUse, true);
});

test("a blank preset is never in use, even when stored as in use", () => {
    const blank = more.blankPreset("New preset 1", QHD, structuredClone(base.spots), { w: 2560, h: 1440 });
    assert.equal(blank.setUp, false);
    const stored = cleanCustomPreset({ ...blank, inUse: true });
    assert.equal(stored.setUp, false);
    assert.equal(stored.inUse, false);
    assert.deepEqual(inUsePresets([{ ...blank, inUse: true }]), []);
});

test("blank names count up past the ones taken", () => {
    const qhd = { w: 2560, h: 1440 };
    assert.equal(more.nextBlankName([], qhd), "2560x1440");
    assert.equal(more.nextBlankName([{ name: "2560x1440" }, { name: "2560x1440 (3)" }], qhd), "2560x1440 (2)");
});

test("a preset belongs to the monitor it was made on, whatever the window size is now", () => {
    const qhd = { w: 2560, h: 1440 };
    const blank = more.blankPreset("x", { w: 1200, h: 700 }, structuredClone(base.spots), qhd);
    assert.equal(more.onMonitor(blank, qhd), true);
    assert.equal(more.onMonitor(blank, { w: 1920, h: 1080 }), false);
    assert.equal(more.onMonitor(base, { w: 1920, h: 1080 }), true);
    assert.equal(more.onMonitor(base, { w: 1920, h: 1200 }), false);
});

test("an old preset without a monitor goes with the monitor its maximized width fits", () => {
    const old = custom({ client: { w: 1920, h: 1009 } });
    assert.equal(more.onMonitor(old, { w: 1920, h: 1080 }), true);
    assert.equal(more.onMonitor(old, { w: 2560, h: 1440 }), false);
});

test("the monitor is kept when stored and shared, and a bad one is dropped", () => {
    const qhd = { w: 2560, h: 1440 };
    assert.deepEqual(cleanCustomPreset(custom({ monitor: qhd })).monitor, qhd);
    assert.equal(cleanCustomPreset(custom({ monitor: { w: "big" } })).monitor, undefined);
    assert.deepEqual(fromShareCode(toShareCode(custom({ monitor: qhd }))).monitor, qhd);
});

test("a copy is set up, not in use, and shares no objects", () => {
    const c = more.copyOf(base);
    assert.equal(c.name, "Copy of 1920x1080");
    assert.equal(c.setUp, true);
    assert.equal(c.inUse, false);
    c.spots.USE.x = 1;
    assert.notEqual(base.spots.USE.x, 1);
});

test("points picked by hand become an own preset in use", () => {
    const at = base.client;
    const layout = { pickedAt: at, spots: { USE: { x: 50, y: 50 } } };
    const enter = { play: [{ at: { x: 1, y: 1 }, rgb: "#ffffff" }], inGame: [{ at: { x: 2, y: 2 }, rgb: "#000000" }], pickedAt: at };
    const out = more.adoptHandPicked([], layout, enter, size => PRESETS.find(p => p.client.w === size.w && p.client.h === size.h) ?? null);
    assert.equal(out.layout, null);
    assert.equal(out.enterGame, undefined);
    assert.equal(out.list.length, 1);
    const p = out.list[0];
    assert.equal(p.name, "1920x1080");
    assert.deepEqual(p.monitor, { w: 1920, h: 1080 });
    assert.equal(p.inUse, true);
    assert.equal(p.setUp, true);
    assert.deepEqual(p.spots.USE, { x: 50, y: 50 });
    assert.deepEqual(p.spots.SEARCH, base.spots.SEARCH);
    assert.deepEqual(p.enterGame, { play: enter.play, inGame: enter.inGame });
});

test("points that do not make a whole preset stay where they are", () => {
    const layout = { pickedAt: { w: 1111, h: 555 }, spots: { USE: { x: 50, y: 50 } } };
    const out = more.adoptHandPicked([], layout, undefined, () => null);
    assert.equal(out.layout, layout);
    assert.equal(out.list.length, 0);
});

test("enter pixels alone take the shipped points of their size", () => {
    const at = base.client;
    const enter = { play: [{ at: { x: 1, y: 1 }, rgb: "#ffffff" }], inGame: [{ at: { x: 2, y: 2 }, rgb: "#000000" }], pickedAt: at };
    const out = more.adoptHandPicked([], null, enter, size => PRESETS.find(p => p.client.w === size.w && p.client.h === size.h) ?? null);
    assert.equal(out.enterGame, undefined);
    assert.deepEqual(out.list[0].spots, base.spots);
    assert.equal(out.list[0].inUse, true);
});

test("the Windows scale a preset was made at goes with its code, and a bad one is dropped", () => {
    const back = fromShareCode(toShareCode(custom({ monitor: { w: 2560, h: 1440 }, scale: 125 })));
    assert.equal(typeof back === "string" ? back : back.scale, 125);
    const odd = fromShareCode(encode(shared({ scale: 33 })));
    assert.equal(typeof odd === "string" ? odd : odd.scale, undefined);
});

test("a preset that fits but is not selected is named", () => {
    assert.match(notSelectedNote([custom()], QHD), /^qhd fits this window, but it is not selected/);
    assert.equal(notSelectedNote([custom()], { w: 1280, h: 649 }), null);
    assert.equal(notSelectedNote([], QHD), null);
});

test("using a preset stops the other one of the same monitor, also when the Windows scale gave it another window", () => {
    const monitor = { w: 2560, h: 1440 };
    const list = [custom({ id: "a", monitor, client: { w: 2560, h: 1351 }, inUse: true }), custom({ id: "b", monitor, client: { w: 2560, h: 1369 } }), custom({ id: "c", monitor: { w: 1920, h: 1080 }, client: { w: 1920, h: 1009 }, inUse: true })];
    assert.deepEqual(withSaved(list, list[1], true).map(p => [p.id, p.inUse]), [["a", false], ["b", true], ["c", true]]);
});
