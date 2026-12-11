// What SDL_ttf, SDL_image and SDL_mixer do for `j3.game` (`game/addonfns.j3`), with the browser's own text, image and
// sound decoding. `funcs` is by name, `[signature, function, async?]`: an async one stops the program until it is done.
import { M } from "./j3sys.js";
const N = Number, dec = new TextDecoder();

// --- fonts

/** What SDL_ttf and FreeType take from a TrueType or OpenType file: sizes, advances and which characters it has. */
class Face {
    constructor(bytes) {
        const d = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        // a collection (.ttc): its first font
        const at = dec.decode(bytes.subarray(0, 4)) === "ttcf" ? d.getUint32(12) : 0;
        const t = {};
        for (let i = 0, n = d.getUint16(at + 4); i < n; i++) {
            const r = at + 12 + i * 16;
            t[dec.decode(bytes.subarray(r, r + 4))] = d.getUint32(r + 8);
        }
        this.d = d;
        this.upem = d.getUint16(t.head + 18);
        this.asc = d.getInt16(t.hhea + 4);
        this.desc = d.getInt16(t.hhea + 6);
        // FreeType: the OS/2 sizes when the font asks for them, or hhea has none
        const os2 = t["OS/2"];
        if (os2 && (d.getUint16(os2 + 62) & 128 || (!this.asc && !this.desc))) {
            this.asc = d.getInt16(os2 + 68);
            this.desc = d.getInt16(os2 + 70);
        }
        this.color = !!(t.COLR || t.CBDT || t.sbix || t["SVG "]);
        this.hmtx = t.hmtx;
        this.glyf = t.glyf;
        this.loca = t.loca;
        this.long = d.getInt16(t.head + 50);
        this.wide = d.getUint16(t.hhea + 34);
        this.map = 0;
        this.seen = new Map();
        if (!t.cmap) return;
        let best = -1;
        for (let i = 0, n = d.getUint16(t.cmap + 2); i < n; i++) {
            const r = t.cmap + 4 + i * 8, pid = d.getUint16(r), eid = d.getUint16(r + 2), sub = t.cmap + d.getUint32(r + 4), f = d.getUint16(sub);
            const score = f === 12 && (pid === 0 || eid === 10) ? 3 : f === 4 && (pid === 0 || pid === 3 && eid === 1) ? 2 : f === 4 ? 1 : 0;
            if (score > best && score) { best = score; this.map = sub; }
        }
    }
    /** Glyph index of code point `c`, 0 when the font lacks it. */
    glyph(c) {
        let g = this.seen.get(c);
        if (g === undefined) this.seen.set(c, g = this.find(c));
        return g;
    }
    find(c) {
        const d = this.d, m = this.map;
        if (!m) return 0;
        if (d.getUint16(m) === 12) {
            let lo = 0, hi = d.getUint32(m + 12) - 1;
            while (lo <= hi) {
                const k = lo + hi >> 1, r = m + 16 + k * 12;
                if (c < d.getUint32(r)) hi = k - 1; else if (c > d.getUint32(r + 4)) lo = k + 1; else return d.getUint32(r + 8) + c - d.getUint32(r);
            }
            return 0;
        }
        if (c > 0xffff) return 0;
        const n = d.getUint16(m + 6), ends = m + 14, starts = ends + n + 2, deltas = starts + n, offs = deltas + n;
        for (let i = 0; i < n; i += 2) {
            if (c > d.getUint16(ends + i)) continue;
            if (c < d.getUint16(starts + i)) return 0;
            const off = d.getUint16(offs + i), delta = d.getUint16(deltas + i);
            if (!off) return c + delta & 0xffff;
            const g = d.getUint16(offs + i + off + 2 * (c - d.getUint16(starts + i)));
            return g ? g + delta & 0xffff : 0;
        }
        return 0;
    }
    advance(c) { return this.d.getUint16(this.hmtx + 4 * Math.min(this.glyph(c), this.wide - 1)); }
    /** Left and right of the outline, null when there is none or it is not TrueType (the browser measures it). */
    box(c) {
        const d = this.d, g = this.glyph(c);
        if (!this.glyf || !this.loca) return null;
        const at = i => this.long ? d.getUint32(this.loca + 4 * i) : 2 * d.getUint16(this.loca + 2 * i);
        return at(g) === at(g + 1) ? [0, 0] : [d.getInt16(this.glyf + at(g) + 2), d.getInt16(this.glyf + at(g) + 6)];
    }
}

