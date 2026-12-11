// Starts a J3 web build: loads the program and its files, gives it its C library (`j3sys.js`) and SDL (`j3sdl.js`),
// and runs it. `index.html` calls `boot`. One that embeds the program elsewhere can too.
import { Exit, Files, M, makeSys } from "./j3sys.js";
import { makeSdl } from "./j3sdl.js";

/** What this browser is missing, or "". */
function missing() {
    if (!("Suspending" in WebAssembly)) return "JavaScript Promise Integration";
    const m64 = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 5, 3, 1, 4, 0]); // one 64-bit memory
    if (!WebAssembly.validate(m64)) return "64-bit WebAssembly memory";
    return "";
}

// --- what the program writes, in IndexedDB

const req = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
async function openSaves(fs) {
    const r = indexedDB.open("j3:" + location.pathname.replace(/[^/]*$/, ""), 1);
    r.onupgradeneeded = () => r.result.createObjectStore("files");
    const db = await req(r), store = mode => db.transaction("files", mode).objectStore("files");
    const s = store("readonly"), [keys, vals] = await Promise.all([req(s.getAllKeys()), req(s.getAll())]);
    keys.forEach((k, i) => { if (fs.keeps(k)) fs.add(k, vals[i].data, vals[i].mtime); });
    const dirty = new Set();
    let timer = 0;
    /** Store everything that changed. */
    const flush = () => {
        clearTimeout(timer);
        timer = 0;
        if (!dirty.size) return Promise.resolve();
        const w = store("readwrite");
        for (const p of dirty) {
            const n = fs.nodes.get(p);
            if (n) w.put({ data: n.dir ? null : n.data.slice(0, n.size), mtime: n.mtime }, p); else w.delete(p);
        }
        dirty.clear();
        return new Promise((ok, no) => { w.transaction.oncomplete = ok; w.transaction.onerror = () => no(w.transaction.error); });
    };
    fs.saved = p => { dirty.add(p); timer ||= setTimeout(() => flush().catch(e => console.error("saving:", e)), 50); };
    addEventListener("pagehide", () => { flush().catch(() => {}); });
    document.addEventListener("visibilitychange", () => { if (document.hidden) flush().catch(() => {}); });
    return flush;
}

// --- the dev server of `j3c run --target web` (nothing of it answers for a shipped page)

async function devServer() {
    if (!/^(127\.0\.0\.1|localhost)$/.test(location.hostname)) return null;
    let env;
    try { const r = await fetch("/__j3/env"); if (!r.ok) return null; env = await r.json(); } catch { return null; }
    let last = Promise.resolve(), queue = [];
    const post = (url, body) => last = last.then(() => fetch(url, { method: "POST", body }).catch(() => {}));
    const send = () => { const q = queue; queue = []; for (const [fd, parts] of q) post("/__j3/log?fd=" + fd, new Blob(parts)); };
    return {
        env: env.env,
        /** With `--hot`: the build this page runs. */
        build: env.build,
        out(fd, b) {
            if (!queue.length) setTimeout(send, 0);
            const t = queue[queue.length - 1];
            if (t && t[0] === fd) t[1].push(b); else queue.push([fd, [b]]);
        },
        file: (name, data) => { send(); return post("/__j3/file?name=" + encodeURIComponent(name), data); },
        exit: code => { send(); return post("/__j3/exit?code=" + code, ""); },
    };
}

// --- a page under `--hot`: a new build asks the program to save and end (`app.hot`), then loads in its place

const HOT = { J3_HOT_QUIT: "/target/.j3hot/quit", J3_HOT_STATE: "/target/.j3hot/state" };
function hotRun(fs, vars) {
    const key = "j3hot:" + location.pathname, was = sessionStorage.getItem(key);
    sessionStorage.removeItem(key); // a reload by hand starts fresh
    // the program looks for style edits only where a project is
    Object.assign(vars, HOT, { J3_ROOT: "/" });
    fs.add("/target/.j3hot");
    if (was !== null) fs.add(HOT.J3_HOT_STATE, Uint8Array.from(was, c => c.charCodeAt(0)));
    let ended;
    const end = new Promise(r => { ended = r; });
    return {
        stopping: false, running: false, ran: false, hurry: null, ended,
        style: (p, b) => fs.add(p, b),
        async stop() {
            this.stopping = true;
            // not started yet: what it was to start with is for the next page
            if (!this.running) { if (was !== null && !this.ran) sessionStorage.setItem(key, was); return; }
            // the file this one started with stays: it may not have read it yet
            fs.add(HOT.J3_HOT_QUIT, new Uint8Array(0));
            this.hurry?.();
            // one with a loop of its own that never calls `app.hotPoll` does not end
            await Promise.race([end, new Promise(r => setTimeout(r, 2000))]);
            const b = fs.read(HOT.J3_HOT_STATE);
            if (b) try { sessionStorage.setItem(key, Array.from(b, c => String.fromCharCode(c)).join("")); } catch (e) { console.warn("state not kept:", e); }
        },
    };
}

