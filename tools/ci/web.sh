#!/bin/sh
# Browser builds (`j3c doc web`), headless in Chrome, Edge or Chromium (J3_BROWSER=path for another): language samples
# must print what they print natively, a scene must draw, the zip must hold a page. Needs `j3c setup --web` and node.
# Exit 1 if any failed. J3C=path/to/j3c (default j3c-bootstrap/target/j3c).
set -u
root=$(cd "$(dirname "$0")/../.." && pwd)
cd "$root" || exit 2
budget=$(( $(nproc) / 2 )); [ "$budget" -ge 1 ] || budget=1
export J3_JOBS=${J3_JOBS:-$budget}
j3c=${J3C:-$root/j3c-bootstrap/target/j3c}
[ -x "$j3c" ] || { echo "web.sh: no j3c at $j3c (./build.sh)" >&2; exit 2; }
out=$root/target/web-ci
rm -rf "$out"; mkdir -p "$out"
fail=0
bad() { echo "FAIL $1"; fail=1; }

node j3c-bootstrap/tests/web/imports.mjs || bad "imports.txt"

# each sample as a project of its own (`--target` needs one); extend has part files, embed a file beside it,
# boxed_closures counts jobs run by other threads, shader prints nothing
mkdir -p "$out/s/src"
printf '[package]\nname = "sample"\n' > "$out/s/j3.toml"
for f in speculative/0[1-7]_*.j3 speculative/lang/*.j3; do
  case $f in */extend.j3|*/embed.j3|*/boxed_closures.j3|*/shader.j3) continue;; esac
  cp "$f" "$out/s/src/main.j3"
  timeout 120 "$j3c" run --headless "$out/s" > "$out/native.txt" 2> "$out/log.txt" < /dev/null; n=$?
  timeout 120 "$j3c" run --target web --headless "$out/s" > "$out/web.txt" 2> "$out/log.txt" < /dev/null; w=$?
  diff --strip-trailing-cr "$out/native.txt" "$out/web.txt" > "$out/diff.txt"; d=$?
  if [ $n -eq 0 ] && [ $w -eq 0 ] && [ $d -eq 0 ] && [ -s "$out/web.txt" ]; then echo "ok   $f"
  else bad "$f (exit $n natively, $w in the browser)"; head -10 "$out/diff.txt"; tail -5 "$out/log.txt"; fi
done

for e in 3d-editor-scene desk-app; do
  if timeout 300 "$j3c" run --target web --headless --frames 30 --screenshot "$out/$e.png" "examples/$e" > "$out/log.txt" 2>&1 < /dev/null \
    && [ "$(wc -c < "$out/$e.png")" -gt 10000 ]; then echo "ok   examples/$e"
  else bad "examples/$e"; tail -10 "$out/log.txt"; fi
done
[ $fail -eq 0 ] && echo "web: all passed"
exit $fail