// scripts whose letters join or reorder: drawn as one run the browser shapes, not a letter at a time
const SHAPED = /[̀-ͯ֐-ࣿऀ-෿฀-໿ༀ-࿿က-႟ក-៿‌-‏⃐-⃿יִ-﷿︀-﻿]|\p{Extended_Pictographic}/u;

function makeFonts(fs, surface) {
    const faces = new Map(); // path -> { face, family }, loaded once
    const fonts = new Map(); // handle -> { face, family, size, style, ... }
    let next = 1;
    const cv = new OffscreenCanvas(512, 128);
    const cx = cv.getContext("2d", { willReadFrequently: true });

    /** Drawn with its own colors: a color font, or an emoji the font lacks and the browser finds elsewhere. */
    const colored = (f, s) => f.face.color || (/\p{Extended_Pictographic}/u.test(s) && [...s].some(c => c > "\u2000" && !/[\u200b-\u200f\ufe0f]/.test(c) && !f.face.glyph(c.codePointAt(0))));
    const css = f => `${f.style & 2 ? "italic " : ""}${f.size}px ${f.family}`;
    /** Bold is SDL_ttf's: each glyph smeared right by this many pixels, and that much wider. */
    const smear = f => f.style & 1 ? Math.floor(f.size / 10) : 0;
    /** Each character and where it goes, in whole pixels as SDL_ttf places them, and the width: advances and outlines. */
    function place(f, s) {
        const bold = smear(f), k = f.size / f.face.upem;
        cx.font = css(f);
        cx.direction = f.rtl ? "rtl" : "ltr";
        if (f.rtl || SHAPED.test(s)) return { runs: [[s, 0]], w: Math.ceil(cx.measureText(s).width) + bold, bold };
        const runs = [];
        let x = 0, left = 0, right = 0;
        for (const ch of s) {
            runs.push([ch, x]);
            const c = ch.codePointAt(0), box = f.face.box(c);
            let x0, x1;
            if (box) [x0, x1] = [box[0] * k, box[1] * k];
            else { const m = cx.measureText(ch); [x0, x1] = [-m.actualBoundingBoxLeft, m.actualBoundingBoxRight]; }
            const end = Math.round(f.face.advance(c) * k) + bold;
            left = Math.min(left, x + Math.floor(x0));
            right = Math.max(right, x + end, x + Math.ceil(x1) + bold);
            x += end;
        }
        for (const r of runs) r[1] -= left;
        return { runs, w: right - left, bold };
    }
    return {
        TTF_Init: ["i", () => 0],
        TTF_Quit: ["v", () => {}],
        TTF_OpenFont: ["jji", async (file, size) => {
            const path = fs.abs(M.str(file));
            let got = faces.get(path);
            if (!got) {
                const bytes = fs.read(path);
                if (!bytes) return 0n;
                try {
                    const family = "j3font" + faces.size, ff = new FontFace(family, bytes.slice());
                    await ff.load();
                    document.fonts.add(ff);
                    got = { face: new Face(bytes.slice()), family };
                } catch (e) {
                    console.warn(path + ": not a font this browser reads (" + e + ")");
                    return 0n;
                }
                faces.set(path, got);
            }
            const { face, family } = got, k = size / face.upem, up = v => Math.ceil(v * k - 1e-6);
            fonts.set(BigInt(next), { face, family, size, style: 0, rtl: false, ascent: up(face.asc), height: up(face.asc - face.desc) });
            return BigInt(next++);
        }, true],
        TTF_CloseFont: ["vj", f => { fonts.delete(f); }],
        TTF_FontAscent: ["ij", f => fonts.get(f)?.ascent ?? 0],
        TTF_FontHeight: ["ij", f => fonts.get(f)?.height ?? 0],
        TTF_SetFontStyle: ["vji", (f, s) => { const t = fonts.get(f); if (t) t.style = s; }],
        // the browser shapes text: these only say which way a run goes
        TTF_GetHarfBuzzVersion: ["vjjj", (a, b, c) => { M.i32(a, 8); M.i32(b, 0); M.i32(c, 0); }],
        TTF_SetFontDirection: ["iji", (f, d) => { const t = fonts.get(f); if (t) t.rtl = d === 1; return 0; }],
        TTF_SetFontScriptName: ["ijj", () => 0],
        TTF_GlyphIsProvided32: ["iji", (f, c) => fonts.get(f)?.face.glyph(c) ? 1 : 0],
        TTF_SizeUTF8: ["ijjjj", (h, s, w, ht) => {
            const f = fonts.get(h);
            if (!f) return -1;
            M.i32(w, place(f, M.str(s)).w);
            M.i32(ht, f.height);
            return 0;
        }],
        TTF_RenderUTF8_Blended: ["jjji", (h, sp, fg) => {
            const f = fonts.get(h);
            if (!f) return 0n;
            const s = M.str(sp), { runs, w, bold } = place(f, s), ht = f.height;
            if (!w || !ht) return 0n;
            if (cv.width < w || cv.height < ht) {
                cv.width = Math.max(cv.width, w);
                cv.height = Math.max(cv.height, ht);
            }
            cx.clearRect(0, 0, w, ht);
            cx.font = css(f);
            cx.fontKerning = runs.length > 1 ? "none" : "auto";
            cx.textBaseline = "alphabetic";
            cx.textAlign = "left";
            const color = colored(f, s), a = fg >>> 24;
            // black, colored below: the browser makes the edges of lighter text heavier
            cx.fillStyle = color ? `rgb(${fg & 255} ${fg >>> 8 & 255} ${fg >>> 16 & 255})` : "#000";
            cx.globalCompositeOperation = bold ? "lighter" : "source-over";
            for (const [t, x] of runs) for (let i = 0; i <= bold; i++) cx.fillText(t, x + i, f.ascent);
            cx.globalCompositeOperation = "source-over";
            const px = cx.getImageData(0, 0, w, ht).data;
            for (let i = 0; i < px.length; i += 4) {
                if (!color) { px[i] = fg & 255; px[i + 1] = fg >>> 8 & 255; px[i + 2] = fg >>> 16 & 255; }
                px[i + 3] = px[i + 3] * a / 255;
            }
            return surface(w, ht, px);
        }],
    };
}