/**
 * Run `program` (a `.wasm` URL). `o.canvas`, `o.input` a textarea that takes typed text, `o.files` a list of
 * `[path, bytes]` to load from beside the page, `o.progress(0..1)`, `o.message(text)` for what the player must read.
 * Resolves to the exit code.
 */
export async function boot(program, o) {
    const lack = missing();
    if (lack) {
        o.message("This browser cannot run this program: it has no " + lack + ". Use a current Chrome, Edge or Firefox.");
        return 1;
    }
    const dev = await devServer();
    const vars = { HOME: "/save", LANG: (navigator.language || "en-US").replace("-", "_") + ".UTF-8", ...dev?.env };
    if (matchMedia("(pointer: coarse)").matches) vars.J3_POINTER ??= "coarse";
    const headless = !!(vars.J3_FRAMES || vars.J3_SCREENSHOT || vars.J3_CAPTURE || vars.J3_STEADY);
    const fs = new Files();
    for (const [p] of o.files) fs.shipped.add(fs.abs(p));
    if (dev) fs.add("/target"); // a run in the project folder has one
    const hot = dev?.build === undefined ? null : hotRun(fs, vars);
    if (hot) import("/__j3/dev.js").then(m => m.follow(dev.build, hot));

    const part = { 1: "", 2: "" }, dec = { 1: new TextDecoder(), 2: new TextDecoder() };
    const said = [[], []]; // the last lines of stdout and stderr together, and of stderr
    const keep = (list, s, n) => { list.push(s); if (list.length > n) list.shift(); };
    const say = (fd, s) => { (fd === 2 ? console.warn : console.log)(s); keep(said[0], s, 500); if (fd === 2) keep(said[1], s, 8); };
    const out = (fd, b) => {
        dev?.out(fd, b);
        const lines = (part[fd] + dec[fd].decode(b, { stream: true })).split("\n");
        part[fd] = lines.pop();
        for (const s of lines) say(fd, s);
    };

    // files, the program and the saves, side by side
    const total = o.files.reduce((n, f) => n + f[1], 1);
    let done = 0;
    const add = n => { done += n; o.progress?.(Math.min(done / total, 1)); };
    const fetched = async (url, what) => { const r = await fetch(url); if (!r.ok) throw Error(what + ": " + r.status + " " + r.statusText); return r; };
    const module = fetched(program, program).then(r => WebAssembly.compileStreaming(r.headers.get("content-type")?.startsWith("application/wasm") ? r : new Response(r.body, { headers: { "content-type": "application/wasm" } })));
    const list = [...o.files];
    const lane = async () => {
        for (let f; (f = list.shift());) {
            const b = new Uint8Array(await (await fetched(f[0].split("/").map(encodeURIComponent).join("/"), f[0])).arrayBuffer());
            fs.add(f[0], b);
            add(f[1]);
        }
    };
    let flush = async () => {};
    const saves = headless ? null : openSaves(fs).then(f => { flush = f; }, e => console.warn("saves last only until the page closes:", e));
    const mod = await module;
    await Promise.all([saves, ...Array.from({ length: 8 }, lane)]);
    o.progress?.(1);

    const env = {
        ...makeSys(fs, { vars, out, sleep: ms => new Promise(r => setTimeout(r, ms)) }),
        ...makeSdl({ canvas: o.canvas, input: o.input, fs, vars, headless, hot, table: () => x.__indirect_function_table, gone: o.message }),
    };
    const x = (await WebAssembly.instantiate(mod, { env })).exports;
    M.set(x.memory);
    let code = 0;
    if (hot?.stopping) return 0;
    if (hot) hot.running = hot.ran = true;
    try {
        await WebAssembly.promising(x.j3_main)(0, 0n);
    } catch (e) {
        if (e instanceof Exit) code = e.code;
        else {
            // a trap: wasm's own words and the J3 functions it was in
            code = 134;
            out(2, new TextEncoder().encode(String(e?.stack || e) + "\n"));
        }
    }
    for (const fd of [1, 2]) if (part[fd]) say(+fd, part[fd]);
    const drew = o.canvas.width > 1;
    env.SDL_Quit();
    await flush().catch(() => {});
    if (hot) {
        hot.running = false;
        hot.ended();
        if (hot.stopping) return code;
    }
    if (dev) {
        // what a run writes that its terminal wants: screenshots and captures
        for (const k of ["J3_SCREENSHOT", "J3_CAPTURE"]) {
            const p = vars[k]?.replace(/:\d+$/, ""), b = p && fs.read(p);
            if (b) await dev.file(p, b.slice());
        }
        await dev.exit(code);
    }
    if (code) o.message("The program stopped (code " + code + ").\n\n" + said[1].join("\n"));
    else if (!drew) o.message(said[0].join("\n") || "The program ended.");
    else if (!headless) o.message("The program ended. Reload the page to start it again.");
    return code;
}
