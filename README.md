# E46 M35080 /// MIGRATION

<!-- BEGIN:readme-switch — tsunagi-m scripts/readme.mjs --write; do not edit by hand -->
English | [日本語](README.ja.md)
<!-- END:readme-switch -->

<!-- readme: reviewed 0.1.0 -->

Reads, backs up and rewrites the M35080 EEPROM of a BMW E46 instrument cluster, so that its data can be moved to another one, and checks the cluster on the bench once the chip is back. A TSUNAGI///M tool in the MIGRATION category.

## Use it

<!-- BEGIN:readme-open — tsunagi-m scripts/readme.mjs --write; do not edit by hand -->
- ACW build (AGENTS Co-WORKS): <https://e46-m35080-migration-preview.pages.dev/>
- Anyone can use it, free of charge, without signing in.
<!-- END:readme-open -->

- Runs on: a PC, in Chrome or Edge (Web Serial). Phones, Firefox and Safari have no Web Serial.
- Needs, for the chip: an Arduino UNO, a SOP8→DIP8 adapter and a breadboard ([parts and wiring](docs/HARDWARE.md)). For the cluster: a K+DCAN cable and a 12 V supply ([the bench](docs/BENCH.md)). For a file you already have: nothing.
- Without a sign-in: everything below except the CODING definitions and TEST's lamp and input names, which are there once you sign in — or from files of your own.
- No hardware at hand: PRACTICE runs the whole of it against a simulated chip and a simulated cluster.

## With your AI

