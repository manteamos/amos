#!/bin/sh
# Stand-in for Blender in the tests: writes the files fit.py would write.
for out; do :; done
[ -n "$FAKE_FAIL" ] && exit 1
printf 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==' | base64 -d > "$out/front.png"
cp "$out/front.png" "$out/back.png"
echo '{"zones":[{"zone":"Hip","easeMm":-60,"tight":0.9},{"zone":"Crotch seam","easeMm":null,"tight":0}]}' > "$out/result.json"
