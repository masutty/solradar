// @ts-nocheck
// Run by `node --test`. The modules import each other without an extension, so a small hook adds .ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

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
        if (k === "BUFF_BAR") continue;
        const tol = k === "AMOUNT_CLICK" ? 0.15 : 0.05;
        for (const f of ["x", "y", "w", "h"]) if (f in p.spots[k]) near(d[k][f], p.spots[k][f], tol, `${k}.${f}`);
    }
});

test("derive from estimated parts is close at every shipped size", () => {
    for (const p of PRESETS) {
        const d = derivePoints(refParts(p.client));
        for (const k of LAYOUT_KEYS) {
            if (k === "BUFF_BAR") continue;
            const a = center(d[k]), b = center(p.spots[k]);
            const px = Math.hypot((a.x - b.x) * p.client.w / 100, (a.y - b.y) * p.client.h / 100);
            assert.ok(px <= 7, `${p.name} ${k}: ${px.toFixed(1)} px`);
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

const { BLACK, falseMatches, findSteadyPixel, PLAY_GREEN, WHITE } = await import("../services/automation/guide/pixels.ts");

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
    assert.ok(PLAY_GREEN(130, 255, 149) && BLACK(0, 0, 0) && !WHITE(200, 255, 255));
});