// --- images

function makeImages(fs, surface) {
    let gl = null;
    /** `bytes` decoded to RGBA. Through a texture: a 2D canvas multiplies by alpha and loses color. */
    async function pixels(bytes) {
        const bmp = await createImageBitmap(new Blob([bytes]), { premultiplyAlpha: "none", colorSpaceConversion: "none" });
        gl ??= new OffscreenCanvas(1, 1).getContext("webgl2");
        const w = bmp.width, h = bmp.height, out = new Uint8Array(w * h * 4), t = gl.createTexture(), fb = gl.createFramebuffer();
        gl.bindTexture(gl.TEXTURE_2D, t);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, bmp);
        gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
        gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, out);
        gl.deleteFramebuffer(fb);
        gl.deleteTexture(t);
        bmp.close();
        return { w, h, out };
    }
    return {
        IMG_Init: ["ii", f => f],
        IMG_Quit: ["v", () => {}],
        IMG_Load: ["jj", async file => {
            const bytes = fs.read(M.str(file));
            if (!bytes) return 0n;
            try { const p = await pixels(bytes); return surface(p.w, p.h, p.out); } catch { return 0n; }
        }, true],
    };
}

// --- sound

/**
 * SDL_mixer's channels over WebAudio. Browsers keep sound off until the first click or key: one-shot sounds before
 * it are dropped (they would all play at once), loops and music start with it.
 */
