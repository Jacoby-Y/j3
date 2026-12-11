// Run a console program built for the web in Node: `node run.mjs prog.wasm [args..]`. No window, GL or sound:
// what needs them stops with the name of the missing function. Node 26+ (wasm64 and JSPI).
import fs from "node:fs";
import { Exit, Files, M, makeSys } from "../../../j3c/web/j3sys.js";

const out = (fd, b) => { let at = 0; while (at < b.length) at += fs.writeSync(fd, b, at); };
const files = new Files();
const env = makeSys(files, { vars: { HOME: "/save" }, out, sleep: ms => new Promise(r => setTimeout(r, ms)) });
const mod = await WebAssembly.compile(fs.readFileSync(process.argv[2]));
for (const { name } of WebAssembly.Module.imports(mod)) env[name] ??= () => { throw Error("not in this runner: " + name); };
const x = (await WebAssembly.instantiate(mod, { env })).exports;
M.set(x.memory);
try {
    await WebAssembly.promising(x.j3_main)(0, 0n);
} catch (e) {
    if (e instanceof Exit) process.exitCode = e.code;
    else { console.error(e); process.exitCode = 134; }
}
