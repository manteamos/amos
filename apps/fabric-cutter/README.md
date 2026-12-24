# Fabric cutter

Software for a projector-guided CNC fabric cutter: a projector shows pattern pieces at real size on the
cloth, you arrange them, and a steered knife cuts them out. It runs in the browser and works offline, except
for reading a style from a photo.

    npm install        # once
    npm start          # then open http://localhost:5180 in Chrome or Edge

On Windows you can double-click `start-windows.bat` instead. Keep its window open while you use the app.

To try it without hardware: **Load sample trousers**, **Arrange automatically**, then on the Cut step choose
**Use simulated machine**, **Home**, **Cut**.

## Steps

1. **Pattern**: drafts trousers and shirts from a style and body measurements (below), or opens DXF files using the AAMA / ASTM D6673 garment layers (cut line, notches, grain, fold, drill
   holes, sew lines). Plain DXF drawings work too: closed shapes become cut lines.
2. **Fabric**: a rectangle, an edge traced by clicking (on screen or on the cloth), or found by an overhead
   camera. Flaws, one-way cloth and stripe matching are respected.
3. **Layout**: automatic arrangement along the grain, then drag, turn and nudge. Clashes turn red and block cutting.
4. **Projector**: open the second window on the projector and line up 4 or 9 marks. The app reports the error in mm.
5. **Cut**: dry run with the knife up, then cut. Talks over USB to GRBL-family controllers that have an A axis
   (FluidNC, grblHAL), or saves G-code. Standard Grbl on an Arduino Uno has no A axis and will not work.

## Making a pattern

On the Pattern step: choose the style by hand or press **Read style from a photo**, check the choices, type the
measurements in inches or centimetres, and press **Draft the pattern**. Seam allowances and hems are included.

For cloth folded in half, choose **Folded** and cut, then **Remaining pieces** and cut those from a single layer.

**Always sew a trial in cheap cloth first.** The drafting rules are simple proportional ones and have never been
sewn or fitted on a person. Trousers: fit, pleats, front and back pockets. Shirts and kaftan tops: fit, sleeves,
collar, opening, chest pockets, yoke, hem. Linings, interfacing and embroidery are not drafted.

### Several sizes from one design

Under **Sizes**, say which size your measurements are, tick the sizes to cut, and set how much the chest or waist grows
from one size to the next. Every size is drafted afresh, and its pieces carry the size label through layout and cutting.
**Cut into sizes (Blender)** shows each size laid out as flat, labelled pieces. The other measurements grow in
common proportions (`GROWTH` in `src/core/style.js`); check them against your own size chart.

### Trying it on in Blender

After drafting, press **Try it on (Blender)**. The app sews the main pieces together on a body made from the
measurements and colours the cloth: blue is comfortable, yellow snug, red tight. **Look around it in Blender** opens
the result in 3D. It needs Blender 4.2 or newer, found automatically; if not, set `BLENDER_PATH` in `.env`.

The body is a simple shape, and pockets, collars, cuffs, pleats and cloth type are ignored, so use it to catch big
mistakes, not to approve a fit. The crotch seam reads tight on all trousers so far; whether the pattern or the simple
body causes that is not known until a pair is sewn. Results, which include the measurements, stay in `fittings/`, which Git ignores.
`npm run test:blender` checks that it works with the Blender on this computer.

### Reading photos

This uses the Claude API, which needs internet, a Claude Console account with credit, and one of these:

    ant auth login     # or set ANTHROPIC_API_KEY, ant CLI: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart

To use a key, copy `.env.example` to `.env`, paste the key in and restart the app. Git ignores `.env`; never share it.

The photo, shrunk and without its location data, is sent to Anthropic. Measurements are not. The default model needs
30-day data retention; if it declines a photo, another Claude model answers. Set `STYLE_MODEL` in `.env` to use a
different model. Claude recognises the style, not body sizes, and guesses what the photo does not show.

## Building the machine

Start with [docs/build-plan.md](docs/build-plan.md): four stages with a shopping list for each.
The design figures and safety rules are in [docs/hardware.md](docs/hardware.md).

## Code

| Path | Purpose |
|---|---|
| `src/core/dxf.js` | pattern import |
| `src/core/style.js`, `draft.js` | style choices, measurements and pattern drafting |
| `tools/serve.mjs`, `read-style.mjs` | local server and photo reader |
| `tools/blender.mjs`, `tools/blender/` | virtual fitting (`fit.py`) and pieces by size (`cut.py`) |
| `src/core/nest.js` | automatic layout and exact clash check |
| `src/core/toolpath.js`, `gcode.js` | blade path, corner lifts, overcut, G-code |
| `src/core/homography.js`, `vision.js` | projector and camera mapping, fabric detection |
| `src/core/machine.js`, `virtual.js` | GRBL driver and simulated controller |
| `src/ui/` | operator screen and projector window |

`npm test` runs the core tests; `npm run test:ui` drives the whole app in Chromium (needs Playwright).

## Limits

- **Never run on a real machine, projector or fabric.** Follow the first-run steps in
  [docs/hardware.md](docs/hardware.md).
- The photo reader has been tested against a stand-in for Claude, not yet with real photos.
- Import has been tested on DXF files written for the tests, not on exports from commercial pattern software.
- One layer of cloth. No size grading (`.rul`), pen marking, conveyor feed, or SVG/PDF/HPGL import.
- Projector lens distortion is not corrected; use 9 marks and watch the reported error.
