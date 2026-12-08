// @ts-nocheck
// Run by `node --test`. The modules import each other without an extension, so a small hook adds .ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

register("data:text/javascript," + encodeURIComponent(`export async function resolve(s, c, next) {
    try { return await next(s, c); } catch (e) { if (s.startsWith(".")) return next(s + ".ts", c); throw e; }
}`));

const { buildScene, layoutFromEdit, pointName, seenOf } = await import("../services/automation/overlayScene.ts");
const { resolveLayout } = await import("../services/automation/layout.ts");

const allOn = { points: true, target: true, clicks: true, enter: true, status: true };

test("seenOf shows what a read looked at and what it read", () => {
    const seen = seenOf({ op: "readText", areas: [{ x: 1, y: 2, w: 3, h: 4 }] }, { texts: [["Speed Potlon", "Speed Potion"]] }, "Speed Potion: waitText");
    assert.deepEqual(seen, { target: { x: 1, y: 2, w: 3, h: 4, title: "Speed Potion: waitText", read: 'read "Speed Potlon" / "Speed Potion"' } });
    assert.equal((seenOf({ op: "readText", areas: [{ x: 1, y: 2, w: 3, h: 4 }] }, { texts: [[]] }, "s") as any).target.read, "read nothing");
});

test("seenOf maps pictures, pixels and clicks, and ignores the rest", () => {
    assert.equal((seenOf({ op: "findImage", area: { x: 0, y: 0, w: 1, h: 1 } }, { score: 0.876 }, "s") as any).target.read, "picture match 0.88");
    assert.deepEqual((seenOf({ op: "pixel", at: { x: 5, y: 6 } }, { rgb: "#112233" }, "s") as any).target, { x: 5, y: 6, w: 0, h: 0, title: "s", read: "color #112233" });
    assert.deepEqual(seenOf({ op: "click", fx: 35.5, fy: 53.8 }, { clicked: true }, "Use"), { click: { x: 35.5, y: 53.8, label: "Use" } });
    assert.equal(seenOf({ op: "snapshot" }, {}, "s"), null);
    assert.equal(seenOf({ op: "readText", areas: [] }, {}, "s"), null);
});

test("buildScene draws only the layers that are on", () => {
    const layout = resolveLayout(null, { w: 1920, h: 1009 });
    const enter = { play: [{ at: { x: 1, y: 2 }, rgb: "#ffffff" }], inGame: [{ at: { x: 3, y: 4 }, rgb: "#000000" }], pickedAt: { w: 1920, h: 1009 } };
    const target = { x: 1, y: 1, w: 1, h: 1, title: "t", read: "r" };
    const click = { x: 2, y: 2, label: "c" };
    const status = { state: "running", title: "R", step: "s", meta: "m" };

    const full = buildScene({ layers: allOn, running: false, layout, enter, target, click, status });
    assert.ok(full.points.some(p => p.label === "Use button" && p.w === undefined));
    assert.ok(full.points.some(p => p.label === "Buff bar" && typeof p.w === "number"));
    assert.deepEqual(full.pixels.map(p => p.label), ["Play 1", "In game 1"]);
    assert.deepEqual(full.target, { ...target, name: "" });

    const none = buildScene({ layers: { points: false, target: false, clicks: false, enter: false, status: false }, running: false, layout, enter, target, click, status });
    assert.deepEqual(none, { points: [], pixels: [], target: null, click: null, status: null });
});

test("while a routine runs, only the place it uses shows, named after its layout point", () => {
    const layout = resolveLayout(null, { w: 1920, h: 1009 });
    const use = layout.spots.USE;
    const name = layout.spots.SLOT_NAME;
    const scene = buildScene({
        layers: allOn, running: true, layout, enter: null,
        target: { ...name, title: "Speed Potion: waitText", read: "read" },
        click: { x: use.x, y: use.y, label: "Speed Potion: click" },
        status: null,
    });
    assert.deepEqual(scene.points, []);
    assert.equal(scene.target.name, "First slot name");
    assert.equal(scene.click.name, "Use button");
    assert.equal(pointName(layout, { x: use.x + 5, y: use.y }), "");
});

test("layoutFromEdit keeps only the points that differ from the preset", () => {
    const size = { w: 1920, h: 1009 };
    const preset = resolveLayout(null, size).spots;
    assert.equal(layoutFromEdit({ ...preset }, preset, size), null);
    const moved = { ...preset, USE: { x: 40, y: 50 } };
    assert.deepEqual(layoutFromEdit(moved, preset, size), { pickedAt: size, spots: { USE: { x: 40, y: 50 } } });
    assert.equal(Object.keys(layoutFromEdit({ ...preset }, null, size).spots).length, Object.keys(preset).length);
});

test("at a size with no preset, guessed points left where they were stay missing", () => {
    const size = { w: 1000, h: 700 };
    const { spots, missing } = resolveLayout(null, size);
    assert.ok(missing.length > 0);
    const guessed = Object.fromEntries(missing.map(k => [k, spots[k]]));
    assert.equal(layoutFromEdit({ ...spots }, null, size, guessed), null);
    const moved = layoutFromEdit({ ...spots, USE: { x: 40, y: 50 } }, null, size, guessed);
    assert.deepEqual(moved, { pickedAt: size, spots: { USE: { x: 40, y: 50 } } });
    assert.ok(resolveLayout(moved, size).missing.includes("SEARCH"));
});
