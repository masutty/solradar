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

const { routineForSize, solsRngPopTemplate, templateLayoutProblem } = await import("../services/automation/template.ts");
const { applyPick, buffTilePx, pictureTilePx, cleanLayout, cleanSize, effectiveLayout, layoutProblem, LAYOUT_KEYS, LAYOUT_POINTS, NO_PRESET, presetFor, resolveLayout } = await import("../services/automation/layout.ts");
const { PRESETS } = await import("../services/automation/presets.ts");
const { pictureScale, withIconTiles } = await import("../services/automation/scale.ts");
const { BUILTIN_TILE_PX } = await import("../services/automation/template.ts");

// A 4K monitor: no built-in preset is for it
const QHD = { w: 3840, h: 2089 };
const full = size => ({ pickedAt: size, spots: Object.fromEntries(LAYOUT_KEYS.map(k => [k, LAYOUT_POINTS[k].kind === "spot" ? { x: 10, y: 20 } : { x: 10, y: 20, w: 5, h: 5 }])) });
const perItem = (r, kind) => r.loop.perItem.find(s => s.kind === kind);

test("no layout builds the built-in routine", () => {
    const r = solsRngPopTemplate(null);
    assert.deepEqual(r.pickedAt, { w: 1920, h: 1009 });
    assert.deepEqual(perItem(r, "click").spot, { x: 50.42, y: 32.9 });
    assert.equal(perItem(r, "findSlot").pitchX, 5.31);
    assert.deepEqual(perItem(r, "waitImage").grid, { first: { x: 97.27, y: 95.94 }, pitchX: -2.79, cells: 20 });
    assert.deepEqual(r.selectedInfo, { x: 25.14, y: 56.9, w: 14.88, h: 2.59 });
    assert.equal(layoutProblem(null), null);
});

test("the built-in buff strip and tile are unchanged", () => {
    const L = effectiveLayout(null);
    assert.deepEqual(L.buffStrip, { dx: 0.16, w: 1.77, y: 96.33, h: 1.09 });
    assert.deepEqual(L.buffCellView, { dx: -0.2, y: 94.3, h: 5.3 });
});

test("a picked point overrides the built-in one at 1920x1009", () => {
    const layout = { pickedAt: { w: 1920, h: 1009 }, spots: { SEARCH: { x: 50, y: 33 } } };
    const r = solsRngPopTemplate(layout);
    assert.deepEqual(r.loop.perItem[0].spot, { x: 50, y: 33 });
    assert.deepEqual(r.before[0].spot, { x: 1.72, y: 47.38 });
    assert.equal(layoutProblem(layout), null);
});

test("slot pitch comes from two picked spots, buff pitch from the tile width", () => {
    const layout = { pickedAt: { w: 1920, h: 1009 }, spots: { SLOT_CLICK: { x: 40, y: 46 }, SLOT_SECOND: { x: 46.5, y: 46 }, BUFF_FIRST: { x: 87, y: 90, w: 5, h: 8 } } };
    const r = solsRngPopTemplate(layout);
    assert.equal(perItem(r, "findSlot").pitchX, 6.5);
    assert.deepEqual(perItem(r, "waitImage").grid, { first: { x: 87.36, y: 92.48 }, pitchX: -5, cells: 20 });
    const L = effectiveLayout(layout);
    assert.deepEqual(L.buffStrip, { dx: 0.29, w: 3.17, y: 93.06, h: 1.65 });
    assert.deepEqual(L.buffCellView, { dx: -0.36, y: 90, h: 8 });
});

test("a wrong spacing direction blocks the layout", () => {
    const slot = { pickedAt: { w: 1920, h: 1009 }, spots: { SLOT_CLICK: { x: 50, y: 46 }, SLOT_SECOND: { x: 45, y: 46 } } };
    assert.match(layoutProblem(slot), /second slot/);
});

