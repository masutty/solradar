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