function makeMixer(fs, ctxOf) {
    const bufs = new Map(); // handle -> AudioBuffer
    let next = 1, channels = [];
    const music = { gain: 128, src: null };
    const chan = i => channels[i] ??= { gain: 128, pan: 0, far: 1, src: null };

    async function load(file) {
        const bytes = fs.read(M.str(file));
        if (!bytes) return 0n;
        try { bufs.set(BigInt(next), await ctxOf().decodeAudioData(bytes.slice().buffer)); } catch { return 0n; }
        return BigInt(next++);
    }
    const level = c => c.gain / 128 * (c.far ?? 1);
    function halt(c) { const s = c.src; c.src = null; if (s) { s.node.onended = null; try { s.node.stop(); } catch {} s.out.disconnect(); } }
    function start(c, h, loops, ms) {
        halt(c);
        const ctx = ctxOf(), buffer = bufs.get(h);
        if (!buffer) return -1;
        if (ctx.state !== "running" && loops >= 0 && c !== music) return 0;
        const node = new AudioBufferSourceNode(ctx, { buffer, loop: loops !== 0 }), vol = new GainNode(ctx, { gain: level(c) });
        const fade = new GainNode(ctx), pan = new StereoPannerNode(ctx, { pan: c.pan ?? 0 });
        node.connect(fade).connect(vol).connect(pan).connect(ctx.destination);
        if (ms > 0) fade.gain.setValueAtTime(0, ctx.currentTime).linearRampToValueAtTime(1, ctx.currentTime + ms / 1000);
        c.src = { node, vol, fade, pan, out: pan, h };
        const mine = c.src;
        node.onended = () => { if (c.src === mine) halt(c); };
        node.start();
        if (loops > 0) node.stop(ctx.currentTime + buffer.duration * (loops + 1));
        return 0;
    }
    function fadeOut(c, ms) {
        if (!c.src) return 0;
        const t = ctxOf().currentTime, g = c.src.fade.gain;
        g.cancelScheduledValues(t);
        g.setValueAtTime(g.value, t).linearRampToValueAtTime(0, t + ms / 1000);
        c.src.node.stop(t + ms / 1000);
        return 1;
    }
    const each = (i, f) => { if (i < 0) channels.forEach(f); else f(chan(i)); };
    function volume(c, v) {
        const old = c.gain;
        if (v >= 0) { c.gain = Math.min(v, 128); if (c.src) c.src.vol.gain.value = level(c); }
        return old;
    }
    function play(i, h, loops, ms) {
        if (i < 0) { i = channels.findIndex(c => !c.src); if (i < 0) return -1; }
        return start(chan(i), h, loops, ms) < 0 ? -1 : i;
    }
    const funcs = {
        Mix_OpenAudio: ["iiiii", () => { for (let i = 0; i < 8; i++) chan(i); return 0; }],
        Mix_CloseAudio: ["v", () => stop()],
        Mix_AllocateChannels: ["ii", n => {
            if (n < 0) return channels.length;
            for (let i = n; i < channels.length; i++) halt(channels[i]);
            channels.length = Math.min(channels.length, n);
            for (let i = 0; i < n; i++) chan(i);
            return n;
        }],
        Mix_LoadWAV: ["jj", load, true],
        Mix_LoadMUS: ["jj", load, true],
        Mix_FreeChunk: ["vj", h => { channels.forEach(c => { if (c.src?.h === h) halt(c); }); bufs.delete(h); }],
        Mix_FreeMusic: ["vj", h => { if (music.src?.h === h) halt(music); bufs.delete(h); }],
        Mix_PlayChannel: ["iiji", (c, h, n) => play(c, h, n, 0)],
        Mix_FadeInChannel: ["iijii", play],
        Mix_HaltChannel: ["vi", i => each(i, halt)],
        Mix_FadeOutChannel: ["iii", (i, ms) => { let n = 0; each(i, c => { n += fadeOut(c, ms); }); return n; }],
        Mix_Volume: ["iii", (i, v) => { let old = 0, n = 0; each(i, c => { old += volume(c, v); n++; }); return n ? Math.trunc(old / n) : 0; }],
        // -1 repeats forever; 0 and 1 both play music once
        Mix_PlayMusic: ["iji", (h, n) => start(music, h, n > 0 ? n - 1 : n, 0)],
        Mix_FadeInMusic: ["ijii", (h, n, ms) => start(music, h, n > 0 ? n - 1 : n, ms)],
        Mix_HaltMusic: ["v", () => halt(music)],
        Mix_FadeOutMusic: ["ii", ms => fadeOut(music, ms)],
        Mix_VolumeMusic: ["ii", v => volume(music, v)],
        Mix_PlayingMusic: ["i", () => music.src ? 1 : 0],
        Mix_SetPosition: ["iiii", (i, angle, far) => {
            const c = chan(i);
            c.pan = Math.sin(angle * Math.PI / 180);
            c.far = 1 - (far & 255) / 255;
            if (c.src) { c.src.pan.pan.value = c.pan; c.src.vol.gain.value = level(c); }
            return 1;
        }],
    };
    const stop = () => { channels.forEach(halt); halt(music); };
    return { funcs, stop };
}

