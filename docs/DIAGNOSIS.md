# Diagnosis — from a symptom to a part of the board

*Experimental (`cluster-diagnosis` in `web/lib/domain/features.ts`). It has run against the
simulated cluster only. Read "Not yet measured" before trusting anything it suggests.*

TEST mode's third tab, **CASE**, tracks a fault in a cluster on the bench: a lamp that flickers,
illumination that flickers, a needle that misbehaves, a cluster that restarts or does not answer.
A person looks, taps and measures; the tool reads, drives and keeps the record. The same record
is what the owner's assistant reads and adds to over the Matrix connector (stage 2, below) — the
screen does everything without one.

## What it is, and is not

- It sees **the cluster on the bench**, over the K+DCAN cable. A symptom that shows only in the
  car is a question for the car: its senders, its wiring, the other units. The first step of every
  playbook asks where it happens, and "fine on the bench when driven by command" is a finding
  (`car-side`), not a failure to find one.
- It names a **block** — the supply, the connector, one lamp's circuit, one needle's movement, the
  processor — not a component. There is no map of the board in this repository: no part positions,
  no test points, no expected voltages. Those come from measuring a board (stage 3) and are not
  guessed.
- It **suggests**; a person keeps a suggestion as a finding or does not. Every suggestion and
  every finding lists what was *not* checked.

## The parts

| Part | Where | What it does |
|---|---|---|
| Analogue read | `kombi/reads.ts` `readAnalog`, `runGate.ts` kind `analog` | `0B 0A`, class `read`. KOMBI46 and KOMBI46R only (see below). The reply is shown by position (`A0`, `A1`, …): no byte has a meaning yet |
| WATCH | `kombi/watch.ts` | Not a telegram. The reads the gate allows (inputs, analogue) repeated at an interval for at most 60 s, and counted: which input bits changed and how often, each analogue byte's min and max, the rounds that got no answer and where the line went quiet, and whether IDENT still matches at the end |
| HOLD | `kombi/hold.ts` `holdLamps` | One lamp, or all of them, kept lit for at most 60 s so a person can watch it. Always ends with lamps off — except after STOP, when the session is over and nothing more is sent |
| CYCLE | `kombi/hold.ts` `cycleNeedle` | A needle swept up and back, up to five times, with the same 10° steps and range as CHECKS |
| What a person saw | `kombi/observe.ts` | `steady` `flicker` `dim` `dead` `wrong` `stuck`, with what they were doing at the time: `tap` `flex` `supply-low` `supply-high` `warm` `cold` |
| What a person measured | `kombi/observe.ts` `Measurement` | point, value, unit, conditions |
| The case | `diagnosis/case.ts` | An append-only record. `append` is the one way in |
| The playbooks | `diagnosis/playbooks.ts` | The steps for each of the four symptoms, and which evidence completes a step |
| The rules | `diagnosis/assess.ts` | Evidence → a block, a confidence, the entries it rests on, and what was not checked |
| The store | `diagnosis/store.ts` | IndexedDB database `m35080-cases`, on this device |

Nothing here adds a way to the cluster. HOLD, CYCLE and WATCH call `KombiLink`'s existing
methods, every telegram goes through `mayRun`, and the drives wait — as in CHECKS — for the
variant and for ON THE BENCH. One thing is driven at a time; each ends by itself; STOP ends
everything.

## The case

Entries are only added. Each has an id (`e1`, `e2`, …), a time, and who added it (`screen`, or
`chat` once an assistant can).

| Kind | Holds |
|---|---|
| `mandate` | the symptom, where it happens, the owner's words, which lamp or needle |
| `plan`, `step` | the playbook's steps; a step marked done or skipped |
| `probe` | a read, a watch, a hold or a cycle — failures included — and the conditions it ran under |
| `link` | a CONNECT that failed while the case was open: the code, and where the line went quiet |
| `sighting` | what a person saw, of what, during which probe |
| `measure` | what a person measured |
| `ask`, `answer`, `note` | questions and remarks |
| `fact` | a statement resting on named entries |
| `finding` | a block, a confidence, the entries it rests on, and what was not checked |
| `status` | open or closed |

The rules `append` enforces: a closed case takes nothing but a reopening; a `fact` and a `finding`
must name evidence, the evidence must exist in the case, and only a probe, a link, a sighting, a
measurement or an answer can be evidence; a `finding` must list at least one thing that was not
checked. A case holds no VIN and no chip bytes.