test("at another size the built-in points never fill in", () => {
    const layout = { pickedAt: QHD, spots: { USE: { x: 30, y: 50 } } };
    const L = effectiveLayout(layout);
    assert.ok(L.missing.includes("SEARCH"));
    assert.ok(!L.missing.includes("USE"));
    assert.equal(layoutProblem(layout), "Preset is missing Inventory button for 3840x2089");
    assert.deepEqual(solsRngPopTemplate(layout).pickedAt, QHD);
});

test("a complete layout at another size is ready", () => {
    const layout = full(QHD);
    layout.spots.SLOT_SECOND = { x: 20, y: 20 };
    layout.spots.BUFF_FIRST = { x: 90, y: 20, w: 5, h: 5 };
    assert.equal(layoutProblem(layout), null);
});

test("validation drops damaged saves", () => {
    assert.equal(cleanLayout(null), null);
    assert.equal(cleanLayout({ pickedAt: { w: 0, h: 10 }, spots: {} }), null);
    const out = cleanLayout({ pickedAt: QHD, spots: { SEARCH: { x: 50, y: 150 }, USE: { x: 1, y: 2, slot: true }, SLOT_NAME: { x: 10, y: 10 }, ROLL_AREA: { x: 90, y: 90, w: 20, h: 5 }, BUFF_BAR: { x: 1, y: 2, w: 3, h: 4 }, NOPE: { x: 1, y: 1 } } });
    assert.deepEqual(out, { pickedAt: QHD, spots: { USE: { x: 1, y: 2 }, BUFF_BAR: { x: 1, y: 2, w: 3, h: 4 } } });
});

test("a pick at the layout size keeps the other points", () => {
    const layout = { pickedAt: QHD, spots: { USE: { x: 30, y: 50 } } };
    const out = applyPick(layout, "SEARCH", { x: 1, y: 2 }, { w: 3839, h: 2090 });
    assert.equal(out.cleared, false);
    assert.deepEqual(out.layout, { pickedAt: QHD, spots: { USE: { x: 30, y: 50 }, SEARCH: { x: 1, y: 2 } } });
});

test("a pick at another size starts a fresh layout", () => {
    const layout = { pickedAt: QHD, spots: { USE: { x: 30, y: 50 } } };
    const out = applyPick(layout, "SEARCH", { x: 1, y: 2 }, { w: 1920, h: 1009 });
    assert.equal(out.cleared, true);
    assert.deepEqual(out.layout, { pickedAt: { w: 1920, h: 1009 }, spots: { SEARCH: { x: 1, y: 2 } } });
});

test("with no layout, a pick at the built-in size keeps the built-in points", () => {
    const out = applyPick(null, "SEARCH", { x: 1, y: 2 }, { w: 1920, h: 1009 });
    assert.equal(out.cleared, false);
    assert.equal(layoutProblem(out.layout), null);
});

test("with no layout, a pick at another size drops the built-in points but reports nothing cleared", () => {
    const out = applyPick(null, "SLOT_NAME", { x: 1, y: 2, w: 3, h: 4, slot: true }, QHD);
    assert.equal(out.cleared, false);
    assert.deepEqual(out.layout.spots, { SLOT_NAME: { x: 1, y: 2, w: 3, h: 4 } });
    assert.ok(layoutProblem(out.layout));
});

test("the amount click and type run only when the amount box does not read the wanted amount, and the check always runs", () => {
    const steps = solsRngPopTemplate(null).loop.perItem;
    const type = steps.find(s => s.kind === "type" && s.text.item === "amount");
    const click = steps[steps.indexOf(type) - 1];
    for (const s of [click, type]) {
        assert.equal(s.when.present, false);
        assert.deepEqual(s.when.text, { item: "amount" });
        assert.deepEqual(s.when.area, steps[steps.indexOf(type) + 1].area);
    }
    assert.equal(steps[steps.indexOf(type) + 1].kind, "checkText");
    assert.equal(steps[steps.indexOf(type) + 1].when, undefined);
});

