// The C library of a J3 web build: memory, files, time, text formatting. Imported by `j3web.js` (the page) and by
// `j3c-bootstrap/tests/web/run.mjs` (Node). Pointers and C `long`s are BigInts (the module is wasm64), C `int`s numbers.
const N = Number, enc = new TextEncoder(), dec = new TextDecoder();

/** Thrown by `exit`: it unwinds the whole program. */
export class Exit extends Error {
    constructor(code) { super("exit " + code); this.code = code; }
}

/** The module's memory. Views are remade when it grows; nothing else may keep one. */
export const M = {
    mem: null, u8: null, dv: null,
    set(mem) { M.mem = mem; M.views(); },
    views() { M.u8 = new Uint8Array(M.mem.buffer); M.dv = new DataView(M.mem.buffer); },
    str(p) { p = N(p); return p ? dec.decode(M.u8.slice(p, M.u8.indexOf(0, p))) : ""; },
    bytes(p, n) { p = N(p); return M.u8.slice(p, p + N(n)); },
    /** Write `s` and a NUL at `p`, at most `cap` bytes; how many bytes `s` is. */
    put(p, s, cap = Infinity) {
        const b = typeof s === "string" ? enc.encode(s) : s, n = Math.min(b.length, cap - 1);
        if (n >= 0) { M.u8.set(b.subarray(0, n), N(p)); M.u8[N(p) + n] = 0; }
        return b.length;
    },
    /** A NUL-terminated copy of `s` from `malloc`. */
    cstr(s) { const b = enc.encode(s), p = malloc(b.length + 1); M.put(p, b); return p; },
    i32(p, v) { if (p) M.dv.setInt32(N(p), v, true); },
    f32(p, v) { if (p) M.dv.setFloat32(N(p), v, true); },
};

// Pages. `mmap` hands out 4 KiB pages of memory grown in 64 KiB steps; `munmap` keeps them for the next `mmap`
// (wasm memory never shrinks), which zeroes them, as the kernel does.
const PAGE = 4096;
let free = []; // [start, end] byte ranges, sorted, not touching
function giveBack(a, b) {
    let i = free.findIndex(r => r[0] >= a);
    if (i < 0) i = free.length;
    if (i > 0 && free[i - 1][1] === a) { free[--i][1] = b; } else free.splice(i, 0, [a, b]);
    if (i + 1 < free.length && free[i + 1][0] === free[i][1]) { free[i][1] = free[i + 1][1]; free.splice(i + 1, 1); }
}
let fresh = 0; // memory from here on was never handed out, so it is still zero
function pages(n) {
    n = Math.ceil(n / PAGE) * PAGE;
    for (;;) {
        // best fit keeps the big ranges whole
        let best = -1;
        for (let i = 0; i < free.length; i++) {
            const s = free[i][1] - free[i][0];
            if (s >= n && (best < 0 || s < free[best][1] - free[best][0])) best = i;
        }
        if (best >= 0) {
            const r = free[best], at = r[0];
            r[0] += n;
            if (r[0] === r[1]) free.splice(best, 1);
            if (at < fresh) M.u8.fill(0, at, Math.min(at + n, fresh));
            fresh = Math.max(fresh, at + n);
            return at;
        }
        const last = free[free.length - 1], end = M.u8.length;
        const have = last && last[1] === end ? last[1] - last[0] : 0;
        const want = Math.ceil(Math.max(n - have, 1 << 20) / 65536);
        let old;
        try { old = N(M.mem.grow(BigInt(want))); } catch { return 0; }
        if (!fresh) fresh = old * 65536;
        M.views();
        giveBack(old * 65536, old * 65536 + want * 65536);
    }
}