Cases are kept in their own database, apart from the chip records that SYNC uploads, so that a
case cannot travel that way by accident. **A case is never sent to our server.** With ASSISTANT on
(the header's ACW switch, a signed-in owner only), the owner's own assistant reads the case when it
asks, and writes to it; that goes through the Matrix relay, which keeps neither the question nor
the answer, to the service the owner connected. The privacy policy says the same under its
assistant section, and was revised before the link was built.

## The playbooks

| Symptom | Steps | What tells the blocks apart |
|---|---|---|
| A warning lamp flickers | where · analogue · hold that lamp · hold another · hold all · watch · watch while tapping · measure the supply | Only that lamp unsteady and its neighbour steady → that lamp's circuit. All unsteady together, or the analogue values moving with nothing touched → the supply. Steady when driven by command → the car's side |
| The illumination flickers | where · analogue · look at the illumination · hold all · watch · watch while tapping · measure the supply | Everything unsteady together → the supply. The illumination alone → the illumination (low confidence: its input is not wired on this bench) |
| A needle misbehaves | where · analogue · sweep that needle · sweep another · watch · watch while tapping · measure the supply | Only that needle catches and another sweeps cleanly → that needle's movement. Clean on the bench → the car's side |
| It restarts, or does not respond | where · analogue · watch · watch while tapping · hold all · measure the supply | No echo of our own telegram → the cable, and nothing is known about the cluster. Echo and never an answer → the bench wiring first. Answers, drops out, answers again → the cluster is restarting (supply; processor not ruled out) |

Across all four: steady when left alone and moving only when tapped or flexed → a joint (solder,
the connector), not a part.

On a KOMBIR40 the analogue step is left out of the plan.

## PRACTICE

PRACTICE's simulated cluster can have one thing wrong with it — chosen in CASE before CONNECT:
the supply sags, one lamp flickers, one needle catches, or it restarts. A fault shows where a real
one would: in what the cluster answers (the analogue byte sags, an input chatters, a round goes
quiet), and in what a person would *see*, which is never on the wire. So PRACTICE says it beside
the answer buttons — "on a real one you would see → FLICKER" — and the reader presses the button
it names. Cases opened in PRACTICE are marked, and `practice` is added to what every suggestion
did not check. PRACTICE can also be a KOMBIR40, the variant the first real cluster answered as.

`web/test/diagnosisScenarios.test.ts` walks each playbook against each simulated fault and checks
that the top suggestion names the right block — and that a healthy cluster is sent to the car's
side.

## Not yet measured

Everything below is reasoning from BMW's tester logic and from how circuits fail. None of it has
met a real cluster.

1. **The analogue read on a real cluster.** `0B 0A` is in both E46 SGBDs. What each byte of the
   reply is — which one is the supply voltage, at what scale — is not known. The tool shows them
   by position and treats *any* byte moving by more than `ANALOG_MOVE` (4 counts) with nothing
   touched as "the supply moves". That threshold is a guess. To settle it: read with the bench
   supply at two known voltages and see which byte follows.
2. **The analogue read on a KOMBIR40.** Not in the gate's list for that variant. Whether it has
   one is settled the way its other telegrams were — an EDIABAS simulation of its SGBD — before
   the gate lets it through.
3. **The fault memory's layout.** `04 01`'s reply is still shown as bytes. How entries are laid
   out (count, code, frequency) was not found in what has been extracted from the SGBDs, and it is
   not guessed. A decoded fault memory would be evidence for every playbook.
4. **The rules.** `assess.ts` has been checked against the simulator, which was written by the
   same hand. It has not been checked against a board with a known fault.
5. **The conditions.** `tap`, `flex`, `supply-low`, `supply-high`, `warm`, `cold` are recorded as
   the person ticks them; the tool cannot tell whether or how hard. Their safe limits are in
   [`BENCH.md`](BENCH.md) ("Provoking a fault").
6. **The illumination input.** Its pin on X11175 is not confirmed and it is not in the bench
   wiring, so the illumination playbook can only ask how the illumination that is visible looks.
7. **The connector pins**, as everywhere in TEST ([`BENCH.md`](BENCH.md)).
8. **The assistant, end to end.** The tools, their rules and the link are tested against stand-ins
   (a fake socket, a fake relay, the simulated cluster). A real assistant driving a real cluster
   through the deployed relay has not been watched. The first such session should be PRACTICE.

## Stages

| Stage | What | State |
|---|---|---|
| 1 | The analogue read, WATCH, HOLD, CYCLE, the vocabulary, the case, four playbooks, the store, the report (schema 3, `probed`), the CASE tab, PRACTICE faults | this change |
| 2 | An assistant over the Matrix connector (`/mcp/works`, tools named `migration_*`): it reads the case and the cluster's state at any time; it drives only after a person has confirmed ON THE BENCH on the screen, it has read back what it will do, and the person has said yes. It cannot write the chip, permit a new cable, or confirm ON THE BENCH — those have no tool. The VIN is never in a tool's answer | built: the tool table, its rules, the guide and the hello (`web/lib/assist/`), the glue from the tools to the screen's functions (`bench.ts`), the tab's link to the relay (`bridgeClient.ts`, `functions/api/bridge/`) and the header's ACW switch. The relay (`matrix-tsunagi`: `migration` as an app of `/mcp/works`) and the platform (`tsunagi-m-platform`: the scopes `migration.read` and `migration.control`) carry it, and all three are deployed (2026-12-21: the platform, relay 0.30.0, m3's relay entry and the tab key, this ACW build at `74.0db68e5`). **Not yet done on a real cluster with a real assistant end to end** — see "Not yet measured" |
| 3 | A map of the board: blocks, test points, expected values — per variant and hardware number, from measuring a board, each value with when and how it was measured | the shape of a map and its one rule are written and tested (`web/lib/domain/clusterBoard.ts`); **there is no map**, and the screen does not load one yet |