const S1009 = { w: 1920, h: 1009 };
const NOPRESET = { w: 1700, h: 900 };
const P1920 = PRESETS.find(p => p.name === "1920x1080");

test("presetFor matches within the size tolerance", () => {
    assert.equal(presetFor({ w: 1919, h: 1010 })?.name, "1920x1080");
    assert.equal(presetFor(NOPRESET), null);
});

test("no layout uses the preset at its size", () => {
    const r = resolveLayout(null, S1009);
    assert.equal(r.source, "preset");
    assert.equal(r.preset, "1920x1080");
    assert.equal(layoutProblem(null, S1009), null);
});

test("a template draft is checked at its own size, not the live one", () => {
    // Built while the window had no preset; the live size may since have moved to a preset size
    const draft = solsRngPopTemplate(null, NOPRESET);
    assert.equal(templateLayoutProblem(draft, null), NO_PRESET);
    assert.equal(templateLayoutProblem(solsRngPopTemplate(null, S1009), null), null);
    assert.equal(templateLayoutProblem({ ...draft, edited: true }, null), null);
});

test("a layout with no points picked at another size reports nothing cleared", () => {
    const out = applyPick({ pickedAt: QHD, spots: {} }, "SEARCH", { x: 1, y: 2 }, S1009);
    assert.equal(out.cleared, false);
});

test("no layout at a size without a preset is blocked", () => {
    assert.equal(resolveLayout(null, NOPRESET).source, "none");
    assert.equal(layoutProblem(null, NOPRESET), NO_PRESET);
});

test("a layout at another size is ignored and left unchanged", () => {
    const layout = full(QHD);
    const before = structuredClone(layout);
    assert.equal(resolveLayout(layout, S1009).source, "preset");
    assert.deepEqual(layout, before);
});

test("user points win and the preset fills the rest", () => {
    const r = resolveLayout({ pickedAt: S1009, spots: { SEARCH: { x: 1, y: 2 } } }, S1009);
    assert.equal(r.source, "user");
    assert.deepEqual(r.spots.SEARCH, { x: 1, y: 2 });
    assert.deepEqual(r.spots.USE, P1920.spots.USE);
    assert.deepEqual(r.missing, []);
});

test("user points at a size without a preset leave the others missing", () => {
    const r = resolveLayout({ pickedAt: QHD, spots: { SEARCH: { x: 1, y: 2 } } }, QHD);
    assert.equal(r.source, "user");
    assert.equal(r.missing.length, 15);
});

test("buffTilePx is the tile height in pixels", () => {
    assert.ok(Math.abs(buffTilePx(null, S1009) - 5.3 * 1009 / 100) < 1e-9);
});

test("every preset has enter-game points and the height a maximized window has on its monitor", () => {
    for (const p of PRESETS) {
        assert.ok(p.enterGame.play.length >= 1, `${p.name} play`);
        assert.ok(p.enterGame.inGame.length >= 1, `${p.name} inGame`);
        // The taskbar and the title bar grow with the Windows scale
        assert.equal(p.client.h, p.monitor.h - { 100: 71, 125: 89 }[p.scale], p.name);
    }
});

test("every preset is complete and passes its own check", () => {
    for (const p of PRESETS) {
        assert.equal(layoutProblem(null, p.client), null);
        for (const k of LAYOUT_KEYS) assert.ok(p.spots[k], `${p.name} ${k}`);
    }
});

test("the template is built at the given size", () => {
    assert.deepEqual(solsRngPopTemplate(null, { w: 1920, h: 1009 }).pickedAt, { w: 1920, h: 1009 });
    assert.deepEqual(solsRngPopTemplate(full(QHD), QHD).pickedAt, QHD);
});

