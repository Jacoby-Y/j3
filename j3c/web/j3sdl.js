// The SDL2 functions `j3.game` calls (`j3c/stdlib/j3/game/sdlcore.j3`), over a canvas: window, input, clipboard,
// game pads, and the table of functions by name that `SDL_GL_GetProcAddress` and `SDL_LoadFunction` hand out.
import { M, malloc, mfree, wrap } from "./j3sys.js";
import { makeGl } from "./j3gl.js";
import { makeMedia } from "./j3media.js";
const N = Number, enc = new TextEncoder();

// KeyboardEvent.code to SDL scancode (USB HID usage ids)
const SCAN = {
    Enter: 40, Escape: 41, Backspace: 42, Tab: 43, Space: 44, Minus: 45, Equal: 46, BracketLeft: 47, BracketRight: 48, Backslash: 49,
    Semicolon: 51, Quote: 52, Backquote: 53, Comma: 54, Period: 55, Slash: 56, CapsLock: 57, PrintScreen: 70, ScrollLock: 71, Pause: 72,
    Insert: 73, Home: 74, PageUp: 75, Delete: 76, End: 77, PageDown: 78, ArrowRight: 79, ArrowLeft: 80, ArrowDown: 81, ArrowUp: 82,
    NumLock: 83, NumpadDivide: 84, NumpadMultiply: 85, NumpadSubtract: 86, NumpadAdd: 87, NumpadEnter: 88, NumpadDecimal: 99,
    IntlBackslash: 100, ContextMenu: 101, NumpadEqual: 103, ControlLeft: 224, ShiftLeft: 225, AltLeft: 226, MetaLeft: 227,
    ControlRight: 228, ShiftRight: 229, AltRight: 230, MetaRight: 231, Digit0: 39, Numpad0: 98,
};
for (let i = 0; i < 26; i++) SCAN["Key" + String.fromCharCode(65 + i)] = 4 + i;
for (let i = 1; i < 10; i++) { SCAN["Digit" + i] = 29 + i; SCAN["Numpad" + i] = 88 + i; }
for (let i = 1; i <= 12; i++) SCAN["F" + i] = 57 + i;
// An event without a `code` (on-screen keyboards, automation): its key on a US layout, where `Enter` and such name both.
const US = "abcdefghijklmnopqrstuvwxyz1234567890", PUNCT = "-=[]\\", PUNCT2 = ";'`,./", SHIFTED = "!@#$%^&*()_+{}|:\"~<>?";
function scanOf(e) {
    if (e.code || !e.key) return SCAN[e.code];
    if (e.key.length > 1) return SCAN[e.key];
    if (e.key === " ") return 44;
    const up = SHIFTED.indexOf(e.key), k = up < 0 ? e.key.toLowerCase() : (US.slice(26) + PUNCT + PUNCT2)[up];
    for (const [row, at] of [[US, 4], [PUNCT, 45], [PUNCT2, 51]]) if (row.includes(k)) return at + row.indexOf(k);
}

const CURSORS = ["default", "text", "wait", "crosshair", "progress", "nwse-resize", "nesw-resize", "ew-resize", "ns-resize", "move", "not-allowed", "pointer"];
// SDL_GameControllerButton to the Gamepad API's "standard" buttons (guide is 16), and axes 4, 5 are the triggers
const PAD = [0, 1, 2, 3, 8, 16, 9, 10, 11, 4, 5, 12, 13, 14, 15];
const FULLSCREEN = 0x1001, RESIZABLE = 0x20, HIDPI = 0x2000;

/**
 * `o`: `canvas`, `input` (a hidden textarea that takes typed text), `fs`, `vars` (the environment), `table()` the
 * module's function table, `headless` (fixed size, frames as fast as they come), `gone(message)` for a lost GPU.
 * `hot`, for `--hot` only, gets `hurry()`: from then on the program waits for nothing (a hidden page has no frames).
 */