### The board map, and SURVEY

A finding names a block. Where that block is on the board, and what a healthy one reads there, is
a **board map** — and none exists. `clusterBoard.ts` holds only the shape of one and the rule that
keeps a guess out: every point carries the day it was measured, the instrument, and the state the
board was in; a map with one point that lacks them is refused whole. A map is for one variant and
one hardware number (from IDENT), holds no VIN, and until the operator decides where maps are kept
it is a file on the measurer's own machine. A test fails if a map turns up in this repository.

SURVEY is how a map gets made, on a board that works, one point at a time:

1. CONNECT, note the variant and IDENT's hardware number. The supply at a known voltage; nothing
   driven. That is the `state` every point records.
2. Start where the supply enters: the connector's supply and ground pins (unverified pins — see
   [`BENCH.md`](BENCH.md)), then whatever the supply feeds first.
3. For each point: say what it is in your own words, measure it, and write down the value, the
   unit, the day and the meter. One block at a time.
4. A point you are not sure of is left out. A map with five points that were measured is worth
   more than one with fifty that were read off a photo.

An assistant can help here — a photo of the board shown to it in the chat, what to measure next —
but the app sends no photo, and what goes in the map is what the meter said.

### The assistant's tools

`web/lib/assist/tools.ts` is the one table, and `callTool` the one way in. The rules are enforced
by the tab, and `web/test/assistTools.test.ts` removes each one in turn to see the tests fail:

| Rule | How |
|---|---|
| A read-only grant cannot move anything | control tools are not listed for it, and are refused by name |
| A drive needs the owner's word | `migration_drive` without `owner_said` is refused; the word is written to the case before the drive |
| A drive needs ON THE BENCH | refused until a person has ticked it on the screen. No tool ticks it |
| STOP is anyone's | `migration_stop` is in every grant and is never refused |
| What a person saw is theirs | `migration_observe` and `migration_measure` need the person's words |
| The VIN stays in the tab | no tool reads the VIN, the odometer or the EEPROM; `compare` answers EQUAL or DIFFERENT; every answer passes `scrub` |
| Nothing a person must do on the screen | there is no tool that writes the chip, permits a cable, confirms ON THE BENCH, or saves a file |

`hello.ts` is what the tab says to the relay when it connects: every tool with its scope, the
guide, and the answer of `migration_capabilities`. The relay answers `migration_guide` itself from
the guide, so the tab lists no tool of that name.

### The link

ASSISTANT is the header's `ACW` switch, in the ACW build, for a signed-in owner, off until they turn
it on after reading what it sends (`web/components/AiSwitch.tsx`, `web/lib/hooks/useAssistant.ts`).

| Piece | What it does |
|---|---|
| `lib/assist/ticket.ts` | asks this origin for a 60-second ticket, through `ownerApi` like every other send: not before the first-run notice is answered, not without a sign-in |
| `functions/api/bridge/ticket.ts` | mints the ticket (owner, app `migration`, Mainstay, expiry, nonce; HMAC) for an owner only. The key is a Pages secret the platform's CLI installs |
| `functions/api/bridge/socket.ts` | passes the tab's WebSocket to the relay, for an owner only, without the owner's cookie |
| `lib/assist/bridgeClient.ts` | the one socket: opened only with a ticket, only on this origin; says hello; answers each call through `callTool`; waits when another device has the assistant |
| `lib/assist/bench.ts` | the tools' hands: the same hook functions the buttons call. `compare` answers EQUAL / DIFFERENT per chip field and holds no value; `secrets()` lists the VINs the tab knows, for `scrub` |

The relay's grant can only narrow what the tab does: every rule in the table above is checked in
the tab on every call (`web/test/assistLink.test.ts` removes the owner check, the origin check and
the `ownerApi` route in turn and sees a test fail). What the assistant did is said on the control
panel's notice line; while it drives, the line says so and STOP ends it.

Not in the table yet: reconnecting a cable already permitted (the hook opens the browser's port
picker, which needs a person's click), sounding the gong, and the board map (stage 3).

Still the operator's to decide: the tab's name; where a measured board map is kept (this public
repository, or owner-only reference data); whether to add the self-test, display-test and
clear-fault-memory telegrams (each measured on the bench first — today no builder exists for
them); whether cases are ever SYNCed.
