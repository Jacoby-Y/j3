// `j3c/web/imports.txt` is what the linker lets a web build import; it must be exactly what the runtime has. Then the
// types: every C function the stdlib declares, and every function it gets by name (`glProc`, `SDL_LoadFunction`) and
// calls through a cast, must have the runtime's signature: wasm stops the program on a mismatch.
// `node imports.mjs` checks, `--bless` rewrites the list.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Files, makeSys } from "../../../j3c/web/j3sys.js";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const list = path.join(root, "j3c/web/imports.txt");
const el = () => ({ addEventListener() {}, style: {}, getContext: () => ({}) });
Object.assign(globalThis, { window: el(), document: el(), matchMedia: () => ({ matches: false }), OffscreenCanvas: class { getContext() { return {}; } } });
const { makeSdl } = await import("../../../j3c/web/j3sdl.js");
const { makeGl } = await import("../../../j3c/web/j3gl.js");
const { makeMedia } = await import("../../../j3c/web/j3media.js");
const fsx = new Files();
const env = { ...makeSys(fsx, { vars: {} }), ...makeSdl({ canvas: el(), input: el(), fs: fsx, vars: {}, headless: true }) };
const names = Object.keys(env).sort().join("\n") + "\n";
if (process.argv.includes("--bless")) fs.writeFileSync(list, names);

const bad = [];
if (fs.readFileSync(list, "utf8").replaceAll("\r", "") !== names) bad.push("j3c/web/imports.txt is not what the runtime has: node j3c-bootstrap/tests/web/imports.mjs --bless");

// every .j3 of the stdlib a web build can load
const files = [];
(function walk(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) walk(p); else if (e.name.endsWith(".j3") && !/_(windows|macos|android|win)\b/.test(p)) files.push([p, fs.readFileSync(p, "utf8")]);
    }
})(path.join(root, "j3c/stdlib/j3"));
(function walk(d) { for (const e of fs.readdirSync(d)) if (e.endsWith(".j3")) files.push([path.join(d, e), fs.readFileSync(path.join(d, e), "utf8")]); })(path.join(root, "j3c/editor/src"));

// `use lib` blocks: the runtime has each function, with as many parameters as C gives it
const webFiles = new Set(["sys_web.j3", "sdlcore.j3", "game.j3"]);
for (const [p, s] of files) {
    if (!webFiles.has(path.basename(p))) continue;
    for (const block of s.matchAll(/use lib "\w+" as \w+ \{([\s\S]*?)\n\}/g)) {
        for (const [, name] of block[1].matchAll(/\bfn (\w+)\(/g)) if (!(name in env)) bad.push(path.basename(p) + ": the page has no " + name);
    }
}

// their fields named `open`/`close` hold X11 and Win32 functions
const desktopOnly = new Set(["clipdata.j3", "dragout.j3", "hotkey.j3", "windows.j3"]);

// casts of functions looked up by name
const fnTable = { ...makeGl({ getExtension: () => null }), ...makeMedia({ fs: fsx }).funcs };
const letter = t => {
    t = t.trim().replace(/^\w+:\s*/, "");
    return /^(i8|u8|i16|u16|i32|u32|bool)$/.test(t) ? "i" : t === "f32" ? "f" : t === "f64" ? "d" : t === "" ? "v" : "j";
};
const held = new Map(); // "dir:field" -> names stored in it
const dirOf = p => path.relative(root, p).split(path.sep).slice(0, 4).join("/");
for (const [p, s] of files) {
    for (const m of s.matchAll(/([\w.]+(?:\[\d+\])?)\s*[=:]\s*(?:\w+\.)*(?:glProc|soSym|SDL_LoadFunction|\w*[lL]oad|need|proc|req\w*|get)\((?:\w+,\s*)?(?:soCstr\()?"((?:gl|TTF_|IMG_|Mix_)\w+)"/g)) {
        const k = dirOf(p) + ":" + m[1].split(".").pop();
        held.set(k, (held.get(k) ?? new Set()).add(m[2]));
    }
}
let checked = 0;
for (const [p, s] of files) {
    for (const m of s.matchAll(/([\w.]+(?:\[\d+\])?|\w+\("gl\w+"\))\s+as\s+fn\(([^()]*)\)(?::\s*([\w&]+))?/g)) {
        const direct = m[1].match(/"(gl\w+)"/)?.[1];
        const maybe = direct ? [direct] : [...(held.get(dirOf(p) + ":" + m[1].split(".").pop()) ?? [])];
        const sig = letter(m[3] ?? "") + (m[2].trim() ? m[2].split(",").map(letter).join("") : "");
        const line = path.relative(root, p) + ":" + s.slice(0, m.index).split("\n").length;
        // one field name can hold different functions in different structs: one of them must fit
        if (!maybe.length || desktopOnly.has(path.basename(p))) continue;
        checked++;
        for (const n of maybe) if (!fnTable[n]) bad.push(line + ": the page has no " + n);
        if (maybe.every(n => fnTable[n] && fnTable[n][0] !== sig)) bad.push(`${line}: ${maybe.join("/")} is called as ${sig}, the page has ${maybe.map(n => fnTable[n][0]).join("/")}`);
    }
}
for (const name of new Set(files.flatMap(([, s]) => [...s.matchAll(/"(gl[A-Z]\w+)"/g)].map(m => m[1])))) if (!fnTable[name]) bad.push("the page has no " + name);
console.log(bad.length ? [...new Set(bad)].join("\n") : `web imports: ok (${Object.keys(env).length} functions, ${checked} casts)`);
process.exit(bad.length ? 1 : 0);