test("the template uses the preset at a size where the user points do not apply", () => {
    const r = solsRngPopTemplate(full(QHD), { w: 1920, h: 1009 });
    assert.deepEqual(r.pickedAt, { w: 1920, h: 1009 });
    assert.deepEqual(perItem(r, "click").spot, { x: 50.42, y: 32.9 });
});

test("a template the user did not edit is rebuilt at the live size", () => {
    const r = routineForSize(solsRngPopTemplate(null), null, { w: 1600, h: 829 });
    assert.deepEqual(r.pickedAt, { w: 1600, h: 829 });
});

test("an edited template or a user routine refuses another size", () => {
    const stop = { stop: "Roblox is 1600x829, the routine was set up at 1920x1009" };
    const edited = { ...solsRngPopTemplate(null), edited: true };
    const mine = { ...solsRngPopTemplate(null), id: "mine" };
    assert.equal(edited.pickedAt.w, 1920);
    assert.deepEqual(routineForSize(edited, null, { w: 1600, h: 829 }), stop);
    assert.deepEqual(routineForSize(mine, null, { w: 1600, h: 829 }), stop);
    assert.equal(routineForSize(mine, null, { w: 1921, h: 1010 }), mine);
});

test("cleanSize keeps only a real window size", () => {
    assert.deepEqual(cleanSize({ w: 1600, h: 829, minimized: false }), { w: 1600, h: 829 });
    assert.equal(cleanSize({ w: 0, h: 0 }), null);
    assert.equal(cleanSize({ w: -32000, h: 829 }), null);
    assert.equal(cleanSize({ w: NaN, h: 829 }), null);
    assert.equal(cleanSize({ w: Infinity, h: 829 }), null);
    assert.equal(cleanSize(null), null);
});

test("an icon saved before tiles existed still matches at 1920x1009 at scale 1", () => {
    const [item] = withIconTiles([{ id: "old", icon: "png" }], buffTilePx(null, null?.pickedAt ?? { w: 1920, h: 1009 }));
    assert.equal(pictureScale(item.iconTilePx, buffTilePx(null, { w: 1920, h: 1009 })), 1);
});

test("the built-in pictures were cut at the 1920x1009 tile", () => {
    assert.equal(BUILTIN_TILE_PX, buffTilePx(null, { w: 1920, h: 1009 }));
    assert.equal(pictureScale(BUILTIN_TILE_PX, buffTilePx(null, { w: 1920, h: 1009 })), 1);
});

test("a hand-picked tile scales item icons by it and built-in pictures by the preset", () => {
    const layout = { pickedAt: { w: 1920, h: 1009 }, spots: { BUFF_FIRST: { x: 97.07, y: 94, w: 2.79, h: 6 } } };
    const size = { w: 1920, h: 1009 };
    const [item] = withIconTiles([{ id: "old", icon: "png" }], buffTilePx(layout, layout.pickedAt));
    assert.equal(pictureScale(item.iconTilePx, pictureTilePx(layout, size, false)), 1);
    assert.equal(pictureScale(BUILTIN_TILE_PX, pictureTilePx(layout, size, true)), 1);
    assert.notEqual(pictureScale(BUILTIN_TILE_PX, pictureTilePx(layout, size, false)), 1);
});

test("a built-in picture uses the user tile where no preset exists", () => {
    const layout = { pickedAt: QHD, spots: { BUFF_FIRST: { x: 97, y: 94, w: 2.8, h: 6 } } };
    assert.equal(pictureTilePx(layout, QHD, true), buffTilePx(layout, QHD));
});

const { enterDecision, enterGameBlock, NEEDS_ENTER_GAME, resolveEnterGame } = await import("../services/automation/enterPixels.ts");