// `malloc`: a free list per power of two, carved from 1 MiB runs of pages; big blocks are pages of their own.
// 16 bytes before each block hold its size class, or the page count of a big one.
const bins = new Array(21).fill(0);
let bump = 0, bumpEnd = 0;
export function malloc(n) {
    n = Math.max(N(n), 1) + 16;
    if (n > 1 << 20) {
        const p = pages(n);
        if (!p) return 0n;
        M.dv.setFloat64(p, n, true);
        return BigInt(p + 16);
    }
    const c = Math.max(5, 32 - Math.clz32(n - 1));
    let p = bins[c];
    if (p) {
        bins[c] = M.dv.getFloat64(p + 16, true);
    } else {
        if (bump + (1 << c) > bumpEnd) {
            bump = pages(1 << 20);
            if (!bump) { bumpEnd = 0; return 0n; }
            bumpEnd = bump + (1 << 20);
        }
        p = bump;
        bump += 1 << c;
    }
    M.dv.setFloat64(p, c, true);
    return BigInt(p + 16);
}
export function mfree(q) {
    if (!q) return;
    const p = N(q) - 16, c = M.dv.getFloat64(p, true);
    if (c > 64) return giveBack(p, p + Math.ceil(c / PAGE) * PAGE);
    M.dv.setFloat64(p + 16, bins[c], true);
    bins[c] = p;
}
function msize(q) { const c = M.dv.getFloat64(N(q) - 16, true); return c > 64 ? c - 16 : (1 << c) - 16; }

// Files: a tree in memory. `"/"` holds the project's shipped folders. The page keeps what the program writes (`keeps`).
const E = { NOENT: 2, BADF: 9, EXIST: 17, NOTDIR: 20, ISDIR: 21, INVAL: 22, NOTEMPTY: 39, RANGE: 34 };
export class Files {
    constructor() {
        this.nodes = new Map([["/", this.dir()], ["/tmp", this.dir()], ["/save", this.dir()]]);
        this.cwd = "/";
        this.fds = new Map();
        this.next = 3;
        /** Absolute paths of the files that came with the page. */
        this.shipped = new Set();
        /** Called with the path of every change the page keeps. */
        this.saved = () => {};
    }
    dir() { return { dir: true, data: null, size: 0, mtime: Date.now() }; }
    abs(p) {
        const out = [];
        for (const s of (p[0] === "/" ? p : this.cwd + "/" + p).split("/")) {
            if (s === "..") out.pop(); else if (s && s !== ".") out.push(s);
        }
        return "/" + out.join("/");
    }
    /** A program's own files stay between visits, wherever they are; temporary ones and changed shipped ones do not. */
    keeps(p) { return !/^\/(tmp|drop|target)(\/|$)/.test(p) && !this.shipped.has(p); }
    touched(p) { if (this.keeps(p)) this.saved(p); }
    /** Add file `p` and the folders it is in. */
    add(p, data, mtime = Date.now()) {
        p = this.abs(p);
        for (let i = p.indexOf("/", 1); i > 0; i = p.indexOf("/", i + 1)) {
            if (!this.nodes.has(p.slice(0, i))) this.nodes.set(p.slice(0, i), this.dir());
        }
        this.nodes.set(p, data ? { dir: false, data, size: data.length, mtime } : this.dir());
    }
    /** The bytes of file `p`, or null. */
    read(p) { const n = this.nodes.get(this.abs(p)); return n && !n.dir ? n.data.subarray(0, n.size) : null; }
    kids(p) {
        const pre = p === "/" ? "/" : p + "/", out = [];
        for (const k of this.nodes.keys()) if (k !== "/" && k.startsWith(pre) && k.indexOf("/", pre.length) < 0) out.push(k.slice(pre.length));
        return out;
    }
    parentErr(p) {
        const up = this.nodes.get(p.slice(0, p.lastIndexOf("/")) || "/");
        return !up ? E.NOENT : !up.dir ? E.NOTDIR : 0;
    }
}

