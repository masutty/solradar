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

const { createWebhookQueue, PRIORITY, refusedFile } = await import("../services/webhookQueue.ts");
const { createLiveCard } = await import("../services/automation/liveCard.ts");
const { cardBody, doneCard, failCard, nowText, playFailCard, runningCard } = await import("../services/automation/cards.ts");
const { insetFor } = await import("../services/automation/marks.ts");

const URL_A = "https://discord.com/api/webhooks/1/a?with_components=true";
const ok = (over = {}) => ({ ok: true, status: 200, ...over });
const settle = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };

// A clock that only moves when something sleeps
function rig(answers) {
    let t = 0;
    const sent = [];
    const slept = [];
    const queue = createWebhookQueue({
        now: () => t,
        sleep: async ms => { slept.push(ms); t += ms; },
        request: async req => { sent.push({ ...req, at: t }); const a = answers.shift() ?? ok(); return typeof a === "function" ? a() : a; },
    });
    return { queue, sent, slept };
}
const post = (body, url = URL_A) => ({ url, method: "POST", body });

test("a 429 waits the time Discord asks for, then sends again", async () => {
    const { queue, sent, slept } = rig([{ ok: false, status: 429, retryAfterMs: 1500 }, ok({ id: "9" })]);
    const res = await queue.send(post("x"), PRIORITY.event);
    assert.equal(res.id, "9");
    assert.deepEqual(slept, [1500]);
    assert.equal(sent.length, 2);
});

test("three refusals give up", async () => {
    const limited = { ok: false, status: 429, retryAfterMs: 10 };
    const { queue, sent } = rig([limited, limited, limited, limited]);
    await assert.rejects(queue.send(post("x"), PRIORITY.event), e => e.status === 429 && !refusedFile(e));
    assert.equal(sent.length, 3);
});

test("a very long wait is not waited for", async () => {
    const { queue, sent, slept } = rig([{ ok: false, status: 429, retryAfterMs: 3_600_000 }]);
    await assert.rejects(queue.send(post("x"), PRIORITY.event));
    assert.equal(sent.length, 1);
    assert.deepEqual(slept, []);
});

test("an empty bucket waits before the next message", async () => {
    const { queue, sent } = rig([ok({ remaining: 0, resetAfterMs: 2000 }), ok()]);
    await Promise.all([queue.send(post("a"), PRIORITY.event), queue.send(post("b"), PRIORITY.event)]);
    assert.equal(sent[1].at, 2000);
});

test("a purchase goes first, then a snipe, then the rest", async () => {
    let free;
    const { queue, sent } = rig([() => new Promise(r => { free = () => r(ok()); })]);
    const all = [queue.send(post("first"), PRIORITY.event), queue.send(post("event"), PRIORITY.event), queue.send(post("snipe"), PRIORITY.forward), queue.send(post("buy"), PRIORITY.purchase)];
    await settle();
    free();
    await Promise.all(all);
    assert.deepEqual(sent.map(s => s.body), ["first", "buy", "snipe", "event"]);
});

test("an edit in flight never holds a snipe", async () => {
    let free;
    const { queue, sent } = rig([() => new Promise(r => { free = () => r(ok()); })]);
    const edit = queue.send({ url: URL_A, method: "PATCH", messageId: "5", body: "e" }, PRIORITY.edit);
    await queue.send(post("snipe"), PRIORITY.forward);
    assert.deepEqual(sent.map(s => s.body), ["e", "snipe"]);
    free();
    await edit;
});

test("a limit on messages also holds the edits", async () => {
    let t = 0;
    const wake = [];
    const sent = [];
    const answers = [{ ok: false, status: 429, retryAfterMs: 2000 }];
    const queue = createWebhookQueue({ now: () => t, sleep: () => new Promise(r => wake.push(r)), request: async req => { sent.push(req.body); return answers.shift() ?? ok(); } });
    const message = queue.send(post("m"), PRIORITY.event);
    await settle();
    const edit = queue.send({ url: URL_A, method: "PATCH", messageId: "5", body: "e" }, PRIORITY.edit);
    await settle();
    assert.deepEqual(sent, ["m"]);
    t = 2000;
    wake.forEach(r => r());
    await Promise.all([message, edit]);
    assert.ok(sent.includes("e"));
});