const FHD = { w: 1920, h: 1009 };
const SMALL = { w: 1600, h: 829 };
const pixels = pickedAt => ({ play: [{ at: { x: 50, y: 60 }, rgb: "#ffffff" }], inGame: [{ at: { x: 48, y: 90 }, rgb: "#000000" }], pickedAt });
const presetPixels = { play: [{ at: { x: 51, y: 61 }, rgb: "#eeeeee" }], inGame: [{ at: { x: 47, y: 91 }, rgb: "#111111" }] };
// Built-in presets with no enter pixels, so later presets never change these tests
const bare = PRESETS.filter(p => !(p.client.w === SMALL.w && p.client.h === SMALL.h)).map(({ enterGame, ...p }) => p);
const withSmall = [...bare, { name: "1600x900", client: SMALL, spots: P1920.spots, enterGame: presetPixels, measured: "test" }];

test("enter pixels picked at this size are the user's", () => {
    assert.equal(resolveEnterGame(pixels(FHD), FHD, bare)?.source, "user");
});

test("enter pixels from an old save with no size count as 1920x1009", () => {
    assert.equal(resolveEnterGame(pixels({ w: 0, h: 0 }), FHD, bare)?.source, "user");
});

test("enter pixels picked at another size with no preset there resolve to nothing", () => {
    assert.equal(resolveEnterGame(pixels(FHD), SMALL, bare), null);
});

test("a preset with enter pixels wins over user pixels picked at another size", () => {
    const user = pixels(FHD);
    const resolved = resolveEnterGame(user, SMALL, withSmall);
    assert.equal(resolved.source, "preset");
    assert.deepEqual(resolved.play, presetPixels.play);
    assert.deepEqual(resolved.pickedAt, SMALL);
    assert.deepEqual(user, pixels(FHD));
});

test("enter pixels picked at another size block the run, never check anyway", () => {
    assert.equal(enterGameBlock(pixels(FHD), SMALL, bare), NO_PRESET);
    assert.equal(enterGameBlock(pixels(FHD), FHD, bare), null);
    assert.equal(enterGameBlock(undefined, SMALL, withSmall), null);
});

test("with no enter pixels anywhere the run asks for them", () => {
    assert.equal(enterGameBlock(undefined, FHD, bare), NEEDS_ENTER_GAME);
    assert.equal(enterGameBlock(undefined, FHD, withSmall), NO_PRESET);
});

const playOnly = pickedAt => ({ ...pixels(pickedAt), inGame: [] });

test("Click Play blocks when both sets were picked at another size and no preset fits", () => {
    assert.deepEqual(enterDecision(pixels(FHD), SMALL, bare), { block: NO_PRESET });
});

test("Click Play blocks when only Play was picked at another size", () => {
    assert.deepEqual(enterDecision(playOnly(FHD), SMALL, bare), { block: NO_PRESET });
    assert.deepEqual(enterDecision(playOnly({ w: 0, h: 0 }), SMALL, bare), { block: NO_PRESET });
});

test("Click Play clicks blind with only Play picked at this size", () => {
    assert.equal(enterDecision(playOnly(FHD), FHD, bare), "blind");
});

test("Click Play clicks blind with nothing picked and no preset", () => {
    assert.equal(enterDecision(undefined, SMALL, bare), "blind");
});

test("Click Play uses the preset at this size", () => {
    assert.equal(enterDecision(undefined, SMALL, withSmall).set.source, "preset");
    assert.equal(enterDecision(playOnly(FHD), SMALL, withSmall).set.source, "preset");
});

const { setCustomPresets } = await import("../services/automation/presetRegistry.ts");
const { resolveEnterGame: resolveEnter } = await import("../services/automation/enterPixels.ts");

test("a custom preset for a size wins over the shipped one", () => {
    const shipped = presetFor({ w: 1366, h: 697 });
    setCustomPresets([{ ...shipped, name: "mine", spots: { ...shipped.spots, USE: { x: 1, y: 2 } } }]);
    assert.equal(presetFor({ w: 1366, h: 697 }).name, "mine");
    assert.deepEqual(resolveLayout(null, { w: 1366, h: 697 }).spots.USE, { x: 1, y: 2 });
    setCustomPresets([]);
    assert.equal(presetFor({ w: 1366, h: 697 }).name, "1366x768");
});