/** C's `%g`. */
function fmtG(v, p) {
    if (!isFinite(v)) return isNaN(v) ? "nan" : v < 0 ? "-inf" : "inf";
    if (v === 0) return Object.is(v, -0) ? "-0" : "0";
    p = p || 1;
    const [m, q] = v.toExponential(p - 1).split("e"), e = +q;
    const trim = s => s.includes(".") ? s.replace(/\.?0+$/, "") : s;
    return e < -4 || e >= p ? trim(m) + "e" + q[0] + q.slice(1).padStart(2, "0") : trim(v.toFixed(p - 1 - e));
}

/** `printf`: `va` is where wasm puts variadic arguments, 4 or 8 bytes each and aligned. */
export function format(f, va) {
    let a = N(va);
    const d = M.dv;
    const i32 = () => { a += 4; return d.getInt32(a - 4, true); };
    const wide = () => { a = (a + 7 & ~7) + 8; return a - 8; };
    return f.replace(/%([-+ 0#]*)(\*|\d+)?(?:\.(\*|\d+)?)?(ll|l|z|hh|h)?([diuxXcsgGfeEp%])/g, (all, flags, w, p, len, k) => {
        if (k === "%") return "%";
        if (w === "*") w = i32();
        if (p === "*") p = i32(); else if (p === undefined && /\./.test(all)) p = 0;
        let s, big = len === "ll" || len === "l" || len === "z";
        if (k === "d" || k === "i") s = String(big ? d.getBigInt64(wide(), true) : i32());
        else if (k === "u") s = String(big ? d.getBigUint64(wide(), true) : i32() >>> 0);
        else if (k === "x" || k === "X" || k === "p") {
            s = (big || k === "p" ? d.getBigUint64(wide(), true) : i32() >>> 0).toString(16);
            if (k === "X") s = s.toUpperCase();
            if (k === "p" || flags.includes("#")) s = "0x" + s;
        } else if (k === "c") s = String.fromCharCode(i32() & 255);
        else if (k === "s") { s = M.str(d.getBigUint64(wide(), true)); if (p !== undefined) s = s.slice(0, +p); }
        else {
            const v = d.getFloat64(wide(), true), n = p === undefined ? 6 : +p;
            if (k === "g" || k === "G") s = fmtG(v, n);
            else if (!isFinite(v)) s = fmtG(v, n);
            else if (k === "f") s = v.toFixed(n);
            else s = v.toExponential(n).replace(/e([+-])(\d)$/, "e$10$2");
            if (k === "G" || k === "E") s = s.toUpperCase();
        }
        if (flags.includes("+") && "dif gGeE".includes(k) && s[0] !== "-") s = "+" + s;
        w = +w || 0;
        if (flags.includes("-")) return s.padEnd(w);
        if (flags.includes("0") && k !== "s") { const neg = /^[-+]/.test(s) ? s[0] : ""; return neg + s.slice(neg.length).padStart(w - neg.length, "0"); }
        return s.padStart(w);
    });
}

/**
 * The C functions, as the module's `env` imports.
 * `o.vars` the environment, `o.out(fd, bytes)` where stdout and stderr go, `o.sleep(ms)` a promise.
 */
export function makeSys(fs, o) {
    let errnoAt = 0n;
    const cstrs = new Map(); // getenv results live as long as the program
    const fail = (e, r = -1) => { M.i32(c.__errno_location(), e); return r; };
    const now = which => which === 0 ? Date.now() : performance.now();
    const c = {
        __errno_location() { return errnoAt ||= malloc(8); },
        exit(code) { throw new Exit(code); },
        _exit(code) { throw new Exit(code); },
        puts(p) { o.out(1, enc.encode(M.str(p) + "\n")); return 0; },
        getenv(p) {
            const k = M.str(p), v = o.vars[k];
            if (v === undefined) return 0n;
            const have = cstrs.get(k);
            if (have && have[0] === v) return have[1];
            const q = M.cstr(v);
            cstrs.set(k, [v, q]);
            return q;
        },
        setenv(k, v) { o.vars[M.str(k)] = M.str(v); return 0; },
        mmap(_a, n) { const p = pages(N(n)); return p ? BigInt(p) : fail(12, -1n); },
        munmap(p, n) { giveBack(N(p), N(p) + Math.ceil(N(n) / PAGE) * PAGE); return 0; },
        malloc, free: mfree,
        calloc(a, b) { const p = malloc(a * b); if (p) M.u8.fill(0, N(p), N(p + a * b)); return p; },
        realloc(q, n) {
            if (!q) return malloc(n);
            const had = msize(q);
            if (N(n) <= had) return q;
            const p = malloc(n);
            if (p) { M.u8.copyWithin(N(p), N(q), N(q) + had); mfree(q); }
            return p;
        },
        strlen(p) { return BigInt(M.u8.indexOf(0, N(p)) - N(p)); },
        memcpy(d, s, n) { M.u8.copyWithin(N(d), N(s), N(s + n)); return d; },
        memmove(d, s, n) { M.u8.copyWithin(N(d), N(s), N(s + n)); return d; },
        memset(d, v, n) { M.u8.fill(v, N(d), N(d + n)); return d; },
        memcmp(a, b, n) {
            a = N(a); b = N(b);
            for (let i = 0; i < N(n); i++) if (M.u8[a + i] !== M.u8[b + i]) return M.u8[a + i] - M.u8[b + i];
            return 0;
        },
        snprintf(buf, n, f, va) { const s = enc.encode(format(M.str(f), va)); if (n) M.put(buf, s, N(n)); return s.length; },
        strtod(p, end) {
            const m = M.str(p).match(/^\s*[-+]?(?:(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?|inf(?:inity)?|nan)/i);
            if (end) M.dv.setBigUint64(N(end), p + BigInt(m ? m[0].length : 0), true);
            if (!m) return 0;
            const t = m[0].trim().toLowerCase();
            return /inf/.test(t) ? (t[0] === "-" ? -Infinity : Infinity) : /nan/.test(t) ? NaN : parseFloat(t);
        },
        // 128-bit product, what clang calls for a multiplication that is checked for overflow
        __multi3(r, al, ah, bl, bh) {
            const u = v => BigInt.asUintN(64, v), v = (u(al) | u(ah) << 64n) * (u(bl) | u(bh) << 64n);
            M.dv.setBigUint64(N(r), u(v), true);
            M.dv.setBigUint64(N(r) + 8, u(v >> 64n), true);
        },

        clock_gettime(which, p) {
            const t = now(which), s = Math.floor(t / 1000);
            M.dv.setBigInt64(N(p), BigInt(s), true);
            M.dv.setBigInt64(N(p) + 8, BigInt(Math.floor((t - s * 1000) * 1e6)), true);
            return 0;
        },
        time(p) { const t = BigInt(Math.floor(Date.now() / 1000)); if (p) M.dv.setBigInt64(N(p), t, true); return t; },
        async nanosleep(p) {
            await o.sleep(N(M.dv.getBigInt64(N(p), true)) * 1000 + N(M.dv.getBigInt64(N(p) + 8, true)) / 1e6);
            return 0;
        },
        j3_tz_offset(ms) { return BigInt(-60 * new Date(N(ms)).getTimezoneOffset()); },

        write(fd, p, n) {
            const b = M.bytes(p, n);
            if (fd === 1 || fd === 2) { o.out(fd, b); return n; }
            const f = fs.fds.get(fd);
            if (!f || !(f.flags & 3)) return fail(E.BADF, -1n);
            const at = f.flags & 1024 ? f.node.size : f.at, end = at + b.length;
            if (end > f.node.data.length) { const d = new Uint8Array(Math.max(end, f.node.data.length * 2)); d.set(f.node.data.subarray(0, f.node.size)); f.node.data = d; }
            f.node.data.set(b, at);
            f.node.size = Math.max(f.node.size, end);
            f.node.mtime = Date.now();
            f.at = end;
            f.dirty = true;
            return n;
        },
        read(fd, p, n) {
            if (fd === 0) return 0n; // no stdin: end of file
            const f = fs.fds.get(fd);
            if (!f || f.node.dir) return fail(E.BADF, -1n);
            const b = f.node.data.subarray(f.at, Math.max(f.at, Math.min(f.at + N(n), f.node.size)));
            M.u8.set(b, N(p));
            f.at += b.length;
            return BigInt(b.length);
        },
        open(pp, flags) {
            const p = fs.abs(M.str(pp));
            let node = fs.nodes.get(p);
            if (node && (flags & 192) === 192) return fail(E.EXIST);
            if (node && node.dir && flags & 3) return fail(E.ISDIR);
            if (!node) {
                const e = fs.parentErr(p);
                if (!(flags & 64) || e) return fail(e || E.NOENT);
                node = { dir: false, data: new Uint8Array(0), size: 0, mtime: Date.now() };
                fs.nodes.set(p, node);
            } else if (flags & 512 && flags & 3) { node.data = new Uint8Array(0); node.size = 0; node.mtime = Date.now(); }
            fs.fds.set(fs.next, { node, path: p, flags, at: 0, dirty: (flags & 576) !== 0, list: null });
            return fs.next++;
        },
        close(fd) {
            const f = fs.fds.get(fd);
            if (!f) return fail(E.BADF);
            fs.fds.delete(fd);
            if (f.dirty) fs.touched(f.path);
            return 0;
        },
        lseek(fd, off, whence) {
            const f = fs.fds.get(fd);
            if (!f) return fail(E.BADF, -1n);
            const at = N(off) + (whence === 1 ? f.at : whence === 2 ? f.node.size : 0);
            if (at < 0) return fail(E.INVAL, -1n);
            f.at = at;
            return BigInt(at);
        },
        fsync(fd) { const f = fs.fds.get(fd); if (!f) return fail(E.BADF); if (f.dirty) fs.touched(f.path); return 0; },
        utimensat(dir, pp, times) {
            const p = fs.abs(M.str(pp)), node = fs.nodes.get(p);
            if (!node) return fail(E.NOENT);
            const [sec, nsec] = times ? [16, 24].map(i => N(M.dv.getBigInt64(N(times) + i, true))) : [0, 0x3fffffff];
            if (nsec === 0x3ffffffe) return 0;
            node.mtime = nsec === 0x3fffffff ? Date.now() : sec * 1000 + nsec / 1e6;
            fs.touched(p);
            return 0;
        },
        getcwd(p, n) { return M.put(p, fs.cwd, N(n)) < N(n) ? p : fail(E.RANGE, 0n); },
        chdir(pp) {
            const p = fs.abs(M.str(pp)), node = fs.nodes.get(p);
            if (!node) return fail(E.NOENT);
            if (!node.dir) return fail(E.NOTDIR);
            fs.cwd = p;
            return 0;
        },
        j3_realpath(pp, out, n) {
            const p = fs.abs(M.str(pp));
            if (!fs.nodes.has(p)) return fail(E.NOENT, -1n);
            const b = enc.encode(p);
            if (b.length > N(n)) return fail(E.RANGE, -1n);
            M.u8.set(b, N(out));
            return BigInt(b.length);
        },
        j3_stat(dir, pp, out) {
            let p = M.str(pp);
            const base = fs.fds.get(dir);
            if (base && p[0] !== "/") p = base.path + "/" + p;
            const node = fs.nodes.get(fs.abs(p));
            if (!node) return fail(E.NOENT);
            [node.dir ? 1 : 0, node.size, Math.floor(node.mtime / 1000)].forEach((v, i) => M.dv.setBigInt64(N(out) + i * 8, BigInt(v), true));
            return 0;
        },
        j3_dirents(fd, buf, n) {
            const f = fs.fds.get(fd);
            if (!f || !f.node.dir) return fail(f ? E.NOTDIR : E.BADF, -1n);
            f.list ??= fs.kids(f.path).map(s => enc.encode(s));
            let at = 0;
            // linux_dirent64: d_reclen u16 @16, d_name @19 and its NUL, 8-aligned
            while (f.list.length) {
                const name = f.list[0], len = 19 + name.length + 1 + 7 & ~7;
                if (at + len > N(n)) { if (!at) return fail(E.INVAL, -1n); break; }
                const r = N(buf) + at;
                M.dv.setUint16(r + 16, len, true);
                M.put(r + 19, name);
                at += len;
                f.list.shift();
            }
            return BigInt(at);
        },
        mkdir(pp) {
            const p = fs.abs(M.str(pp)), e = fs.nodes.has(p) ? E.EXIST : fs.parentErr(p);
            if (e) return fail(e);
            fs.nodes.set(p, fs.dir());
            fs.touched(p);
            return 0;
        },
        rmdir(pp) {
            const p = fs.abs(M.str(pp)), node = fs.nodes.get(p), e = !node ? E.NOENT : !node.dir ? E.NOTDIR : fs.kids(p).length ? E.NOTEMPTY : 0;
            if (e) return fail(e);
            fs.nodes.delete(p);
            fs.touched(p);
            return 0;
        },
        unlink(pp) {
            const p = fs.abs(M.str(pp)), node = fs.nodes.get(p);
            if (!node) return fail(E.NOENT);
            if (node.dir) return fail(E.ISDIR);
            fs.nodes.delete(p);
            fs.touched(p);
            return 0;
        },
        rename(aa, bb) {
            const a = fs.abs(M.str(aa)), b = fs.abs(M.str(bb)), node = fs.nodes.get(a), to = fs.nodes.get(b);
            const e = !node ? E.NOENT : fs.parentErr(b) || (to && to.dir !== node.dir ? (to.dir ? E.ISDIR : E.NOTDIR) : 0)
                || (to && to.dir && fs.kids(b).length ? E.NOTEMPTY : 0) || (node.dir && b.startsWith(a + "/") ? E.INVAL : 0);
            if (e) return fail(e);
            if (a === b) return 0;
            for (const k of [...fs.nodes.keys()]) {
                if (k !== a && !k.startsWith(a + "/")) continue;
                const n = fs.nodes.get(k), dst = b + k.slice(a.length);
                fs.nodes.delete(k);
                fs.nodes.set(dst, n);
                for (const f of fs.fds.values()) if (f.path === k) f.path = dst;
                fs.touched(k);
                fs.touched(dst);
            }
            return 0;
        },
    };
    c.nanosleep = new WebAssembly.Suspending(c.nanosleep);
    for (const f of ["sin", "cos", "tan", "asin", "acos", "atan", "atan2", "sinh", "cosh", "tanh", "exp", "exp2", "log", "log2", "log10", "pow", "floor", "ceil", "trunc", "sqrt", "cbrt", "hypot"]) {
        c[f] = c[f + "f"] = Math[f] ?? (x => 2 ** x);
    }
    c.fabs = c.fabsf = Math.abs;
    c.fmod = c.fmodf = (a, b) => a % b;
    // C rounds halves away from zero, JavaScript up
    c.round = c.roundf = x => x < 0 ? -Math.round(-x) : Math.round(x);
    return c;
}

const TY = { i: 0x7f, j: 0x7e, f: 0x7d, d: 0x7c };
/**
 * `js` as a wasm function of type `sig` (return, then parameters: i i32, j i64, f f32, d f64, v nothing), which a
 * function table takes: a module of one import, exported again.
 */
export function wrap(js, sig) {
    const ps = [...sig.slice(1)].map(c => TY[c]), r = sig[0] === "v" ? [] : [TY[sig[0]]];
    const ty = [1, 0x60, ps.length, ...ps, r.length, ...r];
    const b = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, ty.length, ...ty, 2, 7, 1, 1, 101, 1, 102, 0, 0, 7, 5, 1, 1, 102, 0, 0]);
    return new WebAssembly.Instance(new WebAssembly.Module(b), { e: { f: js } }).exports.f;
}
