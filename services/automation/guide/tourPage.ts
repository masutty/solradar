/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// The guided setup page inside the overlay window. `tourPage` is turned into text and runs in that window,
// so it must not use anything from outside its own body. Text goes in with textContent only.

export type TourRect = { x: number; y: number; w: number; h: number; };
export type TourPoint = { key: string; label: string; x: number; y: number; w?: number; h?: number; };
/** What the waiting card read last: where, for which word, the text (null when Roblox was covered) and the reads in a row that had the word. */
export type TourRead = { area: TourRect; word: string; text: string | null; hits: number; need: number; };
type Common = { screen: string; progress: string; canBack: boolean; };

export type TourStep = Common & (
    | { kind: "wait"; title: string; body: string | null; jobs: { text: string; done: boolean; }[] | null; waitText: string | null; canSkip: boolean; forMe?: string | null; warnings: string[]; alert?: string | null; }
    | { kind: "part"; frame: string; title: string; hint: string; example?: string | null; box: TourRect; preview: { label: string; fx: number; fy: number; fw?: number; fh?: number; }[]; }
    | { kind: "check"; frame: string; question: string; hint?: string | null; example?: string | null; points: TourPoint[]; truth: Record<string, TourRect | { x: number; y: number; }> | null; guide: { x: number; note: string; } | null; avoid: TourRect | null; }
    | { kind: "end"; title: string; body: string; name: string; warnings: string[]; problems: string[]; }
);

export type TourAction =
    | { action: "yes"; box?: TourRect; moved?: Record<string, { x: number; y: number; w?: number; h?: number; }>; }
    | { action: "save"; name: string; }
    | { action: "back"; }
    | { action: "stop"; }
    | { action: "screen-right"; }
    | { action: "forMe"; }
    | { action: "superseded"; };