test("a limit on edits never holds a snipe", async () => {
    const { queue, sent } = rig([ok({ remaining: 0, resetAfterMs: 5000 }), ok()]);
    await queue.send({ url: URL_A, method: "PATCH", messageId: "5", body: "e" }, PRIORITY.edit);
    await queue.send(post("snipe"), PRIORITY.forward);
    assert.equal(sent[1].at, 0);
});

test("a deleted thread does not kill the webhook", async () => {
    const { queue, sent } = rig([{ ok: false, status: 404, code: 10003 }, ok()]);
    await assert.rejects(queue.send(post("a"), PRIORITY.event));
    await queue.send(post("b"), PRIORITY.event);
    assert.equal(sent.length, 2);
});

test("a deleted webhook is not tried again, another one still is", async () => {
    const { queue, sent } = rig([{ ok: false, status: 404, code: 10015 }]);
    await assert.rejects(queue.send(post("a"), PRIORITY.event));
    await assert.rejects(queue.send(post("b"), PRIORITY.event));
    await queue.send(post("c", "https://discord.com/api/webhooks/2/b"), PRIORITY.event);
    assert.deepEqual(sent.map(s => s.body), ["a", "c"]);
});

test("a deleted message does not kill the webhook", async () => {
    const { queue } = rig([{ ok: false, status: 404, code: 10008 }, ok()]);
    await assert.rejects(queue.send({ url: URL_A, method: "PATCH", messageId: "5", body: "e" }, PRIORITY.edit));
    await queue.send(post("b"), PRIORITY.event);
});

test("only a refused file counts as one", () => {
    assert.ok(refusedFile(Object.assign(new Error(), { status: 413 })));
    assert.ok(refusedFile(Object.assign(new Error(), { status: 400 })));
    assert.ok(!refusedFile(Object.assign(new Error(), { status: 500 })));
});

// --- The live card ---

function cardRig(postAnswer = async () => "m1") {
    let t = 0;
    const timers = [];
    const calls = [];
    const card = createLiveCard({
        now: () => t,
        later: (fn, ms) => { const x = { fn, at: t + ms }; timers.push(x); return () => { x.fn = () => { }; }; },
        post: async s => { calls.push(["post", s, t]); return postAnswer(); },
        edit: async (id, s) => { calls.push(["edit", s, t]); },
    });
    const go = async ms => { t += ms; for (const x of timers.splice(0)) x.at <= t ? x.fn() : timers.push(x); await settle(); };
    return { card, calls, go };
}

test("many changes make one edit with the newest state", async () => {
    const { card, calls, go } = cardRig();
    card.update("start");
    await settle();
    for (let i = 1; i <= 40; i++) card.update(`potion ${i}`);
    await go(4999);
    assert.equal(calls.length, 1);
    await go(1);
    assert.deepEqual(calls.map(c => c.slice(0, 2)), [["post", "start"], ["edit", "potion 40"]]);
});

test("the last state is sent at once and nothing follows it", async () => {
    const { card, calls, go } = cardRig();
    card.update("start");
    await settle();
    card.update("middle");
    card.close("end");
    await settle();
    card.update("late");
    await go(60_000);
    assert.deepEqual(calls.map(c => c[1]), ["start", "end"]);
});

test("a close during the first post edits that message, not a second one", async () => {
    let free;
    const { card, calls } = cardRig(() => new Promise(r => { free = () => r("m1"); }));
    card.update("start");
    card.close("end");
    await settle();
    free();
    await settle();
    assert.deepEqual(calls.map(c => c.slice(0, 2)), [["post", "start"], ["edit", "end"]]);
});

test("a card that was never posted still posts its result", async () => {
    let n = 0;
    const { card, calls, go } = cardRig(async () => { if (n++ === 0) throw new Error("HTTP 500"); return "m1"; });
    card.update("start");
    await settle();
    card.update("middle");
    await go(60_000);
    card.close("end");
    await settle();
    assert.deepEqual(calls.map(c => c.slice(0, 2)), [["post", "start"], ["post", "end"]]);
});

test("a message the user deleted is not edited again", async () => {
    let t = 0;
    let edits = 0;
    const card = createLiveCard({ now: () => t, later: fn => { fn(); return () => { }; }, post: async () => "m1", edit: async () => { edits++; throw Object.assign(new Error(), { code: 10008 }); } });
    card.update("a");
    await settle();
    t = 6000;
    card.update("b");
    await settle();
    card.close("c");
    await settle();
    assert.equal(edits, 1);
});

test("the same state is not sent twice", async () => {
    const { card, calls, go } = cardRig();
    card.update("a");
    await settle();
    card.update("a");
    await go(60_000);
    assert.equal(calls.length, 1);
});

