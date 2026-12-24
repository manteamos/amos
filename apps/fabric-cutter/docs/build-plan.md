# Build plan, starting from nothing

Four stages. Each one is useful or teaches something before the next purchase. **Buy one stage at a time.**
Quantities are for the 2000 × 1600 mm bed in [hardware.md](hardware.md) and are calculations, not a proven parts
list. Products named here were found in listings, not tested. Prices are left out unless a listing showed one.

## Stage 1: projector table, cutting by hand

No motors. The app projects the arranged pieces on the cloth and you cut along the lines with a hand rotary cutter.

| Qty | Part | Check before buying |
|---|---|---|
| 1 | Flat table, about 2200 × 1800 mm | Flat within 2 mm; strong enough to carry the machine later |
| 1 | Projector, 1080p or better | Throw ratio × 2844 mm must be less than lens-to-table height |
| 1 | Rigid ceiling or wall mount | No wobble; lens pointing straight down as nearly as possible |
| 1 | Computer with Chrome or Edge and a second video output | |
| 1 | Self-healing mat, hand rotary cutter, steel ruler, 3 m tape | |

**Measure your ceiling first.** For a table 0.85 m high, a throw ratio of 1.2 needs the lens 4.3 m above the floor;
0.5 needs 2.3 m. If the room is too low, cover a smaller area.

In the app, set the bed size, measure the marks with the tape instead of the laser cross, and ignore the Cut step.

**Move on when:** projected 1000 mm measures within 2 mm everywhere, and you have sewn a garment cut this way.

## Low-budget stage 1: 3 m ceiling, trousers and shirts

Use a **1200 × 800 mm table and cut the cloth folded in half**. Each cut gives a matching left and right piece, and the
smaller picture suits an ordinary projector.

With the table at 0.85 m and the lens at 2.85 m there is 2.0 m of throw:

| Projector picture | Widest throw ratio that still fits | One pixel on the cloth |
|---|---|---|
| 1920 × 1080 | 1.40 | 0.74 mm |
| 1280 × 800 | 1.56 | 1.00 mm |
| 1024 × 768 (older office projector) | 1.66 | 1.17 mm |
| 854 × 480 (cheapest mini projectors) | 1.40 | 1.67 mm; too coarse |

The projector's lowest throw ratio must be **at or below** the figure shown. Go by *native* resolution: "1080p support"
only means it accepts the signal. Check that the projector may point straight down, because some lamp models overheat.

One 2440 × 1220 mm plywood sheet makes a 1220 × 800 mm top with material left for the frame.

In the app:

1. Cut step, Machine settings: bed length 1200, bed width 800.
2. Fabric step: length 1200; width is half the cloth width (750 for 1500 mm cloth, 575 for 1150 mm).
3. Pattern step: for each piece marked 2, set the number to 1 and untick the mirror box. The fold makes the second one.
4. For a piece needed only once, cut it from a single layer afterwards.

Trial layout of the sample trousers on folded cloth: from 1500 mm cloth, all but the pocket fit on the table at once;
from 1150 mm cloth, all but the front. Slide the cloth along and cut the rest. In total that used about 1.24 m and
1.91 m of cloth.

Do not order stage 2 parts until this table is earning or saving money. A later machine at this size would also be
smaller and cheaper than the full-size one below.

## Stage 2: small test machine with a pen

Bed about 600 × 600 mm. This proves the electronics, software and blade steering cheaply. The controller, motors,
drivers and power supply are reused in stage 3.

| Qty | Part | Check before buying |
|---|---|---|
| 1 | FluidNC controller with 6 external-driver outputs | Must allow two motors on one axis; the 6x CNC Controller sold by Elecrow lists this |
| 4 | NEMA 23 closed-loop motors with matching drivers (X, X, Y, Z) | About 2 N·m; driver accepts 5 V step/direction |
| 1 | NEMA 17 motor and driver (A, blade angle) | |
| 1 | DC power supply | Voltage and current from the driver datasheets |
| 5 | Limit and home sensors (X left, X right, Y, Z, A) | Inductive or optical |
| 2 | Emergency-stop buttons and a safety relay or contactor | Cuts motor and knife power directly |
| – | Short rails, 3 mm pitch belt, 20-tooth pulleys, extrusion, cable | |
| 1 | Pen holder that turns with the A axis | An off-centre pen shows whether steering is right |

**Move on when:** a 500 mm square measures within 0.5 mm on sides and diagonals, a circle closes, the emergency stop
works mid-move, and ten jobs in a row finish without losing position.

## Stage 3: full-size gantry, still with the pen

| Qty | Part | Check before buying |
|---|---|---|
| 2 | Linear rails, 2500 mm (X) | Leave room for the carriage beyond the 2000 mm bed |
| 1 | Linear rail, 2000 mm (Y) | |
| 6 | Rail carriages | 2 per rail |
| 1 | Gantry beam, about 2000 mm | Stiff and light; whole gantry under 15 kg |
| 15 m | 3 mm pitch belt, 15 mm wide, steel or glass core | X about 5 m each side, Y about 4 m |
| 3 | 20-tooth pulleys, plus idlers and tensioners | |
| 1 | Z slide, about 50 mm | |
| 2 | Cable chains | |
| 1 | Red cross-line laser, Class 2 | |

**Move on when:** the pen lands within 1 mm of the projected line across the whole bed.

## Stage 4: knife and vacuum

| Qty | Part | Check before buying |
|---|---|---|
| 1 | Oscillating knife head | Sold as separate heads, for example Stepcraft OTK-3 or Sorotec EOT-4. Ask the seller how it connects to your controller, what turns the blade, and which blades suit cloth |
| 1 | Perforated bed plate and porous felt, 2000 × 1600 mm | |
| 1 | Vacuum blower with 4 valved zones | High airflow matters more than deep vacuum on cloth. Try one zone before buying |
| 1 set | Guards or light curtain | |

Covering the uncut cloth with thin plastic film helps the vacuum hold. Do not run the knife until the safety items in
[hardware.md](hardware.md) are fitted and tested.

## Build or buy

Complete oscillating-knife fabric machines have been listed at roughly USD 5,000 to 18,000. Total your stage 3 and 4
quotes against that before ordering them. Stages 1 and 2 are worth doing either way.

Sources: [Elecrow 6x controller](https://www.elecrow.com/6x-cnc-controller-for-fluidnc.html),
[Stepcraft OTK-3](https://shop.stepcraft-systems.com/Oscillating-Tangential-Knife-OTK-3),
[Sorotec EOT-4](https://www.sorotec.de/shop/Oscillating-Tangential-knife-EOT-4.html),
[Blue Elephant 1337](https://www.elephant-cnc.com/?p=17134), [AccTek](https://www.acctekgroup.com/?p=12208).