export function tourPage(): void {
    const w = window as any;
    const F = "\"gg sans\",\"Noto Sans\",\"Segoe UI\",system-ui,sans-serif";
    let done: ((a: any) => void) | null = null;
    let cleanup: (() => void) | null = null;
    let card: HTMLElement | null = null;
    let inset: { top: number; left: number; bottom: number; right: number; } | null = null;
    // The waiting card shows what the setup reads: a line in its waiting note and a box on the game
    // On the main menu the box can be dragged or resized on the game, and the next read uses it
    let reading: { line: HTMLElement; layer: HTMLElement; box: boolean; area: TourRect | null; draw: (() => void) | null; } | null = null;

    const mk = (tag: string, css?: string, text?: string) => {
        const e = document.createElement(tag);
        if (css) e.style.cssText = css;
        if (text !== undefined) e.textContent = text;
        return e;
    };
    const r2 = (n: number) => Math.round(n * 100) / 100;
    const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
    const btn = (label: string, kind: "primary" | "plain" | "danger", fn: () => void) => {
        const b = mk("button", "border:0;border-radius:6px;padding:6px 12px;min-height:32px;cursor:pointer;font:600 13px " + F + ";"
            + (kind === "primary" ? "background:#5865f2;color:#fff" : kind === "danger" ? "background:#2b2d31;color:#f87171" : "background:#2b2d31;color:#dbdee1"), label) as HTMLButtonElement;
        b.onclick = e => { e.stopPropagation(); fn(); };
        return b;
    };
    const root = () => {
        let r = document.getElementById("t");
        if (!r) {
            r = mk("div", "position:absolute;inset:0");
            r.id = "t";
            document.body.append(r);
        }
        return r;
    };

    function finish(a: any) {
        const f = done;
        done = null;
        cleanup?.();
        cleanup = null;
        card = null;
        reading = null;
        // The step stays drawn until the next one replaces it, so the screen does not flash between steps
        if (a.action === "stop") root().replaceChildren();
        f?.(a);
    }

    // The balloon: a dark card with a header, text and buttons
    function balloon(_step: any, title: string, lines: (string | HTMLElement)[], buttons: HTMLElement[], size = 16) {
        const b = mk("div", "position:absolute;width:340px;max-width:44vw;background:#1e1f22;color:#dbdee1;border-radius:10px;padding:" + (tight() ? 10 : 14) + "px;display:flex;flex-direction:column;gap:" + (tight() ? 6 : 10) + "px;box-shadow:0 0 0 1px rgba(255,255,255,.12),0 8px 24px rgba(0,0,0,.55);z-index:20;font:500 13px " + F);
        b.append(mk("span", "font:700 " + size + "px " + F + ";line-height:1.25;color:#f2f3f5;text-wrap:balance", title));
        for (const l of lines) b.append(typeof l === "string" ? mk("span", "line-height:1.4;text-wrap:pretty", l) : l);
        const row = mk("div", "display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap;margin-top:2px");
        row.append(...buttons);
        b.append(row);
        return b;
    }
    // A short window gets tighter cards, so the tallest one still fits above the middle without a scroll bar
    const tight = () => innerHeight < 760;
    // The plugin's Note boxes: Discord's warning and danger colors on a faint fill with a faint border
    const note = (t: string, rgb: string, color: string) => mk("span", "display:block;font:500 12px " + F + ";line-height:1.5;padding:" + (tight() ? "4px 10px" : "8px 12px") + ";border-radius:6px;color:" + color + ";background:rgb(" + rgb + " / 10%);border:1px solid rgb(" + rgb + " / 25%);text-wrap:pretty", t);
    const warn = (t: string) => note(t, "240 177 50", "#f0b232");
    const danger = (t: string) => note(t, "242 63 66", "#fa777c");
    // Discord's info blue with a spinner for what runs or is awaited, green with a check for a job done in this card
    const info = (t: string, under?: HTMLElement) => {
        const n = note("", "0 168 252", "#00a8fc");
        n.style.cssText += ";display:flex;align-items:center;gap:10px;font-weight:600;font-size:13px";
        const text = mk("span", "display:flex;flex-direction:column;gap:2px;min-width:0", t);
        if (under) { text.textContent = ""; text.append(mk("span", "", t), under); }
        n.append(mk("span", "width:14px;height:14px;flex:none;box-sizing:border-box;border-radius:50%;border:2px solid rgb(0 168 252 / 30%);border-top-color:#00a8fc;animation:spin .8s linear infinite"), text);
        return n;
    };
    const ok = (t: string) => {
        const n = note("", "87 242 135", "#57f287");
        n.style.cssText += ";display:flex;align-items:center;gap:10px;font-weight:600;font-size:13px";
        const tick = mk("span", "width:14px;flex:none;text-align:center;font-weight:800", "✓");
        n.append(tick, mk("span", "", t));
        return n;
    };
    const backBtn = (step: any) => step.canBack ? [btn("Back", "plain", () => finish({ action: "back" }))] : [];
    const stopBtn = () => btn("Stop", "danger", () => finish({ action: "stop" }));

    // Places the balloon beside a box in percent, so it covers none of it, and keeps it inside the window
    function place(b: HTMLElement, avoid: { x: number; y: number; w: number; h: number; } | null, aim?: { x: number; y: number; w: number; h: number; }) {
        b.querySelector("[data-caret]")?.remove();
        root().append(b);
        const W = innerWidth, H = innerHeight, r = b.getBoundingClientRect(), m = 16;
        // Room hidden by the taskbar or off the screen does not count
        const io = inset ?? { top: 0, left: 0, bottom: 0, right: 0 };
        const minX = 8 + io.left, minY = 8 + io.top, maxX = W - r.width - 8 - io.right, maxY = H - r.height - 8 - io.bottom;
        if (!avoid) { b.style.left = clamp((W - r.width) / 2, minX, maxX) + "px"; b.style.top = clamp(H * 0.12, minY, maxY) + "px"; return; }
        const ax = avoid.x / 100 * W, ay = avoid.y / 100 * H, aw = avoid.w / 100 * W, ah = avoid.h / 100 * H;
        // A small target: right above it, or right below, with a caret pointing at it. A big one (a window) keeps the card beside it.
        if (aim && aw < W * 0.4 && ah < H * 0.3) {
            const mid = (aim.x + aim.w / 2) / 100 * W;
            const x = clamp(mid - r.width / 2, minX, maxX);
            const above = ay - 14 - r.height, below = ay + ah + 14;
            const side = above >= minY ? "bottom" : below <= maxY ? "top" : null;
            if (side) {
                b.style.left = x + "px";
                b.style.top = (side === "bottom" ? above : below) + "px";
                const caret = mk("div", "position:absolute;width:12px;height:12px;background:#1e1f22;transform:rotate(45deg);" + side + ":-6px;left:" + clamp(mid - x - 6, 14, r.width - 26) + "px;box-shadow:" + (side === "bottom" ? "1px 1px 0" : "-1px -1px 0") + " rgba(255,255,255,.12)");
                caret.dataset.caret = "";
                b.append(caret);
                return;
            }
        }
        const spots = [
            [ax + aw + m, ay + ah / 2 - r.height / 2], [ax - m - r.width, ay + ah / 2 - r.height / 2],
            [ax + aw / 2 - r.width / 2, ay - m - r.height], [ax + aw / 2 - r.width / 2, ay + ah + m],
        ];
        // Each side, pushed inside the window. The first that still leaves the box free wins, so a box in a corner keeps the card beside it
        const inside = spots.map(([x, y]) => [clamp(x, minX, maxX), clamp(y, minY, maxY)]);
        const free = (x: number, y: number) => x + r.width <= ax - 4 || x >= ax + aw + 4 || y + r.height <= ay - 4 || y >= ay + ah + 4;
        const [x, y] = inside.find(([x, y]) => free(x, y)) ?? inside[0];
        b.style.left = x + "px";
        b.style.top = y + "px";
    }

    // Labels that would leave the window flip inside it: a mark's label to its left, a box's label to its right edge or below it
    function fitLabels(layer: HTMLElement) {
        for (const el of layer.querySelectorAll<HTMLElement>("span")) {
            const r = el.getBoundingClientRect();
            if (r.right > innerWidth - 4) el.style.transform = el.style.left.startsWith("calc") ? "translateX(" + -(r.width + 26) + "px)" : "translateX(" + -(r.right - innerWidth + 6) + "px)";
            if (r.top < 2 && !el.style.left.startsWith("calc")) { el.style.bottom = "auto"; el.style.top = "100%"; el.style.marginTop = "3px"; }
        }
    }

    // The same picture is kept decoded from step to step, and nothing black shows while it decodes: the game under it looks the same
    let shown: { frame: string; img: HTMLImageElement; } | null = null;
    function frameLayer(frame: string) {
        const f = mk("div", "position:absolute;inset:0");
        if (shown?.frame !== frame) {
            const img = mk("img", "position:absolute;inset:0;width:100%;height:100%;user-select:none;pointer-events:none") as HTMLImageElement;
            img.src = "data:image/png;base64," + frame;
            shown = { frame, img };
        }
        f.append(shown.img, mk("div", "position:absolute;inset:0;background:rgba(0,0,0,.25)"));
        root().append(f);
        return f;
    }

    // Drag a box in percent, or pull one of its corners. Returns a stop function.
    function dragger(onMove: (dx: number, dy: number, kind: string) => void) {
        let start: { x: number; y: number; kind: string; } | null = null;
        const mv = (e: PointerEvent) => {
            if (!start) return;
            onMove((e.clientX - start.x) / innerWidth * 100, (e.clientY - start.y) / innerHeight * 100, start.kind);
            start = { ...start, x: e.clientX, y: e.clientY };
        };
        const up = () => { start = null; };
        addEventListener("pointermove", mv);
        addEventListener("pointerup", up);
        return {
            grab: (kind: string) => (e: PointerEvent) => { e.preventDefault(); e.stopPropagation(); start = { x: e.clientX, y: e.clientY, kind }; },
            stop: () => { removeEventListener("pointermove", mv); removeEventListener("pointerup", up); },
        };
    }

    function moveBox(b: any, dx: number, dy: number, kind: string) {
        const min = 0.3;
        if (kind === "move") { b.x = clamp(b.x + dx, 0, 100 - b.w); b.y = clamp(b.y + dy, 0, 100 - b.h); return; }
        if (kind.includes("l")) { const x = clamp(b.x + dx, 0, b.x + b.w - min); b.w += b.x - x; b.x = x; }
        if (kind.includes("r")) b.w = clamp(b.w + dx, min, 100 - b.x);
        if (kind.includes("t")) { const y = clamp(b.y + dy, 0, b.y + b.h - min); b.h += b.y - y; b.y = y; }
        if (kind.includes("b")) b.h = clamp(b.h + dy, min, 100 - b.y);
    }

    function boxEl(b: any, color: string, grab: ((k: string) => (e: PointerEvent) => void) | null, label: string | null, thick: boolean) {
        const e = mk("div", "position:absolute;box-sizing:border-box;left:" + b.x + "%;top:" + b.y + "%;width:" + b.w + "%;height:" + b.h + "%;border:" + (thick ? 2.5 : 1.5) + "px solid " + color + ";border-radius:3px;" + (grab ? "cursor:move;background:rgba(255,255,255,.04)" : "pointer-events:none"));
        if (grab) {
            e.onpointerdown = grab("move");
            for (const c of ["tl", "tr", "bl", "br"]) {
                // Small handles on small boxes, so they do not hide what is under them
                const n = thick ? 14 : 9, o = -(n / 2 + 1) + "px;";
                const h = mk("div", "position:absolute;width:" + n + "px;height:" + n + "px;border-radius:3px;background:" + color + ";box-shadow:0 0 0 2px rgba(0,0,0,.6);"
                    + (c[0] === "t" ? "top:" : "bottom:") + o + (c[1] === "l" ? "left:" : "right:") + o + "cursor:" + (c === "tl" || c === "br" ? "nwse" : "nesw") + "-resize");
                h.onpointerdown = grab(c);
                e.append(h);
            }
        }
        if (label) e.append(mk("span", "position:absolute;left:-2px;bottom:100%;margin-bottom:3px;white-space:nowrap;background:rgba(0,0,0,.78);padding:1px 6px;border-radius:3px;font:600 11px " + F + ";color:" + color + ";pointer-events:none", label));
        return e;
    }

    function spotEl(p: any, color: string, grab: ((k: string) => (e: PointerEvent) => void) | null, label: string | null) {
        const g = mk("div", "position:absolute;inset:0;pointer-events:none");
        const c = mk("div", "position:absolute;left:" + p.x + "%;top:" + p.y + "%;width:20px;height:20px;margin:-10px;box-sizing:border-box;border-radius:50%;border:2.5px solid " + color + ";" + (grab ? "cursor:grab;pointer-events:auto" : ""));
        if (grab) c.onpointerdown = grab("move");
        g.append(c, mk("div", "position:absolute;left:" + p.x + "%;top:" + p.y + "%;width:2px;height:2px;margin:-1px;background:" + color));
        if (label) g.append(mk("span", "position:absolute;left:calc(" + p.x + "% + 13px);top:calc(" + p.y + "% - 10px);white-space:nowrap;background:rgba(0,0,0,.78);padding:1px 6px;border-radius:3px;font:600 11px " + F + ";color:" + color, label));
        return g;
    }

    // A progress card (a fixed title, its jobs running then done) or a turn card (the action as the title, then what the setup waits for)
    function wait(step: any) {
        const lines: (string | HTMLElement)[] = [];
        // Empty until the first read comes, under the line of what the setup waits for
        const line = mk("span", "display:none;font:500 12px " + F + ";color:#dbdee1;opacity:.85;overflow-wrap:anywhere");
        const waiting = step.waitText ? null : (step.jobs ?? []).find((j: any) => !j.done);
        for (const j of step.jobs ?? []) lines.push(j.done ? ok(j.text) : info(j.text + "...", j === waiting ? line : undefined));
        if (step.body) lines.push(step.body);
        if (step.alert) lines.push(danger(step.alert));
        lines.push(...step.warnings.map(warn));
        if (step.waitText) lines.push(info(step.waitText, line));
        const layer = mk("div", "position:absolute;inset:0;pointer-events:none");
        root().append(layer);
        // Only a card that waits for the screen. While the player clicks in the game (a turn card), the box would take their clicks, so only the line shows.
        if (step.canSkip && (step.waitText || waiting)) reading = { line, layer, box: !step.waitText, area: null, draw: null };
        // A way on when the screen is not read. On the player's turn it shows at once; while the setup works on its own it waits, so nobody skips a game that still loads.
        const right = btn(step.waitText ? "I am on this screen" : "The screen is right", "plain", () => finish({ action: "screen-right" }));
        if (!step.canSkip || !step.waitText) right.style.display = "none";
        if (step.canSkip) setTimeout(() => { right.style.display = ""; }, 15000);
        const forMe = step.forMe ? [btn(step.forMe, "plain", () => finish({ action: "forMe" }))] : [];
        const b = balloon(step, step.title, lines, [...backBtn(step), stopBtn(), right, ...forMe], step.jobs ? 16 : 20);
        // Top center, clear of the spots where the setup checks that Roblox is not covered
        b.style.left = "50%";
        b.style.top = "1.2%";
        b.style.transform = "translateX(-50%)";
        b.style.width = "380px";
        // Never down to the middle of the window: the setup checks there that nothing covers Roblox
        b.style.boxSizing = "border-box";
        b.style.maxHeight = "45vh";
        b.style.overflowY = "auto";
        root().append(b);
        card = b;
    }

    function part(step: any) {
        frameLayer(step.frame);
        const box = { ...step.box };
        const layer = mk("div", "position:absolute;inset:0");
        root().append(layer);
        const d = dragger((dx, dy, kind) => { moveBox(box, dx, dy, kind); draw(); });
        cleanup = d.stop;
        const example = step.example ? [mk("img", "display:block;max-width:100%;border-radius:6px;outline:1px solid rgba(255,255,255,.1);outline-offset:-1px") as HTMLImageElement] : [];
        if (example[0]) (example[0] as HTMLImageElement).src = "data:image/jpeg;base64," + step.example;
        const b = balloon(step, step.title, [...example, step.hint, "Drag the box or pull a corner. The small marks follow it."], [...backBtn(step), stopBtn(), btn("Yes, it is boxed", "primary", () => finish({ action: "yes", box: { x: r2(box.x), y: r2(box.y), w: r2(box.w), h: r2(box.h) } }))]);
        function draw() {
            layer.replaceChildren(boxEl(box, "#ffffff", d.grab, null, true));
            for (const p of step.preview) {
                const at = { x: box.x + p.fx * box.w, y: box.y + p.fy * box.h, w: p.fw === undefined ? undefined : p.fw * box.w, h: p.fh === undefined ? undefined : p.fh * box.h };
                layer.append(at.w === undefined ? spotEl(at, "#5eead4", null, null) : boxEl(at, "#5eead4", null, null, false));
            }
        }
        draw();
        place(b, box, box);
        // The picture adds height once it loads, so place the card again then
        if (example[0]) (example[0] as HTMLImageElement).onload = () => { if (b.isConnected) place(b, box, box); };
    }

    function check(step: any) {
        frameLayer(step.frame);
        const pts = step.points.map((p: any) => ({ ...p }));
        const orig: Record<string, string> = {};
        for (const p of pts) orig[p.key] = JSON.stringify(p);
        const layer = mk("div", "position:absolute;inset:0");
        root().append(layer);
        let active = -1;
        const d = dragger((dx, dy, kind) => {
            const p = pts[active];
            if (!p) return;
            if (p.w === undefined) { p.x = clamp(p.x + dx, 0, 100); p.y = clamp(p.y + dy, 0, 100); } else moveBox(p, dx, dy, kind);
            draw();
        });
        cleanup = d.stop;
        const center = (p: any) => p.w === undefined ? [p.x, p.y] : [p.x + p.w / 2, p.y + p.h / 2];
        const err = (p: any) => {
            const t = step.truth?.[p.key];
            if (!t) return "";
            const [a, b] = center(p), [c, e] = center(t);
            return " · " + Math.round(Math.hypot((a - c) / 100 * innerWidth * devicePixelRatio, (b - e) / 100 * innerHeight * devicePixelRatio)) + " px off";
        };
        function draw() {
            layer.replaceChildren();
            if (step.guide) {
                layer.append(mk("div", "position:absolute;top:0;bottom:0;left:" + step.guide.x + "%;border-left:2px dashed #fbbf24;pointer-events:none"));
                layer.append(mk("span", "position:absolute;left:calc(" + step.guide.x + "% + 6px);top:40%;max-width:260px;background:rgba(0,0,0,.8);color:#fbbf24;padding:3px 8px;border-radius:4px;font:600 12px " + F, step.guide.note));
            }
            pts.forEach((p: any, i: number) => {
                const moved = JSON.stringify(p) !== orig[p.key];
                const color = moved ? "#7c8cff" : "#5eead4";
                const grab = (k: string) => (e: PointerEvent) => { active = i; d.grab(k)(e); };
                layer.append(p.w === undefined ? spotEl(p, color, grab, p.label + err(p)) : boxEl(p, color, grab, p.label + err(p), false));
            });
            fitLabels(layer);
        }
        draw();
        const yes = () => {
            const moved: Record<string, any> = {};
            for (const p of pts) if (JSON.stringify(p) !== orig[p.key]) moved[p.key] = p.w === undefined ? { x: r2(p.x), y: r2(p.y) } : { x: r2(p.x), y: r2(p.y), w: r2(p.w), h: r2(p.h) };
            finish({ action: "yes", moved });
        };
        const single = pts.length === 1;
        // A picture of where the point goes, from a clean 1920 print
        const example = step.example ? mk("img", "display:block;max-width:100%;border-radius:6px;outline:1px solid rgba(255,255,255,.1);outline-offset:-1px") as HTMLImageElement : null;
        if (example) example.src = "data:image/jpeg;base64," + step.example;
        const lines = [...example ? [example] : [], ...step.hint ? [step.hint] : [], single ? (pts[0].w === undefined ? "Drag the mark if it is off." : "Drag the box if it is off, or pull a corner.") : pts.some((p: any) => p.w !== undefined) ? "Drag any mark that is off. Boxes also resize from a corner." : "Drag any mark that is off."];
        const b = balloon(step, step.question, lines, [...backBtn(step), stopBtn(), btn(single ? "Yes, it is in place" : "Yes, all in place", "primary", yes)]);
        // One point: keep clear of the mark and its label too, as drawn, so the name stays readable
        let { avoid } = step;
        if (single && !step.guide && layer.children.length) {
            const boxes = [...layer.querySelectorAll("*")].map(e => e.getBoundingClientRect()).filter(r => r.width && r.height && r.width < innerWidth * 0.9);
            const x0 = Math.min(...boxes.map(r => r.left)), y0 = Math.min(...boxes.map(r => r.top));
            const x1 = Math.max(...boxes.map(r => r.right)), y1 = Math.max(...boxes.map(r => r.bottom));
            const pad = 8;
            avoid = { x: (x0 - pad) / innerWidth * 100, y: (y0 - pad) / innerHeight * 100, w: (x1 - x0 + 2 * pad) / innerWidth * 100, h: (y1 - y0 + 2 * pad) / innerHeight * 100 };
        }
        const p0 = pts[0];
        const at = () => place(b, avoid, single && !step.guide ? (p0.w === undefined ? { x: p0.x, y: p0.y, w: 0, h: 0 } : p0) : undefined);
        at();
        // The picture makes the card taller once it loads
        if (example) example.onload = () => { if (b.isConnected) at(); };
    }


    function end(step: any) {
        root().append(mk("div", "position:absolute;inset:0;background:rgba(0,0,0,.55)"));
        const input = mk("input", "border:0;border-radius:6px;padding:8px 10px;background:#111214;color:#f2f3f5;font:500 14px " + F) as HTMLInputElement;
        input.value = step.name;
        input.maxLength = 40;
        const lines: (string | HTMLElement)[] = [step.body, mk("span", "font:700 11px " + F + ";color:#949ba4;text-transform:uppercase;letter-spacing:.05em", "Preset name"), input];
        lines.push(...step.warnings.map(warn));
        for (const p of step.problems) lines.push(mk("span", "line-height:1.4;color:#f87171", "✕ " + p));
        const save = btn("Save", "primary", () => { if (input.value.trim()) finish({ action: "save", name: input.value.trim() }); });
        if (step.problems.length) { save.disabled = true; save.style.opacity = ".5"; save.style.cursor = "not-allowed"; }
        input.oninput = () => { save.disabled = !input.value.trim() || step.problems.length > 0; };
        const b = balloon(step, step.title, lines, [...backBtn(step), stopBtn(), save]);
        place(b, null);
        setTimeout(() => input.focus(), 50);
    }

    // Escape always stops, even when a card ends up where it cannot be clicked
    addEventListener("keydown", e => { if (e.key === "Escape" && done) finish({ action: "stop" }); });
    w.tour = (step: any) => new Promise(res => {
        if (done) finish({ action: "superseded" });
        root().replaceChildren();
        if (!document.getElementById("tour-css")) {
            const s = mk("style");
            s.id = "tour-css";
            s.textContent = "@keyframes spin{to{transform:rotate(360deg)}}";
            document.head.append(s);
        }
        done = res;
        inset = step.inset ?? null;
        ({ wait, part, check, end } as any)[step.kind](step);
    });
    // Shows the last read on the waiting card. Returns the parts of the window that must take paint, in CSS pixels:
    // the card, and the edges and label of the box. An edge over a spot where the setup checks that Roblox is not covered is left out.
    const rectOf = (e: Element) => { const b = e.getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height }; };
    // The parts of the window that take paint and the mouse, in CSS pixels: the card, and the box edges, corners and label.
    // The inside of the box stays the game, and a part over a spot where the setup checks that Roblox is not covered is left out.
    function shapeRects() {
        if (!card) return null;
        const box = reading?.box ? reading.layer.firstElementChild : null;
        if (!box) return [rectOf(card)];
        const b = rectOf(box), t = 8;
        const edges = [
            { x: b.x - t / 2, y: b.y - t / 2, w: b.w + t, h: t }, { x: b.x - t / 2, y: b.y + b.h - t / 2, w: b.w + t, h: t },
            { x: b.x - t / 2, y: b.y - t / 2, w: t, h: b.h + t }, { x: b.x + b.w - t / 2, y: b.y - t / 2, w: t, h: b.h + t },
        ];
        const checks = [[10, 10], [90, 10], [10, 90], [90, 90], [50, 50]].map(([x, y]) => [x / 100 * innerWidth, y / 100 * innerHeight]);
        const clear = (p: TourRect) => !checks.some(([x, y]) => x >= p.x - 2 && x <= p.x + p.w + 2 && y >= p.y - 2 && y <= p.y + p.h + 2);
        return [rectOf(card), ...[...edges, ...[...box.children].map(rectOf)].filter(clear)];
    }
    w.tourShape = shapeRects;

    // Shows the last read on the waiting card. Returns the window parts to keep, and on the main menu the area to read next.
    w.tourRead = (r: TourRead) => {
        if (!done || !card || !reading) return null;
        const cut = (t: string) => t.length > 40 ? t.slice(0, 39) + "…" : t;
        reading.line.style.display = "block";
        reading.line.textContent = r.text === null ? "Roblox is covered, so nothing was read"
            : !r.text ? "Read: nothing"
                : "Read: “" + cut(r.text) + "” · " + (r.hits ? r.hits + " of " + r.need + " reads" : "no " + r.word + " yet");
        if (!reading.box) return { rects: shapeRects(), area: null };
        const it = reading;
        it.layer.dataset.color = !r.text ? "#fa777c" : r.hits ? "#57f287" : "#f0b232";
        if (!it.area) {
            const area = { ...r.area };
            it.area = area;
            // The window takes the whole screen while a drag runs, so the box never leaves the part that shows
            let dragging = false;
            const d = dragger((dx, dy, kind) => { moveBox(area, dx, dy, kind); it.draw?.(); });
            const grab = (k: string) => (e: PointerEvent) => {
                dragging = true;
                console.log("solradar-tour-drag:1");
                d.grab(k)(e);
            };
            // Every way a drag can end, so the window never stays on the whole screen. No pointer capture: the box is drawn again on every move.
            const ends = ["pointerup", "pointercancel", "blur"];
            const up = () => { if (dragging) { dragging = false; console.log("solradar-tour-drag:0"); } };
            for (const ev of ends) addEventListener(ev, up);
            cleanup = () => { d.stop(); for (const ev of ends) removeEventListener(ev, up); };
            it.draw = () => {
                const box = boxEl(area, it.layer.dataset.color!, grab, "Reading here for “" + r.word + "” · drag to move", true);
                // The layer lets clicks through: only the box takes them, and the window shape keeps its inside out
                box.style.pointerEvents = "auto";
                // The label is the easiest part to grab
                const label = box.querySelector("span");
                if (label) { label.style.pointerEvents = "auto"; label.style.cursor = "move"; label.onpointerdown = grab("move"); }
                it.layer.replaceChildren(box);
                fitLabels(it.layer);
            };
        }
        it.draw!();
        const a = it.area;
        return { rects: shapeRects(), area: { x: r2(a.x), y: r2(a.y), w: r2(a.w), h: r2(a.h) } };
    };
    w.tourCardRect = () => {
        if (!card) return null;
        const r = card.getBoundingClientRect();
        return { x: r.left, y: r.top, w: r.width, h: r.height };
    };
    // The setup closed: the last step drawn goes too, so nothing of it shows when the window is used again
    w.cancelTour = () => {
        if (done) finish({ action: "stop" });
        root().replaceChildren();
        shown = null;
    };
}
