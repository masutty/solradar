/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import assert from "node:assert/strict";
import { test } from "node:test";

// @ts-expect-error node runs this file as it is, so the import needs its extension
import { gameStateOf, playMove } from "../services/automation/gameLog.ts";

const at = (text: string) => `2026-01-01T00:00:00.000Z,1.0,aa,6,Info ${text}`;
const JOIN = at("[FLog::Output] ! Joining game 'x' place 1 at 10.0.0.1");
const LEFT = at("[FLog::Network] Client:Disconnect");
const rpc = (state: string) => at(`[FLog::CreatorOutput] [BloxstrapRPC] ${JSON.stringify({ command: "SetRichPresence", data: { state, largeImage: { hoverText: "NORMAL" } } })}`);
const MENU = rpc("In Main Menu");
const NONE = rpc("Equipped _None_");
const AURA = rpc('Equipped "Some Aura"');

test("the log tells the menu from the game", () => {
    assert.equal(gameStateOf([JOIN]), "loading");
    assert.equal(gameStateOf([JOIN, MENU]), "menu");
    assert.equal(gameStateOf([JOIN, MENU, NONE]), "unsure");
    assert.equal(gameStateOf([JOIN, MENU, NONE, AURA]), "game");
});

test("an aura swap in the game does not leave the game", () => {
    assert.equal(gameStateOf([JOIN, MENU, AURA, NONE]), "game");
    assert.equal(gameStateOf([JOIN, MENU, AURA, MENU]), "menu");
});

test("lines of the server before the last join do not count", () => {
    assert.equal(gameStateOf([JOIN, MENU, AURA, LEFT, JOIN]), "loading");
    assert.equal(gameStateOf([JOIN, MENU, AURA, JOIN, MENU]), "menu");
});

test("a lost connection is told, and a log with nothing in it says nothing", () => {
    assert.equal(gameStateOf([JOIN, MENU, AURA, LEFT]), "left");
    assert.equal(gameStateOf([]), null);
    // The join can be too far back to be read
    assert.equal(gameStateOf([AURA]), "game");
});

test("a line that is not whole, or not about the aura, changes nothing", () => {
    assert.equal(gameStateOf([JOIN, MENU, AURA.slice(0, -12)]), "menu");
    assert.equal(gameStateOf([JOIN, MENU, at('[BloxstrapRPC] {"command":"SetRichPresence","data":{}}')]), "menu");
    assert.equal(gameStateOf([JOIN, MENU, rpc("Equipped something new")]), "menu");
});

const look = { log: null, logForMs: 0, waitedMs: 0, sinceClickMs: Infinity, visible: true, seesGame: false, seesPlay: false, playSeen: false, menuClicks: 0, blindClicks: 0 } as const;

test("the game ends Play, from the log or from the screen", () => {
    assert.equal(playMove({ ...look, log: "game", visible: false }), "inGame");
    assert.equal(playMove({ ...look, log: "game", logForMs: 1_000, seesPlay: true }), "wait");
    assert.equal(playMove({ ...look, log: "game", logForMs: 4_000 }), "inGame");
    assert.equal(playMove({ ...look, seesGame: true, seesPlay: true }), "inGame");
    assert.equal(playMove({ ...look, log: "menu", seesGame: true }), "inGame");
});

test("nothing is clicked on a covered window", () => {
    assert.equal(playMove({ ...look, log: "menu", logForMs: 30_000, visible: false }), "wait");
    assert.equal(playMove({ ...look, waitedMs: 30_000, visible: false }), "wait");
});

test("Play that shows is clicked, with time between clicks", () => {
    assert.equal(playMove({ ...look, seesPlay: true }), "click");
    assert.equal(playMove({ ...look, log: "menu", seesPlay: true }), "click");
    assert.equal(playMove({ ...look, seesPlay: true, sinceClickMs: 500 }), "wait");
});

test("on the menu with Play not recognized, its spot is clicked every 8 seconds, 5 times at most", () => {
    const menu = { ...look, log: "menu" } as const;
    assert.equal(playMove({ ...menu, logForMs: 1_000 }), "wait");
    assert.equal(playMove({ ...menu, logForMs: 3_000 }), "menuClick");
    assert.equal(playMove({ ...menu, logForMs: 9_000, sinceClickMs: 5_000, menuClicks: 1 }), "wait");
    assert.equal(playMove({ ...menu, logForMs: 12_000, sinceClickMs: 8_000, menuClicks: 1 }), "menuClick");
    assert.equal(playMove({ ...menu, logForMs: 50_000, menuClicks: 5 }), "wait");
});

test("blind clicks need a silent log, or a load that never ends", () => {
    assert.equal(playMove({ ...look, waitedMs: 24_000 }), "wait");
    assert.equal(playMove({ ...look, waitedMs: 25_000 }), "blindClick");
    assert.equal(playMove({ ...look, waitedMs: 25_000, playSeen: true }), "wait");
    assert.equal(playMove({ ...look, waitedMs: 30_000, sinceClickMs: 1_000, blindClicks: 1 }), "wait");
    assert.equal(playMove({ ...look, waitedMs: 40_000, blindClicks: 3 }), "wait");
    assert.equal(playMove({ ...look, log: "loading", waitedMs: 30_000 }), "wait");
    assert.equal(playMove({ ...look, log: "loading", waitedMs: 90_000 }), "blindClick");
    assert.equal(playMove({ ...look, log: "unsure", waitedMs: 40_000 }), "wait");
});

test("it gives up after a minute, but waits 3 minutes for a slow load", () => {
    assert.equal(playMove({ ...look, waitedMs: 60_000 }), "giveUp");
    assert.equal(playMove({ ...look, log: "loading", waitedMs: 150_000, blindClicks: 3 }), "wait");
    assert.equal(playMove({ ...look, log: "loading", waitedMs: 180_000 }), "giveUp");
    // A minute from when the menu came up, not from the start
    assert.equal(playMove({ ...look, log: "menu", waitedMs: 130_000, logForMs: 59_000, menuClicks: 5 }), "wait");
    assert.equal(playMove({ ...look, log: "menu", waitedMs: 130_000, logForMs: 60_000, menuClicks: 5 }), "giveUp");
});

test("a lost connection ends it once the log keeps saying so", () => {
    assert.equal(playMove({ ...look, log: "left", logForMs: 1_000 }), "wait");
    assert.equal(playMove({ ...look, log: "left", logForMs: 5_000 }), "left");
});
