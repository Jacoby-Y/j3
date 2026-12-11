Browser builds: `--target web`
==============================

    j3c setup --web                       once: the WebAssembly clang (a wasi-sdk) into the j3c cache
    j3c run --target web                  build, serve on 127.0.0.1, open the default browser
    j3c run --hot --target web            the same, and the page follows your edits (below)
    j3c run --target web --headless --frames 60 --screenshot shot.png
                                          the same in an unseen Edge, Chrome or Chromium; wrap it in `timeout`
    j3c build --release --target web      target/web/, a folder any static web host can serve

The program is the same one: `j3.app`, `j3.game`, `j3.gfx`, `j3.ui`, `.j3ui`, shaders, fonts, images and sound.
`web` is short for `wasm64-unknown-unknown`; put either in `[emit] target` to always build it.

A page needs WebGL 2, 64-bit memory and JavaScript Promise Integration. Current Chrome, Edge and Firefox have them
(Edge and Firefox are tested); any other browser shows a line saying what is missing. Safari is not supported.


The dev loop: --hot
-------------------
`j3c run --hot --target web` builds, opens the page and watches the project until Ctrl+C.

- Edit a `.j3`, `.j3ui`, `.j3s` or `j3.toml`, or a file `[dist] include` ships: it builds again and the page reloads itself,
  about a second later for a UI app. The first build with a new j3c takes longer (10 s or so).
- Edit a `.css` or a `<style>` block: the running page takes it in place, with no build and nothing lost.
- A build error shows over the page and in the terminal. The last good build goes on running; the fix replaces it.
- A reload starts the program fresh unless it keeps its state with `app.hot(save, load)`, the same two functions as on a
  desktop (`j3c doc j3ui`, hot reload). Reloading by hand, or after a crash, always starts fresh. Saved files stay.
- A program with its own main loop calls `app.hotPoll()` each frame and leaves when it is true; else it is dropped
  after 2 s without its state.
- You can leave the page open when j3c stops. It reconnects when j3c starts again, instead of opening one more tab.
  Any browser on this computer can open the address, `localhost` too, and several at once. Other devices cannot.
- With `--headless` it ends after J3_WEB_SECS with code 0. None of this is in `target/web/` after `j3c build`.


What is shipped
---------------
target/web/ holds index.html, the j3*.js runtime, <name>.wasm, the `[dist] include` files and j3files.json, the list
of them. All of them are downloaded before `main` starts, so `io.readFile("assets/x.png")` works as on a desktop, and
the size of `[dist] include` is the loading time.

    [dist]
    include = ["assets"]        # default: whichever of assets, scripts, scenes, locales exist
    build_outputs = ["zip"]     # --release also writes target/dist/<name>-web.zip, index.html at its root (itch.io)

- A file that is not in `include` does not exist in the page. Ship every font: there are no system fonts.
- Opening index.html from disk (file://) does not work: browsers load modules only from a server.
  `j3c -e web serve target/web` is one.
- `j3c setup --web` does nothing for the desktop builds, and they need nothing from it.


What is saved
-------------
Files the program writes are kept in the browser (IndexedDB) and are there at the next visit, per site: `save.userDir`,
`j3.data.save` and relative paths all work. Not kept: /tmp, files the page ships (they come from the server again), and
anything from a `--headless` run. A player who clears the site's data clears the saves.


What is different in a browser
------------------------------
- A browser build has only one thread: `thread.spawn` runs its function before it returns and a `Pool` runs each job when it is submitted, so
  code that only hands work over still works, without the speed. Waiting for something another thread would do
  panics. Give long loads a few steps per frame (`splash.tick()`), or the page freezes meanwhile.
- A window is the page, so its size is the browser's, moves and other window settings do nothing.
- Sound, mouse capture, fullscreen and the clipboard start at the player's first click or key: browsers require it.
  Escape always frees the mouse.
- `game.init` (the SDL 2D renderer) draws with GL here; pictures are the same.
- Text is drawn by the browser, with nearly the same widths and slightly different edges: keep separate goldens.
- Reading through a null pointer does not crash. Find those bugs in a desktop run first.
- Deep recursion ends sooner, with the browser's "too much recursion" error.
- Game code is about 1 to 6 times slower than a native release build. Build with `--release` before measuring.
- There are no arguments for the program: `j3c run --target web -- x` warns and drops them. The environment it sees
  is J3_*, SDL_* and those named in J3_WEB_ENV=A,B.

Not there at all; the calls return what they do on any platform without them: `j3.net.*`, `j3.proc`, `j3.term.pty`,
global hotkeys, dragging files out, single instance, loopback capture, Steam.


C libraries
-----------
A page has no C libraries. `use lib` can name only the libc and SDL2 functions `j3.*` itself calls (the runtime has
them in JavaScript); any other is a link error, `undefined symbol: NAME`. `[link] libs` is ignored. Put such code
behind `sys.PLATFORM`, in a module the web build does not call.


Environment
-----------
    J3_WASM_CLANG   another clang with the WebAssembly backend, wasm-ld beside it (else the one from setup)
    J3_BROWSER      the browser for --headless (a path; Firefox works too)
    J3_WEB_SECS     --headless gives up after this many seconds (default 120, exit code 124; with --hot 0)
    J3_WEB_ENV      more variables to pass to the program, comma separated
`j3c doctor` shows whether the toolchain is there. `j3c -e web --help`: serve or run a folder that is already built.