<!-- BEGIN:readme-ai — tsunagi-m scripts/readme.mjs --write; do not edit by hand -->
- **Matrix connector**: your own AI works together with the ACW build you have open. For people who have bought MOROMI on [MESH](https://m3.tsunagi.app/en/mesh). How to add it: [INSTALL](https://github.com/mushitaro/matrix-tsunagi/blob/main/INSTALL.md).
- **Free MCP server (MIGRATION)**: your AI reads the files you give it and computes from them, on your own computer, with no sign-in: `npx -y matrix-tsunagi mcp migration`
- About MOROMI: [MESH](https://m3.tsunagi.app/en/mesh)
<!-- END:readme-ai -->

- The free server reads a backup of this EEPROM and says what it holds, and compares two. It never changes one, and never prints the VIN.

## What it can do

Anyone, without a sign-in:

- **Read the chip** (1 KB), always twice and compared, and show the odometer, both VIN fields, the checksums and what each address holds.
- **Back it up** to a file. No write is offered before that.
- **Rewrite it, in one plan and one write**: from the chip or from a file (a donor's, or a backup), with bytes changed by hand, the VIN and the mileage. Every byte is read back, and the whole chip is compared with the plan.
- **Prepare a file without a chip** (SAVE EDITED), and write it later.
- **Keep every backup and the result of every write** on the device.
- **Build the bench**: wiring diagrams, a step-by-step guide and parts lists, for the chip and for the cluster.
- **Check the cluster on the bench** (TEST, experimental): read its identification, VIN, odometer, fault memory, inputs and EEPROM; move its needles; light its lamps one at a time; save a report.
- **Track a fault down** (TEST's CASE, experimental): from a symptom — a lamp or the illumination flickering, a needle misbehaving, restarts — to the part of the board. It holds a lamp lit or sweeps a needle while you look and answer, watches the inputs and voltages, and records each suggestion with its evidence and what was not checked. The record is kept on the device and is not sent to our server.
- **Change the coding** (CODING, experimental) inside the same write, with a definition file of your own.

With MOROMI, signed in, also:

- **The coding definitions and TEST's names**, without a file of your own. They are made from BMW's data, so they are served to signed-in owners only.
- **SYNC**: your records in your account, to open on another device. A record of each failure is filed, so that a fault can be looked into.
- **ASSISTANT** (TEST, experimental): your own AI works on the bench with you through the Matrix connector, once you turn on `ACW` in the header, right after the title. It reads the cluster and the CASE record at any time and writes to the record. It lights a lamp or sweeps a needle only after you have confirmed ON THE BENCH on the screen, it has read back what it will move, and you have said yes; anyone can stop it. It cannot write the chip, connect a cable or save a file, and its answers never carry the VIN, the mileage or the EEPROM's contents.

## Safety

- Writes to: the M35080 chip, off its board, through the UNO. To the cluster TEST sends nothing that writes; it moves needles and lights lamps, only after you say it is on the bench.
- Cannot be undone: the mileage. The chip only ever lets it go up, so it cannot be lowered, and a used chip cannot be set to 0 km.
- The mileage and the VIN written must be the true ones of the vehicle. This is a tool for making a replacement cluster tell the truth, not for rolling one back.
- CODING and TEST are experimental: no chip coded this way has been put back in a cluster yet, and TEST's connector pins come from one public source. Check the odometer after fitting and before driving.
- CASE's suggestions have only been checked against a simulated cluster, and it has no map of the board's parts or test points. A suggestion is where to look; measure before deciding a repair.
- Keep the file exactly as it was read as a backup. Use it entirely at your own risk; the app asks you to agree to that before it opens, signed in or not.
- PRACTICE keeps state like the real thing: the simulated chip refuses a lower mileage and holds what you wrote. It cannot rehearse serial faults, cable faults or timing. The files it makes are marked.
- A person grants a new device and writes, on the screen. The AI does not.

## How it works

- The UNO knows nothing but SPI (`firmware/m35080_bridge/`). Every decision — the odometer, the VIN, the checksums, the plan, the safety gates — is in the app.
- `web/lib/domain/job.ts` is the one plan and `useM35080Link.ts` `runWrite` the one write path. `web/lib/kombi/runGate.ts` `mayRun` decides every telegram to a cluster.
- The two cables never meet the same thing: TEST refuses the UNO's port, and the bridge's handshake refuses a K+DCAN cable.
- `web/lib/sync/ownerApi.ts` is the one way to the app's own API; `web/functions/` is the gate (a copy of tsunagi-m3's) and that API, where every query is bound to its owner.

Longer: [how it works, in full](docs/guide.md), [the UNO bench](docs/HARDWARE.md), [the bridge's wire format](docs/PROTOCOL.md), [the cluster bench](docs/BENCH.md), [tracking a fault down](docs/DIAGNOSIS.md), [the coding rules](docs/CODING.md), [development](docs/development.md).

## Development

```bash
cd web && npm install
npm run dev            # http://localhost:5049, what a release draws
npm run test           # token rules → BMW-data guard → ds2-core and Mate checks → vitest
npm run typecheck      # the app, then functions/
npm run gate:verify    # the gate is the canonical one
npm run build          # static export, production identity
npm run build:preview  # the ACW build
npm run serve:out      # look at it: http://localhost:5050
```

Not in this repository: the coding definitions and the lamp and input names (made from BMW's files by `tools/refdata/`, kept outside), and real chip images. The tests that need them skip; a skip is not a pass. Where they go: [docs/development.md](docs/development.md).

## Release

<!-- BEGIN:readme-release — tsunagi-m scripts/readme.mjs --write; do not edit by hand -->
| Environment | Address | What it is |
|---|---|---|
| ACW | <https://e46-m35080-migration-preview.pages.dev/> | The development branch |

Releases follow TSUNAGI///M's `tsunagi-m-release`.
<!-- END:readme-release -->

Deploying is `npm run deploy` only. It refuses unless the project, the gate, the public tree, the clean checkout, `origin/main`, the tests and the build are all right (`web/scripts/deploy.mjs`).

## Privacy

Signed out, the ACW build sends nothing. Files, records and edits stay on the device; the only communication is fetching the app, checking for a new version, and checking whether you are signed in. Signed in, it sends the records you SYNC and a record of each failure, and both can be deleted in the app. The first screen says what is sent, when and why, and nothing goes before you have answered it. Production sends nothing. [Privacy policy](https://m3.tsunagi.app/en/privacy-policy#preview)

Kept on the device: your backups and the result of each write. On a device that was signed in, error records waiting to be sent.

## License and credits

MIT ([LICENSE](LICENSE)). The SPI primitives and the odometer and VIN encoding derive from [`gerchanovsky/m35080_odometer_fix`](https://github.com/gerchanovsky/m35080_odometer_fix) (Unlicense), itself forked from `kaeferfreund/m35080_Read_BitBang`; the jumper colours in the wiring diagram are the ones its comments use. The DS2 frame is E46M3 /// MONITORING's and the cable and link are TSUNAGI///Mate's, both copied byte for byte. Everything else that is someone else's: [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
