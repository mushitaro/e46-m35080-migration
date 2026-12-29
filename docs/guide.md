# How it works, in full

What README.md used to hold, moved here as it was written: the two modes, what the chip allows, what
was measured in it, the one write, and the cluster on the bench. "The preview" in it is the ACW
build (its variant is still named `preview`).

This updates the methodology of
[`gerchanovsky/m35080_odometer_fix`](https://github.com/gerchanovsky/m35080_odometer_fix),
which compiled the target VIN and mileage into the sketch as `#define`s and
dumped raw hex to the serial monitor. Here the UNO knows nothing but SPI, and
every decision — the odometer codec, the VIN, backup, restore, the safety gates
— lives in the UI.

```
Browser (Next.js PWA, TSUNAGI ///M)
  THE CHIP     useM35080Link ─ m35080Link ─ bridgeProtocol ─ webSerialTransport
               ═══ USB CDC ═══► Arduino UNO (bridge firmware: frame → one SPI op → reply)
               ─── SPI ───► M35080, off the cluster (SOP8→DIP8 adapter on a breadboard)

  THE CLUSTER  useKombiLink ─ kombiLink ─ mate (the link asks mayRun before every send) ─ mate (the cable)
               ═══ K+DCAN cable, K-line, 9600 8E1 ═══► the cluster on the bench (DS2, address 0x80)
```

The two cables never meet the same thing. The UNO only ever talks to a chip; the K+DCAN cable
only to a cluster. TEST refuses the UNO's port, and a K+DCAN cable picked for the bridge fails
the bridge's handshake.

## The workflow: two modes

**MODE** — the corner at the bottom left of the hub panel, as in TUNER's VE / IDLE — says what
the tool is working on, and so which tabs, which cable, which hub and which PRACTICE
(`web/lib/domain/modes.ts`). The tabs are each mode's procedure, in order; nothing about progress
is stored, it is all derived from the links and the image. The mode holds while the chip is
being written, and while the cluster is in a session (STOP first).

**CHIP** — the M35080 off its board, on the UNO:

| | Step | What happens |
|---|---|---|
| 1 | **SETUP** | The UNO bench: wiring diagram, a seven-step assembly guide, the parts list |
| 2 | **READ** | Read the 1 KB image (twice, compared), decode the odometer and both VIN fields. **BACKUP** before any write |
| 3 | **REWRITE** | The job, in one plan and one write: the **SOURCE** (the chip as it is, or a **FILE**), bytes changed by hand in **HEX**, the **VIN**, the **CODING** *(experimental)* and the **ODOMETER** — or **SAVE EDITED** to keep the result as a file and write it later |
| 4 | **RECORDS** | Every backup, and the image after every write |

Three ways through the same steps, so there is one path to learn:

| To | Do |
|---|---|
| fix the chip that was read | READ → REWRITE, SOURCE **CHIP** → change → WRITE CHIP |
| move a donor's data over | READ → REWRITE, SOURCE **FILE** (the donor's dump) → change → WRITE CHIP |
| prepare a file now, write it later | REWRITE, SOURCE **FILE** → change → **SAVE EDITED**; later READ → REWRITE, SOURCE **FILE** (that file) → WRITE CHIP |

REWRITE opens without a chip, because the third starts there; what it can do without one is
SAVE EDITED. WRITE CHIP appears only after the hub has taken you through CONNECT, READ and
BACKUP — from REWRITE itself, so a file opened there stays open while the chip is read.

**TEST** *(experimental)* — the chip back in its cluster, the cluster on the desk, over the
K+DCAN cable: **BENCH** (the wiring, the parts, the procedure), **CHECKS** (ask it and see what
it answers, move its needles and lamps) and **CASE** (track a fault down from its symptom to a
part of the board).

After a read the tool says **which job this chip allows** rather than leaving you
to work it out: a donor below your target can simply be raised (no new chip), one
above it cannot be lowered at all.

