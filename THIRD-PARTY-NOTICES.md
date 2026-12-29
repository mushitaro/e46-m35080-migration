# Third-party notices and data provenance

This file records what this project depends on, what it is derived from, and what is
deliberately kept out of the repository.

**This is a record of facts, not legal advice.**

The code in this repository is MIT (`LICENSE`, Copyright (c) 2026 TSUNAGI). That licence
covers the code. It does not cover, and cannot relicense, anything in §3.

---

## 1. Dependencies

### 1.1 Shipped in the app (`web/`)

| Package | License | How it reaches a user |
|---|---|---|
| next, react, react-dom | MIT | bundled into the static export |
| lucide-react | ISC | bundled (the icons the UI draws) |
| Inter, JetBrains Mono (through `next/font/google`) | SIL OFL 1.1 | downloaded at build time and self-hosted in the export |
| tailwindcss, @tailwindcss/postcss | MIT | build time; its output is the shipped CSS |

Exact versions are in `web/package.json` and `web/package-lock.json`.

### 1.2 Build and test only (not shipped)

typescript (Apache-2.0), vitest (MIT), @types/* (MIT), @cloudflare/workers-types
(MIT OR Apache-2.0, types only). Wrangler is run through `npx` for local development and
deployment and is not a dependency.

The preview's Pages Functions (`web/functions/`) are this repository's own code. The owner
gate in `web/functions/_owner-gate/` and `web/lib/sync/owner-sync.ts` are byte-for-byte
copies of `tools/owner-gate` in tsunagi-m3 (MIT, same author); `npm run gate:verify` checks
that they have not drifted.

### 1.3 What the app talks to

The Arduino UNO bridge, over Web Serial. Nothing else in the production build: no API, no
analytics, no third party.

The ACW build (AGENTS Co-WORKS; its variant is `preview`) is open to everyone. It asks its own
origin whether this browser is signed in (`/_gate/status`), and sends nothing else unless it is:
signed in as an owner who holds `owner_preview` on m3.tsunagi.app, it also talks to
`/api/sessions` (the chip records the owner chooses to SYNC: the 1 KB image, the short VIN, the
odometer reading, the kind of record, its parent, its note and whether it was PRACTICE) and
`/api/diagnostics` (error records the app sends by itself when an operation fails). They are stored
per owner in Cloudflare D1. What is sent, and for how long, is disclosed before first use by the
build's own first-run dialog, together with a link to the privacy policy
(<https://m3.tsunagi.app/en/privacy-policy#preview>), which it also links from its header. Nothing
is asked or sent until that dialog has been answered.

Signed in, it also READS `/api/ref/kombi-coding` and `/api/ref/kombi-names` — the reference data
CODING and TEST use (3.3), which nobody else is served. Nothing is sent to get them but the request
itself.

The ACW build's TEST tab talks to an instrument cluster through the owner's K+DCAN cable,
over Web Serial. Its report is a file the owner downloads; it is never sent anywhere.

---

## 2. Code this project builds on

The SPI primitives and the odometer / VIN encoding derive from
[`gerchanovsky/m35080_odometer_fix`](https://github.com/gerchanovsky/m35080_odometer_fix),
which states the Unlicense, and which was itself forked from
`kaeferfreund/m35080_Read_BitBang`. The jumper colours in the wiring diagram are the ones
that repository's comments use, so the two can be compared side by side.

`web/packages/ds2-core/` is a vendored copy of `packages/ds2-core` from
[`mushitaro/E46M3-Monitoring`](https://github.com/mushitaro/E46M3-Monitoring) (MIT, the same
author). Only the simulated cluster uses it, in PRACTICE and in the tests: its scripted serial port and
frame. Nothing a real cluster is sent or answers passes through it. It is copied, never edited: `web/packages/VENDOR.json` records the upstream commit and a
hash of every file, and `web/scripts/verify-ds2-core-sync.mjs` (run by `npm run test`) fails when
the copy and the record disagree.

`web/packages/mate/` is a copy of the `mate-tsunagi` repository (MIT, the same
author): the USB cable and the link on it - one exchange at a time, waiting, repeats, recovery -
without any protocol. Its `PROVENANCE.md` says where each file and each number comes from.

`web/packages/ds2-next/` is a copy of seven files of `ds2-next/` in the `E46M3-Monitoring-data`
repository (the same author): the DS2 frame, the read requests, and what an E46 cluster is like to
talk to. It was written from descriptions of BMW's own diagnosis files, without the link code this
project used before. `web/scripts/verify-line-sync.mjs` (run by `npm run test`) holds both copies to
the commit and the hashes in `web/packages/VENDOR.json`.

---

## 3. Not in this repository

This repository is public. `scripts/check-public-tree.mjs` — run by the pre-commit hook
(`npm run hooks:install` in `web/`), by CI and by `npm run deploy` — refuses a tree that
tracks any of the following.

### 3.1 Chip images from a real car

An M35080 image holds a car's odometer and the last seven characters of its VIN. The app
reads them from the owner's own chip, or opens a `.bin` the owner has on disk; they live in
that browser's IndexedDB and in the files the owner downloads, and nowhere else unless the
owner presses SYNC in the preview. No real image is committed: `.bin` files are refused by
the check, and every image the tests use is built in code from made-up values.

`.diagnostics/` (the bench's chip baselines, probe scripts and the UNO's previous flash) is
gitignored for the same reason.

### 3.2 VINs

A full VIN is refused by the check (`WBS` followed by fourteen VIN characters). The one
full VIN in the tests, `WBSXX00000AB12345`, is made up and is listed in
`.public-tree-allow`. The short VINs in the tests and comments are not from any car this
project has handled: `KT17727`, `KP83884` and `AW72288` are the examples published in the
upstream [`gerchanovsky/m35080_odometer_fix`](https://github.com/gerchanovsky/m35080_odometer_fix)
(its README and sketch), and `ABC12345` / `CD67890` are made up. The bench chip's own VIN
was replaced with `ABC12345` before the first public commit.

### 3.3 BMW data

No BMW software or data is in this repository or in any build of it: no NCS Expert or SGBD
files, no SGBD dumps, no coding definitions, no keyword tables, no job, lamp, input or fault
names, no factory images. They are BMW's, and not ours to publish.

What IS here are facts about the wire, each with a comment saying where it was read: the DS2
control bytes, argument positions and scaling TEST sends to the cluster, which bits of a lamp
byte exist, and the range rule that tells KOMBI46 from KOMBI46R (`web/lib/kombi/`) — and, as
code, the record format of NCS Expert's files (`tools/refdata/cabd.py`), whose tests use
invented names.

The data CODING and TEST need — every E46 cluster coding definition, and names for its
keywords, lamps, inputs and faults in Japanese and English — is built OUTSIDE the tree by
`tools/refdata/gen_refdata.py` from the operator's own NCS Expert and SGBD files and a private
terms repository. The operator uploads it to a private Cloudflare R2 bucket
(`web/scripts/upload-refdata.mjs`), and the ACW build, open to everyone, hands it only to a signed-in owner, from
`/api/ref/<name>`, uncached (`private, no-store`). The app holds it in memory and writes it
nowhere; anyone can open a JSON of the same shape from their own disk.
`scripts/check-bmw-data.mjs` — in the pre-commit hook, in CI and in `npm run test` — refuses
the BMW file types, the generated JSON and any chip-sized binary.

### 3.4 Secrets and local state

`.env*`, `.dev.vars` (the local gate secret) and `.wrangler/` (wrangler's local D1 and
bundles) are gitignored and refused by the check. `web/.env.local` holds the AliExpress API
keys for `scripts/sync-aliexpress.mjs`.
