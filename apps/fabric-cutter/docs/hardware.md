# Building the machine

A starting design for a 2000 × 1600 mm single-layer cutter. The figures are calculations and rules of thumb,
not measurements from a built machine. Check them against the parts you buy.

> A fast gantry with a powered blade can cause serious injury. The electrical, guarding and emergency-stop work
> needs someone qualified, and a machine used by employees or sold must meet local machinery-safety law.

## What the reel shows

A flat table with a dark porous top, a moving gantry, a motorised blade head, a red laser cross that marks position,
what looks like a marking tool beside the blade, and an overhead projector. The narrator says a laser cuts
the cloth; the footage shows a blade head.

## Parts

| Part | Starting choice | Why |
|---|---|---|
| Frame | Welded steel or heavy aluminium extrusion, levelled | Flatness sets cut quality; aim for ±0.5 mm |
| Bed | Porous felt over a perforated plate, on zoned vacuum chambers | The blade tip runs into the felt; vacuum stops cloth creeping |
| X (length, 2000 mm) | Belt each side, two motors | Keeps the gantry square |
| Y (width, 1600 mm) | Belt, one motor | Light and fast |
| Z | Ballscrew, or air cylinder with a screw-set stop | About 15 mm of lift |
| A (blade angle) | Stepper with belt reduction and a home sensor | Turns the blade along the cut |
| Knife | Oscillating or powered rotary cutting head | A dragged blade tends to pull loose cloth |
| Controller | FluidNC or grblHAL board, 4 axes plus a ganged X motor | Needs an A axis |
| Pointer | Low-power red cross-line laser module | Used to line up the projector |
| Camera (optional) | 1080p USB camera seeing the whole bed | Finds the fabric edge |

Rotary blades leave a longer uncut arc at corners than the straight blade the toolpath assumes, so begin with a
narrow oscillating blade.

## Motion figures

| Setting | X, Y | A |
|---|---|---|
| Drive | 20-tooth, 3 mm belt = 60 mm/turn | 3:1 belt |
| Steps | 1600/turn → **26.667 steps/mm** | 1600 × 3 / 360 → **13.333 steps/°** |
| Cutting speed 12,000 mm/min | 200 turns/min, 5.3 kHz step rate | |
| First-run limits | 6,000 mm/min, 500 mm/s² | 10,000 °/min |

Pull needed: a 15 kg gantry at 3 m/s² takes 45 N plus friction. On a 9.55 mm radius pulley that is about
0.43 N·m, before a safety factor of 2 to 3. Two NEMA 23 motors cover it. Closed-loop motors are worth having, because
a skipped step ruins the piece.

## Projector

The picture must cover the bed's *short* side too. On a 16:9 projector, covering 1600 mm makes the image
2844 mm wide:

| | 1080p | 4K |
|---|---|---|
| One pixel on the cloth | 1.48 mm | 0.74 mm |

Mounting height = throw ratio × 2844 mm: **3.4 m** at 1.2, **1.4 m** at 0.5. Most workshops therefore need a short-throw
model. The projector must be fixed rigidly: a small knock moves the whole picture. The picture only guides
placement. The knife follows the machine's coordinates, so pixel size does not limit cut accuracy.

Turn off the projector's automatic keystone and zoom, and any display scaling, before lining up.

## Safety

- Emergency stops at both ends, wired to **cut motor and knife power directly**, never through this software.
- Knife raised by a spring or air when power is lost.
- Gantry guards or a light curtain that triggers the controller's hold.
- Keep the laser cross to eye-safe Class 2 (under 1 mW).
- The app's *Stop and lift knife* is a normal controlled stop. It needs a working computer and USB cable.

## Coordinates the app expects

- X0 Y0 is the front-left corner of the bed; X runs along the grain, Y across the cloth, both positive.
- **Z0 is the top of the felt.** The knife cuts at Z −0.5 and travels at Z 12.
- A0 points the blade along +X; positive A turns anticlockwise seen from above.
- Store these in work offset G54, and turn on homing, soft limits and hard limits.
- `M3` starts the knife and `M5` stops it.

## First run

1. Remove the blade. Home, then jog 100 mm on each axis and measure. Correct steps/mm until it is exact.
2. Send A to 0, 90 and 180 and check the direction.
3. Measure where the laser cross falls from the knife's centre. Enter it under Machine settings.
4. Line up the projector with 9 marks. Aim for under 2 mm of error, then check the 100 mm grid with a ruler.
5. Tape down paper, fit a pen in the knife holder, lower the speed, and cut the sample. Compare it with the projection.
6. Fit the blade. Press the emergency stop mid-move and confirm the knife stops and lifts.
7. Cut a 200 mm square and a 200 mm circle in scrap. Corners not separating: raise overcut by 0.2 mm. Nicks past the
   corner: lower it. An oval circle: check belt tension and steps/mm.
8. Raise the speed gradually.