Experimental parts are drawn only in the preview (`web/lib/domain/features.ts` says why each is
not yet a release, and a test pins the release's set) - a release offers the CHIP mode, and
REWRITE without its CODING section. Promoting one is the operator's call.

## The constraint that shapes everything

The secure area `0x00–0x1F` is **hardware-enforced increment-only**. The chip
refuses any `WRINC` that would not increase a register and raises its `INC`
status bit. There is no erase instruction in the part's entire seven-opcode set.

- Mileage can be **raised** on a chip, never lowered.
- **A 0 km reset is impossible on a used chip.** A new one is already at 0 —
  ST ships the first sixteen words as `0000h`, so it has simply never counted.

That design exists to keep recorded mileage truthful. A value written here must
reflect the vehicle's true odometer reading — this is a tool for making a
replacement cluster tell the truth, not for rolling one back.

## What the array holds: the late layout, its checksums, the two VIN fields

For one cluster generation — the "late" layout, both chips measured on this bench — the array
is understood well enough to write into (`web/lib/domain/layout.ts`, numbers and addresses only):

- **Two checksums.** `0x16E = XOR(0x070..0x16D)` and `0x3CD = XOR(0x310..0x3CC)`, with `0x3DF`
  holding the same value as `0x3CD`. An image is recognised as late **by its checksums**, never
  by an address that happens to hold something plausible. REWRITE's SOURCE shows their state,
  and offers FIX CHECKSUMS for a file whose checksums fail; any write that lands inside a
  checksummed region recomputes it in the same plan, and the confirmation shows the checksum
  bytes.
- **Two VIN fields, which are different fields.** `CODED 07A` (late layout only): two letters
  and five BCD digits — the short VIN the cluster's own DS2 reply has the shape of — inside the
  `0x16E` region. `ASCII`: found by a scan (at `0x184` on the V6 chip), matching the
  registration. They can disagree, and the app says DIFFER. REWRITE writes every field the chip
  has — the coded one only on a late image whose checksums already hold, recomputing `0x16E`;
  blanking touches the ASCII field only. Which field the cluster reports is confirmed on the
  bench (TEST).

An image that is not the late layout (the older generation, or a file of unknown origin) is
still read, backed up and rewritten, but no address in it is given a meaning the measurements do
not support, and its coding is not read.

## REWRITE — the job, in one write

Moving a cluster to another car used to be four tabs — RESTORE, REWRITE, CODING, and INSPECT
to edit a file before taking it to RESTORE — with their own plans and writes. It is one job now
(`web/lib/domain/job.ts`), planned in a fixed order and written through the one write path —
each byte written and read back, the whole chip read again and compared with the plan, the
result recorded:

1. **SOURCE** — the standard array (`0x020–0x3FF`) starts as the chip's own, or as a **FILE**'s:
   a donor's dump, a backup, or a file SAVE EDITED made earlier. A file can be opened before
   anything is connected; writing it needs the chip READ. On a blank chip the whole file is
   written; on a used one only the bytes that differ, and writing it again never raises the
   odometer. A file whose standard array is one value repeated (all `FF`, `00`, `A5` — failed
   reads, not clusters) is refused, and so is a late-layout file whose checksums do not hold,
   until **FIX CHECKSUMS** on the SOURCE recomputes them — explicitly, and it can be taken back.
   A chip whose checksums fail is not recomputed over: read it again, or write a good file.
2. **BYTES** — bytes changed by hand in the HEX view's edit bar, on the ones no other part owns:
   not the odometer (ODOMETER), not a VIN field (VIN), and on the late layout not the odometer
   offset, the K-numbers or the checksums. The checksums are sealed again after them.
3. **VIN** — written to every VIN field the source has, as above.
4. **CODING** *(experimental)* — the source's own definition, so a file's coding can be changed
   whatever the chip on the UNO holds — a blank one, or PRACTICE's made-up one.
5. **ODOMETER** — WRINC on the chip, upward only. Never copied from a file: left blank, the
   odometer is kept, and a new chip stays at 0 km, below the car, which syncs it up (the
   reference project's own rule: *"Mileage on new cluser MUST be lower then mileage on your
   car"*).

The checksums are sealed once, after every edit, and one confirmation lists everything that
will be sent: the WRINCs, what the file changes, the bytes changed by hand, the VIN fields, each
coding change, each checksum, and the runs of bytes themselves. The record is `Restore_…` for a
file, `Rewrite_…` otherwise, and its note keeps the source, the bytes, the odometer, the VIN and
each coding change.

**SAVE EDITED** keeps the result as a file instead — `Edited_<VIN>_<km>_<stamp>.bin`, never over
the file it came from, with the SOURCE's own odometer and no WRINC, so it is the same file with
a chip read or without one. Open it later as the SOURCE FILE and write it.

The reference project blanks `0x2E8–0x2EF` as "the VIN". On these chips that address is not the
VIN, so nothing is blanked. The sync to the car's higher mileage — held by the LCM from 09/2001,
the EWS before that — depends on the coding being right. **Check the odometer after fitting and
before driving.** If it still reads 0 km, set a target on REWRITE.

### CODING, inside the job

The coding section reads the source with every E46 cluster coding definition (NCS Expert's
KMBE46M3.Cxx and KMB_E46.Cxx), picks the one it was coded with, and lists it the way NCS Dummy
does: one row per function, in the definition's order, with the option it is set to now and a
choice of the option it will be set to — names in the reader's language, the keyword beside them
(the HEX / CODING switch on REWRITE's work surface). A function that may not be changed says why
in a word where the choice would be. The direct values (the VIN field, the coding index) follow,
read only. Where a function lives — address, mask, raw value — is in the side panel's detail of
the row picked. A definition is chosen only when
every parameter that can tell definitions apart holds one of its options **and** the
definition's coding index is the one the source carries; anything else is a refusal with the
closest fit shown.

A change is planned only when every gate holds: late layout, both checksums holding before the
change, the source's own definition, a parameter with at least two option values whose current
value is one of them, inside `0x070–0x16D` or `0x310–0x3CC`, clear of the odometer, the VIN
field, the K-numbers and the checksums. Only the mask's bits change. With a dump as the SOURCE,
DIFF shows the parameters the dump and the chip hold differently. The rules and the measurements
behind them are in [`docs/CODING.md`](CODING.md). **No chip changed this way has been put
back in a cluster yet**; that is why CODING is experimental.

## TEST — the cluster off the car, on the K+DCAN cable

TEST mode (MODE › TEST) runs the cluster on the desk once its chip is back: it reads what the cluster says (IDENT,
the VIN, the odometer, the fault memory, the inputs, and the EEPROM through the cluster) and shows
it as the cluster answered, sweeps each needle up and back, lights the lamps one at a time for you
to answer SEEN / NOT SEEN, and ends the session with STOP. None of it needs a chip image; when
there is one - a dump (.bin) opened under REFERENCE in CHECKS, else the image read in CHIP mode,
else the newest record - the VIN, the odometer and the EEPROM are also compared with it (the dump
stays in the browser). Nothing is graded: it records what was sent, what the cluster answered
and what you saw, and SAVE REPORT downloads that as JSON (never SYNCed).

The bench, in short (the full procedure, parts and cautions: [`docs/BENCH.md`](BENCH.md);
the one source the app draws from is `web/lib/domain/clusterBench.ts`, and a test holds the
document to it):

| From | To | Carries |
|---|---|---|
| 12 V supply + → **1 A fuse** | +12 V lever connector | everything positive |
| +12 V lever connector | cluster X11175 pins 4, 5 and 6 | KL30, KL15, KL R — on together |
| supply − → ground lever connector | X11175 pin 1 | ground |
| +12 V / ground lever connectors | K+DCAN connector (OBD-II) pin 16 / pins 4, 5 | the cable's power |
| K+DCAN connector pin 7 → 2-port lever connector | X11175 pin 25 | K-line (DS2) |

Wires meet in lever connectors, one node each like a breadboard's rail, and the K+DCAN cable's own
connector is wired pin by pin. There is no ignition switch: the supply's output is the key.

**The X11175 pin numbers, where they sit and their wire colours come from one public source
(bmwgm5) and are unverified** — the app marks them so until they have been checked on a real
cluster. Check every pin with a meter first, keep the fuse in, and never connect the UNO to the
cluster.

Every telegram TEST sends is decided by one function, `mayRun` (`web/lib/kombi/runGate.ts`):
only the listed telegrams, at their exact length for the variant; anything that moves a needle,
lights a lamp or makes a sound waits for the variant (read from IDENT) and for you to confirm the
cluster is on the bench (ON THE BENCH, just above NEEDLES in CHECKS); needles stay within 10–90° and move at most 10° a step. There is no code
at all for the telegrams that would write to the cluster.

### CASE — tracking a fault down

CASE takes a symptom (a warning lamp or the illumination flickering, a needle misbehaving,
restarts or no answer) through a playbook's steps: hold a lamp lit or sweep a needle and say how
it looked, watch the inputs and the cluster's own analogue values for a while — hands off, then
while tapping the board — and measure the supply. From what is in the record it suggests a block
(the supply, the connector, one lamp's circuit, one needle's movement, the car's side) with the
entries it rests on and what was not checked; a person keeps a suggestion as a finding or does
not. It adds one read (`0B 0A`, the analogue block, KOMBI46 / KOMBI46R) and no other telegram:
holding, sweeping and watching are the checks' own requests, through the same gate. Cases stay on
the device and are not sent to our server.

**ASSISTANT** (the `ACW` switch in the header, right after the title; a signed-in owner, ACW build). With it on, the owner's
own AI reaches the open tab through the Matrix connector (`/mcp/works`, tools named `migration_*`):
it reads the cluster and the case at any time, writes to the case, and drives a lamp or a needle
only after a person has confirmed ON THE BENCH on the screen, it has read back what it will move,
and the person has said yes. Anyone stops it. It has no tool for writing the chip, connecting a
cable, confirming ON THE BENCH or saving a file, and no answer carries the VIN, the mileage or the
EEPROM. It is off until switched on, and the switch says first what it sends.

The design, the rules, and what has not been measured: [`docs/DIAGNOSIS.md`](DIAGNOSIS.md).

## Hardware

Full wiring, bill of materials and the bench procedure for the chip are in
[`docs/HARDWARE.md`](HARDWARE.md) — and, in an interactive form, in the
app's SETUP step; for the cluster, in [`docs/BENCH.md`](BENCH.md) and TEST's BENCH view.
Three things that are easy to get wrong on the chip bench:

- **The M35080 is not the standard 25xx pinout.** GND is pin 1, and there is no
  HOLD pin. Only VCC is where you would expect.
- **Use the 150 mil SOP8→DIP8 adapter**, not the 200 mil one.
- **Do not drive it from a 3.3 V board without level shifting.** The chip needs
  4.5–5.5 V; the UNO is natively 5 V, which is why it is the board targeted here.