export function makeSdl(o) {
    const { canvas, input, fs, vars, headless } = o;
    const start = performance.now();
    const events = [];
    let wake = null, gl = null, media = null;
    const ticks = () => Math.floor(performance.now() - start);
    const win = { w: 0, h: 0, flags: 0, asked: [0, 0], min: [0, 0], max: [0, 0], title: "", captured: false, fullscreen: false, shown: true };
    const gesture = []; // to do at the next click or key: what browsers allow only then

    // --- events

    /** Queue an SDL event of `type`; `fill(dv, u8)` writes its fields. */
    function push(type, fill) {
        const u = new Uint8Array(56), dv = new DataView(u.buffer);
        dv.setUint32(0, type, true);
        dv.setUint32(4, ticks(), true);
        dv.setUint32(8, 1, true);
        if (fill) fill(dv, u);
        events.push(u);
        if (wake) { wake(); wake = null; }
    }
    const windowEvent = (id, a = 0, b = 0) => push(0x200, (d, u) => { u[12] = id; d.setInt32(16, a, true); d.setInt32(20, b, true); });
    /** Keys that went down since the last frame: their release waits for the next one, so a quick tap is never missed. */
    const fresh = new Set();
    const take = p => {
        const e = events[0];
        if (!e || e.sc && !e.down && fresh.has(e.sc)) return 0;
        events.shift();
        if (e.down) fresh.add(e.sc);
        // as in SDL, the key table changes while the program polls, never between two of its frames
        if (e.sc) M.u8[N(keyState()) + e.sc] = e.down;
        if (p) M.u8.set(e, N(p));
        return 1;
    };

    // --- window

    const dpr = () => win.flags & HIDPI && !headless ? window.devicePixelRatio || 1 : 1;
    /** Fit the canvas to the page (or to the size the program asked for) and tell the program when that is new. */
    function layout(tell = true) {
        if (!win.w) return;
        const vw = window.innerWidth, vh = window.innerHeight;
        let [w, h] = win.asked;
        const fill = !headless && (win.flags & RESIZABLE || win.fullscreen);
        if (fill) { w = Math.max(vw, win.min[0]); h = Math.max(vh, win.min[1]); }
        // a page smaller than the window shows all of it, smaller
        const shrink = headless ? 1 : Math.min(1, vw / w, vh / h);
        canvas.style.width = w * shrink + "px";
        canvas.style.height = h * shrink + "px";
        const pw = Math.round(w * dpr()), ph = Math.round(h * dpr());
        if (canvas.width !== pw) canvas.width = pw;
        if (canvas.height !== ph) canvas.height = ph;
        if (w === win.w && h === win.h) return;
        win.w = w;
        win.h = h;
        if (tell) { windowEvent(6, w, h); windowEvent(5, w, h); }
    }
    const listen = (t, e, f, opt) => t.addEventListener(e, f, opt);
    listen(window, "resize", () => layout());
    listen(document, "fullscreenchange", () => { win.fullscreen = !!document.fullscreenElement; layout(); });
    /** A request browsers take only during a click or key press: tried now, and again at the next one. */
    function ask(f) {
        Promise.resolve().then(f).catch(() => { gesture.push(f); });
    }
    function gestured() {
        for (const f of gesture.splice(0)) Promise.resolve().then(f).catch(() => {});
        media?.unlock();
        if (win.captured && !document.pointerLockElement) lock();
    }
    const lock = () => { const r = canvas.requestPointerLock?.(); r?.catch?.(() => {}); };

    // --- mouse and touch

    const mouse = { x: 0, y: 0, buttons: 0, over: false };
    function at(e) {
        const r = canvas.getBoundingClientRect();
        return [Math.floor((e.clientX - r.left) * win.w / (r.width || 1)), Math.floor((e.clientY - r.top) * win.h / (r.height || 1))];
    }
    function moved(e, x, y) {
        const locked = document.pointerLockElement === canvas;
        let dx = locked ? Math.round(e.movementX) : x - mouse.x, dy = locked ? Math.round(e.movementY) : y - mouse.y;
        // a game that wants the mouse but does not have it yet (or is never given it): dragging looks around
        if (win.captured && !locked && !mouse.buttons) dx = dy = 0;
        if (!locked) { mouse.x = x; mouse.y = y; }
        if (!dx && !dy) return;
        push(0x400, d => [mouse.buttons, mouse.x, mouse.y, dx, dy].forEach((v, i) => d.setInt32(16 + i * 4, v, true)));
    }
    const BUTTON = [1, 2, 3, 4, 5];
    function button(i, down, clicks) {
        const b = BUTTON[i];
        if (!b) return;
        const bit = 1 << b - 1;
        if (down === !!(mouse.buttons & bit)) return;
        mouse.buttons ^= bit;
        push(down ? 0x401 : 0x402, (d, u) => { u[16] = b; u[17] = down ? 1 : 0; u[18] = clicks || 1; d.setInt32(20, mouse.x, true); d.setInt32(24, mouse.y, true); });
    }
    function finger(type, e) {
        const [x, y] = at(e);
        push(type, d => {
            d.setBigInt64(8, 1n, true);
            d.setBigInt64(16, BigInt(e.pointerId), true);
            d.setFloat32(24, x / win.w, true);
            d.setFloat32(28, y / win.h, true);
            d.setFloat32(40, e.pressure || 1, true);
        });
    }
    listen(canvas, "pointerdown", e => {
        e.preventDefault();
        gestured();
        if (typing) input.focus({ preventScroll: true });
        try { canvas.setPointerCapture(e.pointerId); } catch {} // a synthetic event has no pointer
        if (e.pointerType === "touch") { finger(0x700, e); if (!e.isPrimary) return; }
        moved(e, ...at(e));
        button(e.button, true, e.detail);
    });
    listen(canvas, "pointermove", e => {
        if (e.pointerType === "touch") { finger(0x702, e); if (!e.isPrimary) return; }
        // a second button pressed while one is held arrives as a move
        for (let i = 0, map = [1, 4, 2, 8, 16]; i < 5; i++) if (e.pointerType !== "touch" && !!(e.buttons & map[i]) !== !!(mouse.buttons & 1 << i)) { moved(e, ...at(e)); button(i, !!(e.buttons & map[i])); }
        moved(e, ...at(e));
    });
    const up = e => {
        gestured(); // a touch unlocks sound when it lifts
        if (e.pointerType === "touch") { finger(0x701, e); if (!e.isPrimary) return; }
        moved(e, ...at(e));
        button(e.button < 0 ? 0 : e.button, false, e.detail);
    };
    listen(canvas, "pointerup", up);
    listen(canvas, "pointercancel", up);
    listen(canvas, "pointerenter", () => { mouse.over = true; windowEvent(10); });
    listen(canvas, "pointerleave", () => { mouse.over = false; windowEvent(11); });
    listen(canvas, "contextmenu", e => e.preventDefault());
    let wheelX = 0, wheelY = 0;
    listen(canvas, "wheel", e => {
        e.preventDefault();
        const k = [1 / 100, 1 / 3, 1][e.deltaMode];
        wheelX += e.deltaX * k;
        wheelY -= e.deltaY * k;
        const x = Math.trunc(wheelX), y = Math.trunc(wheelY);
        if (!x && !y) return;
        wheelX -= x;
        wheelY -= y;
        push(0x403, d => { d.setInt32(16, x, true); d.setInt32(20, y, true); d.setFloat32(28, x, true); d.setFloat32(32, y, true); });
    }, { passive: false });
    listen(document, "pointerlockchange", () => {
        if (document.pointerLockElement || !win.captured) return;
        // Esc let the mouse go and the page never saw the key: the program gets it, as on a desktop
        key(41, true, 0);
        key(41, false, 0);
    });

    // --- keyboard, text, clipboard

    let keys = 0n, typing = true;
    const keyState = () => keys ||= (() => { const p = malloc(512); M.u8.fill(0, N(p), N(p) + 512); return p; })();
    const mods = e => (e.shiftKey ? 1 : 0) | (e.ctrlKey ? 0x40 : 0) | (e.altKey ? 0x100 : 0) | (e.metaKey ? 0x400 : 0) | (e.getModifierState("CapsLock") ? 0x2000 : 0);
    const heldKeys = new Set();
    function key(sc, down, mod, repeat, ch) {
        if (down) heldKeys.add(sc); else heldKeys.delete(sc);
        push(down ? 0x300 : 0x301, (d, u) => { u.sc = sc; u.down = down ? 1 : 0; u[12] = down ? 1 : 0; u[13] = repeat ? 1 : 0; d.setInt32(16, sc, true); d.setUint16(24, mod, true); if (ch?.length === 1) { d.setInt32(20, ch.charCodeAt(0), true); d.setUint32(28, 1, true); } });
    }
    function text(s) {
        // 31 bytes an event, whole characters
        let part = "";
        const send = () => { if (part) { const b = enc.encode(part); push(0x303, (_, u) => u.set(b, 12)); } part = ""; };
        for (const ch of s) { if (enc.encode(part + ch).length > 31) send(); part += ch; }
        send();
    }
    let clip = "", paste = null;
    listen(window, "keydown", e => {
        gestured();
        const sc = scanOf(e);
        if (e.isComposing || e.keyCode === 229) return;
        if (sc === undefined) return;
        const ctrl = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
        // The browser keeps its own reload, tab and developer keys; the rest is the program's. Text keys must
        // reach the textarea, and Ctrl+C/X/V must become clipboard events.
        const own = /^F(5|11|12)$/.test(e.code) || ctrl && ("rtwncxv0+-=".includes(k) || e.shiftKey && "ijc".includes(k));
        const typed = !ctrl && !e.altKey && e.key.length === 1;
        if (!own && !typed) e.preventDefault();
        if (ctrl && k === "v" && !e.repeat) {
            // the pasted text comes in the next event: hold the key until then
            if (document.activeElement !== input) input.focus({ preventScroll: true });
            const m = mods(e);
            paste = () => { paste = null; key(sc, true, m, false, e.key); };
            setTimeout(() => paste?.(), 100);
            return;
        }
        key(sc, true, mods(e), e.repeat, e.key);
    });
    listen(window, "keyup", e => { const sc = scanOf(e); if (sc !== undefined) { if (paste && e.code === "KeyV") paste(); if (heldKeys.has(sc)) key(sc, false, mods(e), false, e.key); } });
    listen(document, "paste", e => { const s = e.clipboardData?.getData("text/plain"); if (s) clip = s; e.preventDefault(); paste?.(); });
    listen(input, "compositionupdate", e => {
        const b = enc.encode(e.data).subarray(0, 31);
        push(0x302, (d, u) => { u.set(b, 12); d.setInt32(44, [...e.data].length, true); });
    });
    listen(input, "compositionend", e => { if (typing && e.data) text(e.data); push(0x302); input.value = ""; });
    listen(input, "input", e => {
        if (e.isComposing) return;
        if (typing && e.data && e.inputType !== "insertCompositionText" && e.inputType !== "insertFromComposition") text(e.data);
        // a phone's keyboard sends no key codes for these
        if (e.inputType === "deleteContentBackward" && coarse) { key(42, true, 0); key(42, false, 0); }
        if (e.inputType === "insertLineBreak" && coarse) { key(40, true, 0); key(40, false, 0); }
        input.value = coarse ? " " : "";
    });
    const coarse = matchMedia("(pointer: coarse)").matches;
    const release = () => {
        for (const sc of heldKeys) key(sc, false, 0);
        for (let i = 0; i < 5; i++) button(i, false);
    };
    listen(window, "blur", () => { release(); windowEvent(13); });
    listen(window, "focus", () => windowEvent(12));
    listen(document, "visibilitychange", () => { if (document.hidden) release(); });

    // --- files dropped on the page

    listen(window, "dragover", e => e.preventDefault());
    listen(window, "drop", async e => {
        e.preventDefault();
        moved(e, ...at(e));
        for (const f of [...(e.dataTransfer?.files ?? [])]) {
            const path = "/drop/" + f.name.replaceAll("/", "_");
            fs.add(path, new Uint8Array(await f.arrayBuffer()), f.lastModified);
            const p = M.cstr(path); // the program frees it
            push(0x1000, d => d.setBigUint64(8, p, true));
        }
    });

    // --- functions by name

    const funcs = new Map(); // name -> table index, as the program sees it
    const byName = (name, all) => {
        if (!all[name]) return 0n;
        if (!funcs.has(name)) {
            const t = o.table(), at = t.grow(1n), [sig, f, waits] = all[name];
            t.set(at, waits ? waiting(f, sig) : wrap(f, sig));
            funcs.set(name, BigInt(at));
        }
        return funcs.get(name);
    };
    /** `wrap` for an async function: the program stops until it is done. */
    const waiting = (f, sig) => wrap(new WebAssembly.Suspending(f), sig);

    // --- surfaces: RGBA8 only, the fields of SDL_Surface the program reads

    const surfaces = new Map();
    /** An `SDL_Surface` over `w` by `h` RGBA bytes (copied). */
    function surface(w, h, rgba) {
        const s = malloc(96), px = malloc(w * h * 4 || 4), a = N(s);
        M.u8.fill(0, a, a + 96);
        M.u8.set(rgba, N(px));
        M.i32(a + 16, w);
        M.i32(a + 20, h);
        M.i32(a + 24, w * 4);
        M.dv.setBigUint64(a + 32, px, true);
        surfaces.set(s, { refs: 1, px });
        return s;
    }

    media = makeMedia({ fs, surface, headless, vars });
    const libs = ["SDL2_image", "SDL2_mixer", "SDL2_ttf"];
    const pads = () => [...(navigator.getGamepads?.() ?? [])].filter(p => p && p.connected);
    const opened = new Map(); // handle -> Gamepad index
    const pad = h => navigator.getGamepads?.()[opened.get(h)];
    const attrs = {};
    let error = "";
    let errAt = 0n, nameAt = 0n, glFuncs = {};
    const mode = (p, w, h) => { M.i32(N(p), 0x16362004); M.i32(N(p) + 4, w); M.i32(N(p) + 8, h); M.i32(N(p) + 12, 60); return 0; };
    const screenMode = p => mode(p, screen.width, screen.height);
    const pair = (a, b, x, y) => { M.i32(a, x); M.i32(b, y); };
    const frame = headless
        ? () => new Promise(r => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); r(); }; c.port2.postMessage(0); })
        : () => new Promise(r => { next = r; if (hurried) setTimeout(r); else requestAnimationFrame(r); });
    const sleep = ms => new Promise(r => setTimeout(r, hurried ? 0 : ms));
    let next = null, hurried = false;
    if (o.hot) o.hot.hurry = () => { hurried = true; next?.(); wake?.(); };
    const zero = () => 0, none = () => {};

    const env = {
        SDL_Init: zero, SDL_InitSubSystem: zero,
        SDL_Quit() { media.stop(); document.exitPointerLock?.(); },
        SDL_GetError() { if (errAt) mfree(errAt); return errAt = M.cstr(error); },
        SDL_Log(f, a) { console.log(M.str(f).replace("%s", M.str(a))); },
        SDL_SetHint: () => 1, SDL_SetHintWithPriority: () => 1,
        SDL_GetVersion(p) { M.u8.set([2, 30, 0], N(p)); },
        SDL_GetWindowWMInfo: zero,
        SDL_GetTicks: ticks,
        SDL_GetPerformanceCounter: () => BigInt(Math.floor((performance.now() - start) * 1e6)),
        SDL_GetPerformanceFrequency: () => 1000000000n,
        SDL_Delay: ms => { fresh.clear(); return sleep(ms); },
        SDL_free: mfree,

        SDL_CreateWindow(title, _x, _y, w, h, flags) {
            win.asked = [win.w, win.h] = [w, h];
            win.flags = flags;
            document.title = win.title = M.str(title);
            if ((flags & FULLSCREEN) & 1) env.SDL_SetWindowFullscreen(1n, flags & FULLSCREEN);
            layout(false);
            input.focus({ preventScroll: true });
            return 1n;
        },
        SDL_DestroyWindow() { win.w = 0; win.captured = false; },
        SDL_SetWindowTitle(_w, t) { document.title = win.title = M.str(t); },
        SDL_SetWindowResizable(_w, on) { win.flags = on ? win.flags | RESIZABLE : win.flags & ~RESIZABLE; layout(); },
        SDL_SetWindowMinimumSize(_w, w, h) { win.min = [w, h]; layout(); },
        SDL_SetWindowMaximumSize: none, SDL_SetWindowBordered: none, SDL_SetWindowPosition: none,
        SDL_MaximizeWindow: none, SDL_MinimizeWindow: none, SDL_RestoreWindow: none, SDL_ShowWindow: none, SDL_HideWindow: none, SDL_RaiseWindow: none,
        SDL_SetWindowHitTest: zero,
        SDL_SetWindowSize(_w, w, h) { win.asked = [w, h]; layout(); },
        SDL_GetWindowSize(_w, a, b) { pair(a, b, win.w, win.h); },
        SDL_GetWindowPosition(_w, a, b) { pair(a, b, 0, 0); },
        SDL_GL_GetDrawableSize(_w, a, b) { pair(a, b, canvas.width, canvas.height); },
        SDL_GetWindowFlags: () => win.flags & ~FULLSCREEN | 4 | (win.fullscreen ? FULLSCREEN : 0) | (document.hasFocus() ? 0x200 : 0),
        SDL_SetWindowFullscreen(_w, flags) {
            if (flags) ask(() => canvas.parentElement.requestFullscreen());
            else { gesture.length = 0; if (document.fullscreenElement) document.exitFullscreen().catch(none); }
            return 0;
        },
        SDL_SetWindowIcon(_w, s) {
            const a = N(s), w = M.dv.getInt32(a + 16, true), h = M.dv.getInt32(a + 20, true), px = M.dv.getBigUint64(a + 32, true);
            const c = new OffscreenCanvas(w, h);
            c.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(M.bytes(px, w * h * 4)), w, h), 0, 0);
            c.convertToBlob().then(b => {
                let l = document.querySelector("link[rel=icon]");
                if (!l) { l = document.createElement("link"); l.rel = "icon"; document.head.append(l); }
                l.href = URL.createObjectURL(b);
            });
        },
        SDL_GetWindowDisplayIndex: zero,
        SDL_GetNumVideoDisplays: () => 1, SDL_GetNumDisplayModes: () => 1,
        SDL_GetDisplayDPI(_d, a, b, c) { for (const p of [a, b, c]) M.f32(p, 96 * (window.devicePixelRatio || 1)); return 0; },
        SDL_GetDisplayBounds(_d, r) { [0, 0, screen.width, screen.height].forEach((v, i) => M.i32(N(r) + i * 4, v)); return 0; },
        SDL_GetDisplayMode(_d, _i, p) { return screenMode(p); },
        SDL_GetDesktopDisplayMode(_d, p) { return screenMode(p); },
        SDL_GetClosestDisplayMode(_d, _want, got) { screenMode(got); return got; },
        SDL_SetWindowDisplayMode: zero,
        SDL_GetDisplayName() { return nameAt ||= M.cstr("Browser"); },

        SDL_PumpEvents: none,
        SDL_PollEvent: take,
        async SDL_WaitEventTimeout(p, ms) {
            fresh.clear();
            if (!events.length) await Promise.race([new Promise(r => { wake = r; }), sleep(ms)]);
            wake = null;
            return take(p);
        },
        SDL_PushEvent(p) { events.push(M.bytes(p, 56)); if (wake) { wake(); wake = null; } return 1; },
        SDL_GetKeyboardState(n) { M.i32(n, 512); return keyState(); },
        SDL_GetMouseState(a, b) { pair(a, b, mouse.x, mouse.y); return mouse.buttons; },
        SDL_GetMouseFocus: () => mouse.over ? 1n : 0n,
        SDL_CaptureMouse: zero,
        SDL_SetRelativeMouseMode(on) {
            win.captured = !!on;
            if (on) lock(); else if (document.pointerLockElement) document.exitPointerLock();
            return 0;
        },
        SDL_CreateSystemCursor: id => BigInt(id + 1),
        SDL_SetCursor(c) { canvas.style.cursor = CURSORS[N(c) - 1] ?? "default"; },
        SDL_StartTextInput() { typing = true; if (coarse) input.value = " "; input.focus({ preventScroll: true }); },
        SDL_StopTextInput() { typing = false; if (coarse) input.blur(); },
        SDL_SetTextInputRect(r) {
            // where an input method puts its candidates
            const b = canvas.getBoundingClientRect(), k = b.width / (win.w || 1), v = i => M.dv.getInt32(N(r) + i * 4, true) * k;
            input.style.left = b.left + v(0) + "px";
            input.style.top = b.top + v(1) + "px";
            input.style.height = Math.max(v(3), 1) + "px";
        },
        SDL_GetClipboardText: () => M.cstr(clip),
        SDL_SetClipboardText(s) {
            clip = M.str(s);
            ask(() => navigator.clipboard.writeText(clip));
            return 0;
        },

        SDL_GL_SetAttribute(k, v) { attrs[k] = v; return 0; },
        SDL_GL_GetAttribute(k, p) {
            // what WebGL made: RGBA8, its own depth and stencil, ES profile
            const a = gl?.getContextAttributes() ?? {};
            const v = { 0: 8, 1: 8, 2: 8, 3: 8, 5: 1, 6: a.depth ? 24 : 0, 7: a.stencil ? 8 : 0, 13: a.antialias ? 1 : 0, 14: a.antialias ? gl.getParameter(gl.SAMPLES) : 0, 17: 3, 18: 0, 20: 0, 21: 4 };
            M.i32(p, v[k] ?? attrs[k] ?? 0);
            return 0;
        },
        SDL_GL_CreateContext() {
            gl = canvas.getContext("webgl2", { alpha: true, premultipliedAlpha: true, depth: attrs[6] !== 0, stencil: !!attrs[7], antialias: attrs[14] > 0, powerPreference: "high-performance" });
            if (!gl) { error = "this browser has no WebGL 2 (is hardware acceleration off?)"; return 0n; }
            canvas.addEventListener("webglcontextlost", () => o.gone("The graphics driver reset. Reload the page to start again."));
            glFuncs = makeGl(gl);
            return 1n;
        },
        SDL_GL_DeleteContext: none,
        SDL_GL_SetSwapInterval: zero,
        async SDL_GL_SwapWindow() { fresh.clear(); await frame(); },
        SDL_GL_GetProcAddress: name => byName(M.str(name), glFuncs),
        SDL_LoadObject(file) { const f = M.str(file); return BigInt(libs.findIndex(l => f.includes(l)) + 1); },
        SDL_LoadFunction: (_h, name) => byName(M.str(name), media.funcs),

        SDL_CreateRGBSurfaceWithFormatFrom: (px, w, h) => surface(w, h, M.bytes(px, w * h * 4)),
        SDL_ConvertSurfaceFormat(s) { surfaces.get(s).refs++; return s; },
        SDL_LockSurface: zero, SDL_UnlockSurface: none,
        SDL_FreeSurface(s) {
            const f = surfaces.get(s);
            if (!f || --f.refs) return;
            surfaces.delete(s);
            mfree(f.px);
            mfree(s);
        },

        SDL_GameControllerOpen(i) {
            const p = pads()[i];
            if (!p) return 0n;
            const h = BigInt(p.index + 1);
            opened.set(h, p.index);
            return h;
        },
        SDL_GameControllerClose(h) { opened.delete(h); },
        SDL_GameControllerGetAttached: h => pad(h)?.connected ? 1 : 0,
        SDL_GameControllerGetJoystick: h => h,
        SDL_JoystickInstanceID: h => N(h),
        SDL_GameControllerGetButton: (h, b) => pad(h)?.buttons[PAD[b]]?.pressed ? 1 : 0,
        SDL_GameControllerGetAxis(h, a) {
            const p = pad(h);
            return Math.round(32767 * (a < 4 ? p?.axes[a] ?? 0 : p?.buttons[a + 2]?.value ?? 0));
        },

        ...media.audio,
    };
    // SDL's 2D renderer: `j3.game.init` makes a GL window here, so none of these run
    for (const f of ["CreateRenderer", "CreateTexture", "CreateTextureFromSurface"]) env["SDL_" + f] = () => 0n;
    for (const f of ["SetRenderDrawColor", "SetRenderDrawBlendMode", "RenderClear", "RenderFillRect", "RenderCopy", "RenderCopyEx", "RenderDrawLine", "RenderSetLogicalSize", "RenderReadPixels",
        "UpdateTexture", "SetTextureBlendMode", "SetTextureScaleMode", "SetTextureColorMod", "QueryTexture"]) env["SDL_" + f] = () => -1;
    for (const f of ["DestroyRenderer", "RenderPresent", "DestroyTexture"]) env["SDL_" + f] = none;
    for (const f of ["SDL_Delay", "SDL_WaitEventTimeout", "SDL_GL_SwapWindow"]) env[f] = new WebAssembly.Suspending(env[f]);
    return env;
}
