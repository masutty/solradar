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

const { estimatePart, REF_PARTS } = await import("../services/automation/guide/estimate.ts");

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b}`);

test("estimatePart at 1920x1009 returns the reference box in percent", () => {
    const a = estimatePart("INV_WIN", { w: 1920, h: 1009 });
    near(a.x, 25, 0.01, "x"); near(a.y, 27.95, 0.01, "y"); near(a.w, 50, 0.01, "w"); near(a.h, 48.17, 0.01, "h");
    for (const key of Object.keys(REF_PARTS)) {
        const b = estimatePart(key, { w: 1920, h: 1009 }), r = REF_PARTS[key].box;
        near(b.x, r.x / 19.2, 0.01, key); near(b.h, r.h / 10.09, 0.01, key);
    }
});

test("INV_WIN at 1366x697 is close to the frame measured on the shot", () => {
    const a = estimatePart("INV_WIN", { w: 1366, h: 697 });
    near(a.x, 24.89, 0.3, "x"); near(a.y, 27.26, 0.3, "y"); near(a.w, 50.22, 0.3, "w"); near(a.h, 49.8, 0.3, "h");
});

const { colorSeeds, derivePoints, PART_POINTS } = await import("../services/automation/guide/derive.ts");
const { PRESETS } = await import("../services/automation/presets.ts");
const { LAYOUT_KEYS } = await import("../services/automation/layout.ts");

const refParts = size => Object.fromEntries(Object.keys(REF_PARTS).map(k => [k, estimatePart(k, size)]));
const center = p => "w" in p ? { x: p.x + p.w / 2, y: p.y + p.h / 2 } : p;

test("derive at 1920 matches the shipped preset", () => {
    const p = PRESETS.find(x => x.name === "1920x1080");
    const d = derivePoints(refParts(p.client));
    assert.deepEqual(Object.keys(d).sort(), [...LAYOUT_KEYS].sort());
    for (const k of LAYOUT_KEYS) {
        // The player made this box a little bigger than the reference
        if (k === "BUFF_BAR" || k === "SELECTED_INFO") continue;
        const tol = k === "AMOUNT_CLICK" ? 0.15 : 0.05;
        for (const f of ["x", "y", "w", "h"]) if (f in p.spots[k]) near(d[k][f], p.spots[k][f], tol, `${k}.${f}`);
    }
});

test("derive from estimated parts is close at every shipped size", () => {
    for (const p of PRESETS) {
        const size = { ...p.client, scale: p.scale }, parts = refParts(size);
        const d = derivePoints(parts, { size, parts });
        for (const k of LAYOUT_KEYS) {
            if (k === "BUFF_BAR") continue;
            const a = center(d[k]), b = center(p.spots[k]);
            const px = Math.hypot((a.x - b.x) * p.client.w / 100, (a.y - b.y) * p.client.h / 100);
            // The confirmed ones were set by hand, so a click may sit off the middle of its button
            assert.ok(px <= (p.confirmed ? 16 : 7), `${p.name} ${k}: ${px.toFixed(1)} px`);
        }
    }
});

test("BUFF_BAR starts at Auto roll and ends at the edge", () => {
    const d = derivePoints(refParts({ w: 1366, h: 697 }));
    near(d.BUFF_BAR.x + d.BUFF_BAR.w, 100, 0.001, "end");
    near(d.BUFF_BAR.x, d.AUTO_ROLL_AREA.x, 0.001, "start");
});

test("every layout point comes from one part, and color seeds sit inside their parts", () => {
    const all = Object.values(PART_POINTS).flat();
    for (const k of LAYOUT_KEYS) if (!["AMOUNT_CLICK", "BUFF_BAR"].includes(k)) assert.equal(all.filter(x => x === k).length, 1, k);
    const parts = refParts({ w: 1920, h: 1009 });
    const seeds = colorSeeds(parts);
    near(seeds.inGame[0].x, 2.24, 0.02, "potion x"); near(seeds.inGame[1].y, 91.28, 0.02, "roll l y");
    near(seeds.play[0].x, 11.72, 0.02, "play x");
});

const { falseMatches, findSteadyPixel, PLAY_TEXT, WHITE } = await import("../services/automation/guide/pixels.ts");

function frame(w, h, fill = [40, 40, 40]) {
    const rgba = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) rgba.set([...fill, 255], i * 4);
    return { w, h, rgba };
}
const paint = (f, x0, y0, x1, y1, c) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) f.rgba.set([...c, 255], (y * f.w + x) * 4); };
const whole = { x: 0, y: 0, w: 100, h: 100 };

test("finds a pixel inside a 5 px white bar, not its edge", () => {
    const f = frame(100, 100);
    paint(f, 20, 10, 25, 90, [255, 255, 255]);
    const p = findSteadyPixel(f, { x: 18, y: 50 }, whole, WHITE);
    assert.ok(p);
    const x = Math.round(p.at.x * f.w / 100);
    assert.ok(x >= 21 && x <= 23, String(x));
    assert.equal(p.rgb, "#ffffff");
});

test("null when nothing is steady", () => {
    const f = frame(60, 60);
    for (let i = 0; i < 60 * 60; i++) { const v = (i * 7919) % 2 ? 255 : 0; f.rgba.set([v, v, v, 255], i * 4); }
    assert.equal(findSteadyPixel(f, { x: 50, y: 50 }, whole, WHITE), null);
});

test("stays inside within", () => {
    const f = frame(100, 100);
    paint(f, 70, 70, 80, 80, [255, 255, 255]);
    assert.equal(findSteadyPixel(f, { x: 20, y: 20 }, { x: 0, y: 0, w: 50, h: 50 }, WHITE), null);
    assert.ok(findSteadyPixel(f, { x: 20, y: 20 }, whole, WHITE));
});

test("falseMatches flags a play set that matches the game frame", () => {
    const menu = frame(100, 100), game = frame(100, 100);
    paint(menu, 10, 10, 20, 20, [130, 255, 149]);
    paint(game, 10, 10, 20, 20, [130, 255, 149]);
    const play = [{ at: { x: 15, y: 15 }, rgb: "#82ff95" }];
    const inGame = [{ at: { x: 50, y: 50 }, rgb: "#ffffff" }];
    paint(game, 45, 45, 55, 55, [255, 255, 255]);
    const problems = falseMatches({ play, inGame }, { menu, inGame: game });
    assert.equal(problems.length, 1);
    assert.match(problems[0], /game/i);
    assert.ok(PLAY_TEXT(130, 255, 149) && PLAY_TEXT(95, 125, 255) && !PLAY_TEXT(240, 240, 240) && !WHITE(200, 255, 255));
});

const { finalPoints } = await import("../services/automation/guide/derive.ts");
const { SCREENS, KEEP_MAXIMIZED, BAR_NOTE, POINT_LABELS, PART_TEXT } = await import("../services/automation/guide/tourSteps.ts");

test("the tour covers every layout point, with the warnings of the spec", () => {
    const checked = SCREENS.flatMap(s => s.checks);
    for (const k of checked) assert.ok(LAYOUT_KEYS.includes(k), k);
    assert.deepEqual([...new Set(checked)].sort(), [...LAYOUT_KEYS].sort());
    for (const k of LAYOUT_KEYS) assert.ok(POINT_LABELS[k], k);
    const parts = SCREENS.flatMap(s => s.parts);
    assert.deepEqual([...parts].sort(), Object.keys(REF_PARTS).sort());
    for (const p of parts) assert.ok(PART_TEXT[p].title && PART_TEXT[p].hint);
    const text = SCREENS.flatMap(s => s.warnings).join(" ") + " " + BAR_NOTE;
    assert.match(text, /at least 8 buffs/);
    assert.match(text, /top/);
    assert.match(BAR_NOTE, /much wider/);
    assert.match(KEEP_MAXIMIZED, /maximized and not full screen/);
    assert.ok(!/SolRadar|\u2014/.test(JSON.stringify(SCREENS.map(s => ({ ...s, detect: 0 }))) + text));
});

test("the detect areas sit inside the window at every shipped size", () => {
    for (const p of PRESETS) {
        const parts = refParts(p.client);
        const pts = derivePoints(parts);
        for (const s of SCREENS) {
            const { area, word } = s.detect(parts, pts);
            assert.ok(word && area.w > 0 && area.h > 0 && area.x >= 0 && area.y >= 0 && area.x + area.w <= 100.01 && area.y + area.h <= 100.01, `${p.name} ${s.state}`);
        }
    }
});

test("finalPoints keeps moved points, and the amount click and the bar follow them", () => {
    const parts = refParts({ w: 1920, h: 1009 });
    const f = finalPoints(parts, { AMOUNT_AREA: { x: 10, y: 10, w: 4, h: 2 }, AUTO_ROLL_AREA: { x: 30, y: 89, w: 7, h: 3 } });
    assert.deepEqual(f.AMOUNT_CLICK, { x: 12, y: 11 });
    assert.equal(f.BUFF_BAR.x, 30);
    assert.equal(f.BUFF_BAR.w, 70);
    const g = finalPoints(parts, { AMOUNT_CLICK: { x: 1, y: 1 } });
    assert.deepEqual(g.AMOUNT_CLICK, { x: 1, y: 1 });
});

test("estimated points cover every key at any size", async () => {
    const { estimatedPoints } = await import("../services/automation/guide/derive.ts");
    const pts = estimatedPoints({ w: 1366, h: 697 });
    assert.deepEqual(Object.keys(pts).sort(), [...LAYOUT_KEYS].sort());
});

test("Use counts with its usual misreads, and other words do not", () => {
    const parts = refParts({ w: 1920, h: 1009 });
    const { match } = SCREENS.find(s => s.state === "inventory").detect(parts, derivePoints(parts));
    for (const t of ["1 Use", "USE", "LJse", "Lise"]) assert.ok(match.test(t), t);
    for (const t of ["", "1", "Used", "Because", "Gears"]) assert.ok(!match.test(t), t);
});

test("the X of the Daily Rewards window is where the screenshots show it", async () => {
    const { dailyWindow, isDailyTitle } = await import("../services/automation/daily.ts");
    const { title, close } = dailyWindow({ w: 2560, h: 1369 });
    near(close.x / 100 * 2560, 1890.5, 2, "x"); near(close.y / 100 * 1369, 492, 2, "y");
    assert.ok(title.x / 100 * 2560 < 1169 && (title.x + title.w) / 100 * 2560 > 1392);
    assert.ok(isDailyTitle(["", "noily Rewords"]));
    assert.ok(!isDailyTitle(["", "Potion", "Inventory"]));
});

// Pixels measured on a 2560x1369 screenshot of the game
test("the estimate fits a 1440p window", () => {
    const size = { w: 2560, h: 1369 };
    const px = a => ({ x: a.x / 100 * size.w, y: a.y / 100 * size.h, r: (a.x + a.w) / 100 * size.w, b: (a.y + a.h) / 100 * size.h });
    const inv = px(estimatePart("INV_BTN", size));
    near(inv.x, 9, 2, "left"); near(inv.r, 74.5, 2, "right"); near(inv.y, 616, 2, "top"); near(inv.b, 682, 2, "bottom");
    const parts = Object.fromEntries(Object.keys(REF_PARTS).map(k => [k, estimatePart(k, size)]));
    const info = px(derivePoints(parts, { size, parts }).SELECTED_INFO);
    // The first line of the description is at 784 to 796, the second starts at 800
    assert.ok(info.y <= 784 && info.b >= 796 && info.b <= 801, JSON.stringify(info));
});

test("a Roll box a little too big does not throw Auto roll off", () => {
    const size = { w: 2560, h: 1369 };
    const parts = Object.fromEntries(Object.keys(REF_PARTS).map(k => [k, estimatePart(k, size)]));
    const at = { size, parts };
    const right = derivePoints(parts, at).AUTO_ROLL_AREA;
    const r = parts.ROLL_BTN, g = 0.3;
    const loose = derivePoints({ ...parts, ROLL_BTN: { x: r.x - g, y: r.y - g, w: r.w + 2 * g, h: r.h + 2 * g } }, at).AUTO_ROLL_AREA;
    for (const k of ["x", "y", "w", "h"]) near(loose[k], right[k], 0.02, k);
});

test("every built-in preset clicks inside the inventory button", () => {
    for (const p of PRESETS) {
        const b = estimatePart("INV_BTN", { ...p.client, scale: p.scale }), at = p.spots.INVENTORY_BUTTON;
        assert.ok(at.x > b.x && at.x < b.x + b.w && at.y > b.y && at.y < b.y + b.h, p.name);
    }
});

// Pixels measured on a 2560x1351 screenshot, the same monitor at 125%
test("the estimate follows the Windows scale", () => {
    const size = { w: 2560, h: 1351, scale: 125 };
    const px = a => ({ x: a.x / 100 * size.w, y: a.y / 100 * size.h, r: (a.x + a.w) / 100 * size.w, b: (a.y + a.h) / 100 * size.h });
    const parts = Object.fromEntries(Object.keys(REF_PARTS).map(k => [k, estimatePart(k, size)]));
    const pts = derivePoints(parts, { size, parts });
    const roll = px(parts.ROLL_BTN), auto = px(pts.AUTO_ROLL_AREA), inv = px(parts.INV_BTN), info = px(pts.SELECTED_INFO);
    near(roll.x, 1149, 2, "roll left"); near(roll.r, 1411, 2, "roll right"); near(roll.y, 1208, 2, "roll top");
    near(auto.x, 931, 3, "auto left"); near(auto.r, 1105, 3, "auto right");
    near(inv.x, 12, 2, "inventory left"); near(inv.r, 77.5, 2, "inventory right");
    // The first line of the description is at 776 to 792, the second starts at 797
    assert.ok(info.y <= 776 && info.b >= 792 && info.b <= 797, JSON.stringify(info));
});