/** `SDL_QueueAudio` devices: PCM the program pushes, played back to back. */
function makeStreams() {
    const devs = new Map();
    let next = 1;
    const now = d => d.ctx.state === "running" ? d.ctx.currentTime : null;
    /** Seconds still to play. With sound still off they pass by the clock, so a program that waits for them goes on. */
    const left = d => {
        const t = now(d);
        if (t === null) return Math.max(0, d.mute - performance.now() / 1000);
        return Math.max(0, d.end - t);
    };
    return {
        devs,
        env: {
            SDL_OpenAudioDevice(_dev, capture, want, got) {
                if (capture) return 0;
                const w = N(want), rate = M.dv.getInt32(w, true), format = M.dv.getUint16(w + 4, true), ch = M.u8[w + 6];
                M.u8.copyWithin(N(got), w, w + 40);
                let ctx;
                try { ctx = new AudioContext({ sampleRate: rate }); } catch { return 0; }
                devs.set(next, { ctx, rate, ch, float: format === 0x8120, bytes: format === 0x8120 ? 4 : 2, end: 0, mute: 0, live: new Set() });
                return next++;
            },
            SDL_QueueAudio(id, data, len) {
                const d = devs.get(id);
                if (!d) return -1;
                const n = Math.floor(len / d.bytes / d.ch), secs = n / d.rate, t = now(d);
                if (!n) return 0;
                if (t === null) { const c = performance.now() / 1000; d.mute = Math.max(d.mute, c) + secs; return 0; }
                const b = d.ctx.createBuffer(d.ch, n, d.rate), p = N(data);
                for (let c = 0; c < d.ch; c++) {
                    const out = b.getChannelData(c);
                    for (let i = 0; i < n; i++) {
                        const at = p + (i * d.ch + c) * d.bytes;
                        out[i] = d.float ? M.dv.getFloat32(at, true) : M.dv.getInt16(at, true) / 32768;
                    }
                }
                const src = new AudioBufferSourceNode(d.ctx, { buffer: b });
                src.connect(d.ctx.destination);
                d.end = Math.max(d.end, t + 0.01); // ran dry: start a little ahead
                src.start(d.end);
                d.end += secs;
                d.live.add(src);
                src.onended = () => d.live.delete(src);
                return 0;
            },
            SDL_GetQueuedAudioSize(id) { const d = devs.get(id); return d ? Math.round(left(d) * d.rate) * d.ch * d.bytes : 0; },
            SDL_ClearQueuedAudio(id) { const d = devs.get(id); if (!d) return; for (const s of d.live) s.stop(); d.live.clear(); d.end = d.mute = 0; },
            SDL_PauseAudioDevice(id, on) { const c = devs.get(id)?.ctx; if (on) c?.suspend(); else c?.resume().catch(() => {}); },
            SDL_CloseAudioDevice(id) { devs.get(id)?.ctx.close(); devs.delete(id); },
        },
    };
}

export function makeMedia({ fs, surface }) {
    let ctx = null;
    const mixer = makeMixer(fs, () => ctx ??= new AudioContext()), streams = makeStreams();
    const all = () => [ctx, ...[...streams.devs.values()].map(d => d.ctx)].filter(Boolean);
    return {
        funcs: { ...makeFonts(fs, surface), ...makeImages(fs, surface), ...mixer.funcs },
        audio: streams.env,
        /** Browsers start sound only during a click or a key press. */
        unlock() { for (const c of all()) if (c.state === "suspended") c.resume().catch(() => {}); },
        stop() { mixer.stop(); for (const c of all()) c.close().catch(() => {}); ctx = null; streams.devs.clear(); },
    };
}