// --- Texts ---

const textOf = card => JSON.stringify(cardBody(card, false));
const run = { trigger: "Glitched", routine: "Glitch potions", play: "In the game after 14 s, 1 click", items: [{ name: "Haste Potion III", used: 2, total: 5 }, { name: "Lucky Potion", used: 1, total: null }], out: ["Haste Potion III"], tookMs: 182_000 };

test("a finished card says what ran out", () => {
    const s = textOf(doneCard({ ...run, reason: "every step is done", outcome: "finished" }));
    assert.match(s, /Glitch potions finished, an item ran out/);
    assert.match(s, /Haste Potion III \*\*2\/5\*\*, ran out/);
    assert.match(s, /Lucky Potion \*\*1\*\*/);
    assert.match(s, /3m 2s/);
});

test("coming back only closes the card", () => assert.match(textOf(doneCard({ ...run, reason: "you came back", outcome: "cameBack" })), /Glitch potions stopped, you came back/));

test("no text names the plugin or uses an em-dash", () => {
    const all = [runningCard({ ...run, now: "x" }), doneCard({ ...run, reason: "r", outcome: "failed" }), failCard({ trigger: "t", routine: "r", title: "x", why: "y", want: "a", got: "b" }), playFailCard({ trigger: "t", routine: "r", why: "y", clicks: 3, saw: "#000002", want: "#5f7dff" })].map(textOf).join();
    assert.doesNotMatch(all, /SolRadar|—/);
});

test("names cannot break the message or ping", () => {
    const body = cardBody(failCard({ trigger: "a*b", routine: "@everyone", title: "x", why: "y", got: "a`b" }), false);
    assert.match(JSON.stringify(body), /a\\\\\*b/);
    assert.deepEqual(body.allowed_mentions, { parse: [] });
    assert.doesNotMatch(JSON.stringify(body), /a`b/);
});

test("a failed Play with no routine does not talk about one", () => assert.doesNotMatch(textOf(playFailCard({ trigger: "t", why: "y", clicks: 0 })), /Routine|Clicked at/));

test("an edit with no picture removes the old one", () => {
    assert.deepEqual(cardBody(runningCard({ ...run, now: "x" }), false).attachments, []);
    assert.equal(cardBody(runningCard({ ...run, now: "x" }), true).attachments.length, 1);
});

test("small actions read as one line", () => {
    assert.equal(nowText("Haste Potion III: clickIfSeen"), "using Haste Potion III");
    assert.equal(nowText("Setup: waitText"), "opening the inventory");
    assert.equal(nowText("Step 2: waiting 5 s"), "waiting 5 s");
    assert.equal(nowText("Waiting for Lucky Potion to end"), "waiting for Lucky Potion to end");
});

// --- The zoom ---

test("the zoom sits away from the mark and inside the frame", () => {
    const size = { w: 1920, h: 1009 };
    for (const area of [{ x: 11.7, y: 92.7, w: 0, h: 0 }, { x: 97, y: 2, w: 3, h: 3 }, { x: 25.5, y: 57.4, w: 14.1, h: 1.9 }, { x: 0, y: 0, w: 100, h: 100 }]) {
        const { from, to } = insetFor(area, size);
        assert.ok(from.x >= 0 && from.y >= 0 && from.x + from.w <= size.w + 0.01 && from.y + from.h <= size.h + 0.01);
        assert.ok(to.x >= 0 && to.y >= 0 && to.x + to.w <= size.w && to.y + to.h <= size.h);
    }
    const { to } = insetFor({ x: 11.7, y: 92.7, w: 0, h: 0 }, size);
    assert.ok(to.x > size.w / 2 && to.y < size.h / 2);
});

test("a debug line keeps no link, ticket or user folder", async () => {
    const { cleanLine } = await import("../services/automation/reportText.ts");
    const line = cleanLine('Roblox 12 was already open (command line: "C:\\Users\\bob\\x.exe" roblox-player:1+gameinfo:SECRET), see https://discord.com/api/webhooks/1/tok and roblox://placeId=1&linkCode=99');
    for (const bad of ["bob", "SECRET", "tok", "linkCode=99"]) assert.ok(!line.includes(bad), line);
    assert.match(line, /^Roblox 12 was already open/);
    assert.ok(!cleanLine('(command line: "C:\\a.exe" roblox-player:1+gameinfo:SEC').includes("SEC"));
});
