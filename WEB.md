# J3 in the browser

Status: **steps 1 to 6 are built** (2026-12-10). Every project in `examples/` builds and starts for the web; what
each does there is in the table below. How to use it: `j3c doc web`. This file is for whoever works on it: how it is
made, what was checked, what is left.

```sh
j3c setup --web                    # once: the WebAssembly toolchain
j3c run --target web               # build, serve on localhost, open the browser
j3c run --hot --target web         # the same, and the page follows your edits
j3c build --release --target web   # target/web/; with [dist] build_outputs = ["zip"] a zip for itch.io
```

## How it works

```
game.j3 ──j3c──▶ LLVM text ──clang + wasm-ld──▶ game.wasm ─┐
                                                           ├─▶ target/web/ (static files, any host)
          j3c/web/*.js: SDL2, GL, libc over browser APIs ──┘
```

| Part | Where |
|---|---|
| Toolchain: wasi-sdk 34, only its `clang` and `wasm-ld` (the llvm-mingw clang has no WebAssembly) | `toolchain/setup.j3` (pins), `toolchain/web.j3` (which clang, link flags) |
| Target `web` = `wasm64-unknown-unknown`; entry symbol `j3_main` | `base/triple.j3`, `backend/llvm/entry.j3` |
| The page: what goes into `target/web/` and the zip | `dist/web.j3`, `dist.j3` `webZip` |
| Dev server, `run --target web`, headless browser | `cmd/web.j3` |
| `--hot`: watch, rebuild, tell the pages | `cmd/webhot.j3` (with the scanner of `cmd/hot.j3`); the page's side is `j3c/web/j3dev.js` and `hotRun` in `j3web.js` |
| The runtime in JavaScript | `j3c/web/`: `j3web.js` start, `j3sys.js` libc and files, `j3sdl.js` window and input, `j3gl.js` WebGL 2, `j3media.js` fonts, images, sound |
| Stdlib side | `sys_web.j3`, `threadsys_web.j3`, `thread.j3` (runs jobs inline), `game/draw.j3`, `game/window.j3` |

Decisions worth knowing before changing something:

- **64-bit wasm**, because J3 assumes 8-byte pointers everywhere.
- **The main loop stays a loop.** JSPI suspends wasm inside `SDL_GL_SwapWindow`, `SDL_Delay`, `SDL_WaitEventTimeout` and `nanosleep`.
- **No C runtime.** Every C function is an import that a JavaScript function answers. `j3c/web/imports.txt` lists
  them and the linker refuses any other, by name. GL, TTF, IMG and Mix functions are fetched by name at run time;
  a wrong signature there traps only when called, so `tests/web/imports.mjs` compares them with the stdlib's casts.
- **Files are all loaded before `main`**, into memory; what the program writes goes to IndexedDB.
- **`--hot` reloads the page** rather than swapping wasm in it: a page has to start from nothing anyway, and that is under
  a second. Pages hold a Server-Sent Events connection; every message is the whole state (build hash, error, changed
  styles), so one that reconnects or misses some is right again with the next. State goes through `app.hot` as on a
  desktop: the page makes the quit file in its memory, waits for the program to end and keeps its save file in `sessionStorage`.
- **Built into `j3c`**, not a `j3web` package as `plans/04-web.md` had decided (that plan is deleted; git has it).

## What each example does

Headless Edge against a native run of the same frame. PSNR: over 30 dB looks the same, and the differences are text edges.

| Example | In the browser |
|---|---|
| `3d-editor-scene` | same picture (57 dB in Edge, 96 dB in Firefox) |
| `editor_village` | same picture (41 dB); walking runs at 100 fps on this PC |
| `big_ui_test` | all 19 pages; `J3_STEADY` finds no leaks |
| `desk-app` | 5 golden states 35 to 42 dB; its self-test passes |
| `ui_app_compare/j3` | works |
| `j2_script` | arena golden 43 dB; its self-test passes. `[dist] include` lacked `assets`, so no packaged build had its font: fixed |
| `gallery` | works (33 dB) |
| `scripted` | prints what it prints natively |
| `terminal` | starts and ends cleanly, but there is no shell in a browser, so it has nothing to show |
| `openrouter-chat` | prints its usage text: it needs arguments and the network |

## Also checked

- `speculative/01` to `07` and 18 of `speculative/lang`: the same output as native (`tools/ci/web.sh`, 25 files).
- `--hot` by hand and by script: 45 edits 0.3 to 2 s apart all kept the program's state; a UI app rebuilds in 0.3 to 0.8 s;
  an idle watcher takes about 5% of one core.
- By hand in a real browser with the real GPU: typing, clicking, resizing, saves after a reload, music and sounds, drag to look.
- The release zip from a plain static server, in a subfolder.
- `j3c setup --web`, build and zip on Windows and on Ubuntu (WSL).
- Native builds are unaffected: with the same stdlib, the old and new compiler print identical LLVM text for 161 programs.

- `diff.sh` text gates on Ubuntu, against the commit before this work: only help, doc and changed stdlib text differ, and the
  expected files have those changes. Many `tool` and `llvm` expected files were out of date before and still are.
- Unit tests on Windows: the same 41 fail with and without this work (shell tools, symlinks and paths of a Linux host).

## Not checked

- The `run` and `bc` gates and the unit tests on Linux: the Ubuntu here has no clang or SDL2.
- Real mouse lock (the test browser refused it), gamepads, touch, IME, file drop, fullscreen, clipboard: written, not tried on real hardware.
- Safari and phones. Safari is not supported.
- The CI job (`.github/workflows/ci.yml`, "Browser builds"): its script passes here, it has not run on GitHub.

## Left, only if needed

| Trigger | Work |
|---|---|
| Safari or iPhone players matter | A second file made with Binaryen's `--memory64-lowering`, and `--asyncify` if Safari lacks JSPI. Not tested yet |
| A game needs the network | `j3.net.http` over `fetch`, then WebSockets. Raw TCP and UDP are impossible |
| A game needs threads | Shared memory and workers; the host must then send COOP/COEP headers |
| Downloads get too big | Load assets on demand; `wasm-opt -Oz`. Code is 105 to 370 KB compressed for the examples |
| CPU-heavy code is too slow | Measured 1 to 6 times slower than native (step 0). Try the memory64 lowering |

## When something is added to the stdlib

A new C, SDL or GL function in `j3.*` needs a JavaScript version, or web builds that reach it fail to link with
`undefined symbol: NAME`. Add it in `j3c/web/`, run `node j3c-bootstrap/tests/web/imports.mjs --bless`, rebuild `j3c`.
Unset pointers do not crash in wasm (address 0 is readable), so find those natively.
