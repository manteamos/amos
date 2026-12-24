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
