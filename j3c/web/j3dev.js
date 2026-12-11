// The page's side of `j3c run --hot --target web`: follows the server (`cmd/webhot.j3`), which serves this file and never
// ships it. Shows a build's progress and its errors over the running program, hands it changed styles, and reloads the
// page for a new build after the program had a chance to save its state (`app.hot`).

const CSS = `
  :host { all: initial; }
  .pill, .sheet { position: fixed; z-index: 2147483647; color: #eee; background: #1c1c22; border: 1px solid #44444f; box-shadow: 0 4px 24px #0008; }
  .pill { right: 12px; bottom: 12px; padding: 6px 12px; border-radius: 99px; font: 13px/1.4 system-ui, sans-serif; pointer-events: none; }
  .sheet { left: 0; right: 0; bottom: 0; max-height: 60vh; display: flex; flex-direction: column; border-width: 2px 0 0; border-top-color: #e5484d; }
  header { display: flex; align-items: center; gap: 12px; padding: 10px 16px 0; font: 600 14px/1.4 system-ui, sans-serif; }
  header span { flex: 1; font-weight: 400; color: #a9a9b5; }
  button { font: inherit; font-weight: 400; color: inherit; background: #2c2c35; border: 1px solid #55555f; border-radius: 6px; padding: 3px 10px; cursor: pointer; }
  button:hover { background: #3a3a45; }
  button:focus-visible { outline: 2px solid #7aa2f7; }
  pre { margin: 0; padding: 10px 16px 16px; overflow: auto; font: 13px/1.5 ui-monospace, Consolas, Menlo, monospace; user-select: text; }
  [hidden] { display: none !important; }
`;

/**
 * Follow the server from a page that runs `build` ("" when it runs none). `app` is the running program, or null:
 * `style(path, bytes)` gives it a changed file, `stop()` resolves once it has saved its state.
 */
export function follow(build, app) {
    const host = document.body.appendChild(document.createElement("div")), root = host.attachShadow({ mode: "open" });
    root.innerHTML = `<style>${CSS}</style><div class="pill" role="status" hidden></div>
        <div class="sheet" role="alert" hidden><header>Build failed <span></span><button>Hide</button></header><pre></pre></div>`;
    const $ = s => root.querySelector(s);
    const pill = s => { $(".pill").hidden = !s; $(".pill").textContent = s; };
    let focus = null, hidden = "", leaving = false;
    // clicks and keys in here are not the program's
    for (const t of ["keydown", "keyup", "paste"]) host.addEventListener(t, e => e.stopPropagation());
    $(".sheet").addEventListener("pointerdown", () => { if (document.activeElement !== host) focus = document.activeElement; });
    $("button").onclick = () => { hidden = $("pre").textContent; $(".sheet").hidden = true; focus?.focus({ preventScroll: true }); };

    const given = new Map(); // style file -> the hash it was given with
    async function styles(list) {
        const now = new Map(list);
        // the list has what differs from the build: one that was given and is gone from it was changed back
        for (const path of given.keys()) if (!now.has(path)) now.set(path, "");
        for (const [path, hash] of now) {
            if (given.get(path) === hash) continue;
            if (hash) given.set(path, hash); else given.delete(path);
            const r = await fetch("/__j3/style?" + encodeURIComponent(path));
            if (r.ok) app.style(path, new Uint8Array(await r.arrayBuffer()));
        }
    }

    async function show(s) {
        if (leaving) return;
        pill(s.busy ? "Building…" : !s.build && !s.error ? "Waiting for a build…" : "");
        if (!s.busy) {
            if (!s.error) hidden = "";
            $("pre").textContent = s.error;
            $("header span").textContent = app ? "The page still runs the last good build." : "Waiting for a fix.";
            $(".sheet").hidden = !s.error || s.error === hidden;
            if (s.build && s.build !== build && !s.error) {
                leaving = true;
                pill("Reloading…");
                await app?.stop();
                location.reload();
                return;
            }
        }
        if (app) await styles(s.styles);
    }

    (function listen() {
        const news = new EventSource("/__j3/news");
        news.onmessage = e => show(JSON.parse(e.data)).catch(console.error);
        news.onerror = () => {
            if (leaving) return;
            pill("j3c is not running. Waiting for it…");
            // browsers differ in whether they try again by themselves
            news.close();
            setTimeout(listen, 700);
        };
    })();
}
