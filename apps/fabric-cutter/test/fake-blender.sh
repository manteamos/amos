#!/bin/sh
# Stand-in for Blender in the tests: writes the files fit.py would write.
for out; do :; done
[ -n "$FAKE_FAIL" ] && exit 1
printf 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==' | base64 -d > "$out/front.png"
cp "$out/front.png" "$out/back.png"
case "$*" in *cut.py*)
  cp "$out/front.png" "$out/size-0.png"; cp "$out/front.png" "$out/size-1.png"
  echo '{"sizes":[{"label":"M","pieces":15},{"label":"L","pieces":15}]}' > "$out/result.json"; exit 0;;
esac
echo '{"zones":[{"zone":"Hip","easeMm":-60,"tight":0.9},{"zone":"Crotch seam","easeMm":null,"tight":0}]}' > "$out/result.json"