test("a custom preset fills a size with no shipped preset", () => {
    setCustomPresets([{ ...presetFor({ w: 1920, h: 1009 }), name: "qhd", client: { w: 3840, h: 2089 } }]);
    assert.equal(resolveLayout(null, { w: 3840, h: 2089 }).source, "preset");
    assert.ok(resolveEnter(undefined, { w: 3840, h: 2089 }));
    setCustomPresets([]);
    assert.equal(resolveLayout(null, { w: 3840, h: 2089 }).source, "none");
});

const { fitsWindow, isRobloxApp, windowDrift } = await import("../services/automation/presetRegistry.ts");

// The tester's case: set up at 2560x1369, the taskbar changed and the maximized window is now 2560x1377
const qhdMine = () => ({ ...presetFor({ w: 1920, h: 1009 }), name: "2560x1440", monitor: { w: 2560, h: 1440 }, client: { w: 2560, h: 1369 } });

test("the preset of the monitor still applies when the taskbar changed the window a little", () => {
    setCustomPresets([qhdMine()]);
    assert.equal(presetFor({ w: 2560, h: 1377 })?.name, "2560x1440");
    assert.equal(resolveLayout(null, { w: 2560, h: 1377 }).source, "preset");
    assert.ok(resolveEnter(undefined, { w: 2560, h: 1377 }));
    // A side taskbar takes the width instead
    assert.equal(presetFor({ w: 2500, h: 1440 })?.name, "2560x1440");
    setCustomPresets([]);
});

test("a window that is not maximized on that monitor gets no preset", () => {
    setCustomPresets([qhdMine()]);
    assert.equal(presetFor({ w: 2560, h: 1009 }), null);
    assert.equal(presetFor({ w: 1800, h: 1369 }), null);
    setCustomPresets([]);
});

test("the own preset wins over a built-in one that fits the window exactly", () => {
    const fhd = presetFor({ w: 1920, h: 1009 });
    setCustomPresets([{ ...fhd, name: "mine", client: { w: 1920, h: 1001 }, spots: { ...fhd.spots, USE: { x: 1, y: 2 } } }]);
    assert.equal(presetFor({ w: 1920, h: 1009 }).name, "mine");
    setCustomPresets([]);
});

test("windowDrift tells how the window differs from where the preset was set up", () => {
    assert.deepEqual(windowDrift(qhdMine(), { w: 2560, h: 1320 }), { w: 2560, h: 1369 });
    // Another taskbar height or the 125% scale: a few pixels, not worth a warning
    for (const h of [1370, 1377, 1351]) assert.equal(windowDrift(qhdMine(), { w: 2560, h }), null);
    assert.ok(fitsWindow(qhdMine(), { w: 2560, h: 1351 }));
    // Made while the Windows scale was read wrong: it fits no window of this monitor
    assert.ok(!fitsWindow({ ...qhdMine(), client: { w: 2048, h: 1081 } }, { w: 2560, h: 1369 }));
    // An old size, or a window that is not maximized, tells nothing
    assert.equal(windowDrift(qhdMine(), { w: 1920, h: 1009 }), null);
});

test("the Roblox app pages are told from a game by the missing title bar", () => {
    assert.ok(isRobloxApp(0, 0));
    assert.ok(!isRobloxApp(23, 0));
    assert.ok(!isRobloxApp(29, 0));
    assert.ok(isRobloxApp(-1440, -1440));
    assert.ok(!isRobloxApp(-1417, -1440));
});

test("each Windows scale of a 1440p monitor gets its own built-in preset", () => {
    assert.equal(presetFor({ w: 2560, h: 1369 }).name, "2560x1440");
    assert.equal(presetFor({ w: 2560, h: 1351 }).name, "2560x1440 125%");
});
