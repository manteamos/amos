# Fabric cutter

Software for a projector-guided CNC fabric cutter: a projector shows pattern pieces at real size on the
cloth, you arrange them, and a steered knife cuts them out. It runs in the browser, has no dependencies,
and works offline.

    npm start          # then open http://localhost:5180 in Chrome or Edge

To try it without hardware: **Load sample trousers**, **Arrange automatically**, then on the Cut step choose
**Use simulated machine**, **Home**, **Cut**.

## Steps

1. **Pattern**: opens DXF files using the AAMA / ASTM D6673 garment layers (cut line, notches, grain, fold, drill
   holes, sew lines). Plain DXF drawings work too: closed shapes become cut lines.
2. **Fabric**: a rectangle, an edge traced by clicking (on screen or on the cloth), or found by an overhead
   camera. Flaws, one-way cloth and stripe matching are respected.
3. **Layout**: automatic arrangement along the grain, then drag, turn and nudge. Clashes turn red and block cutting.
4. **Projector**: open the second window on the projector and line up 4 or 9 marks. The app reports the error in mm.
5. **Cut**: dry run with the knife up, then cut. Talks over USB to GRBL-family controllers that have an A axis
   (FluidNC, grblHAL), or saves G-code. Standard Grbl on an Arduino Uno has no A axis and will not work.

## Building the machine

Start with [docs/build-plan.md](docs/build-plan.md): four stages with a shopping list for each.
The design figures and safety rules are in [docs/hardware.md](docs/hardware.md).

## Code

| Path | Purpose |
|---|---|
| `src/core/dxf.js` | pattern import |
| `src/core/nest.js` | automatic layout and exact clash check |
| `src/core/toolpath.js`, `gcode.js` | blade path, corner lifts, overcut, G-code |
| `src/core/homography.js`, `vision.js` | projector and camera mapping, fabric detection |
| `src/core/machine.js`, `virtual.js` | GRBL driver and simulated controller |
| `src/ui/` | operator screen and projector window |

`npm test` runs the core tests; `npm run test:ui` drives the whole app in Chromium (needs Playwright).

## Limits

- **Never run on a real machine, projector or fabric.** Follow the first-run steps in
  [docs/hardware.md](docs/hardware.md).
- Import has been tested on DXF files written for the tests, not on exports from commercial pattern software.
- One layer of cloth. No size grading (`.rul`), pen marking, conveyor feed, or SVG/PDF/HPGL import.
- Projector lens distortion is not corrected; use 9 marks and watch the reported error.
