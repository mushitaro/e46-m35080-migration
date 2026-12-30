# Development

The layout, running it, the ACW build, deploying it, and the parts data. README.md has the short
form.

## Layout

```
firmware/m35080_bridge/   Arduino UNO sketch — the SPI bridge (the chip only)
web/                      Next.js 16 + React 19 + Tailwind v4 PWA
  lib/transport           Web Serial port, read buffer, readExact
  lib/codec               bridge frames, CRC, guards  (pure, no port)
  lib/link                bridge exchanges, retries, command gate + PRACTICE mock
  lib/domain              odometer / VIN / status / image / layout (checksums) / plans /
                          job (REWRITE's one plan) / records · workflow (the steps) · modes
                          (CHIP / TEST) · features (the registry) · hardware (the UNO pin map)
                          · clusterBench (the TEST bench) · clusterBoard (the shape of a
                          board map; no map)
  lib/kombi               the cluster over DS2: telegrams, decode, mayRun, the simulated
                          cluster (and its faults), the link, the checks, the report, the bit
                          names · watch / hold (reads repeated, a lamp held, a needle swept) ·
                          observe (what a person saw or measured) · probe (their records)
  lib/diagnosis           CASE: the record (case), the playbooks, the rules (assess), the
                          store (IndexedDB, this device only), PRACTICE's answers
  lib/ncs                 coding: which definition a chip was coded with, its rows,
                          planCoding, and what REWRITE's coding section derives
  lib/refdata             the reference data's types, validation and loading
  lib/hub                 the hub, derived per link: bridge (with the job), cluster
  lib/assist              the assistant's tools: the one table, its rules, the guide · bench
                          (the tools' hands: the hooks) · ticket and bridgeClient (the link
                          to the Matrix relay, for a signed-in owner with ASSISTANT on)
  lib/hooks               useM35080Link (the one write path to the chip), useKombiLink,
                          useCases, useAssistant (the ACW switch)
  lib/copy                chrome words (one language), and JA/EN prose per surface
  lib/sync                SYNC, the error records, the one way to the API (owner-sync.ts is a kit copy)
  packages/mate           the K+DCAN cable and the link on it, vendored from mate-tsunagi
                          (mate.vendor.json pins it); lib/kombi/kombiPeer.ts tells it about the cluster
  packages/ds2-core       the DS2 frame and the simulated serial port, vendored from
                          E46M3 /// MONITORING (VENDOR.json pins it)
  components              ///M UI: wiring and bench diagrams, guides, hex view, panels
  functions               the preview's owner gate (_owner-gate/ is a kit copy) and /api:
                          sessions (SYNC), diagnostics (error records), ref (reference data),
                          bridge (the assistant's ticket and socket)
  migrations              the preview's D1 tables
  scripts                 build-id · brand-preview · gen-sw · verify-export · deploy ·
                          verify-deploy · gate-verify · verify-ds2-core-sync · verify-mate-sync ·
                          upload-refdata · sync-aliexpress (BOM → links)
  data                    parts.json and bench-parts.json (the BOMs) · aliexpress.json
  test                    domain, codec, device simulators, workflow, hubs, coding, TEST
  tools/e2e               TEST driven through its screen, against a simulated cluster
tools/refdata/            the reference-data generator (Python) and its tests
docs/                     HARDWARE.md (UNO wiring, BOM) · PROTOCOL.md (bridge wire format) ·
                          BENCH.md (the TEST bench) · DIAGNOSIS.md (CASE: the design and what
                          is unmeasured) · CODING.md (the coding rules) · guide.md (how it
                          works) · development.md (this)
scripts/                  check-public-tree.mjs · check-bmw-data.mjs — what may not be committed
```

`lib/domain/hardware.ts` and `lib/domain/clusterBench.ts` are the single sources of truth for
the two benches; the diagrams, the guides and `docs/HARDWARE.md` / `docs/BENCH.md` are checked
against them by tests, so they cannot drift.

## Running it

```bash
cd web && npm install && npm run dev
```

Then open <http://localhost:5049> in **Chrome or Edge on desktop** (Web Serial is
not in Firefox or Safari) and click CONNECT. `PORT`, when set, takes the place of 5049
(`web/scripts/dev.mjs`) — the desktop app's preview pane sets it when another worktree's dev server
already holds 5049.

**No hardware? Tick PRACTICE.** It runs the whole workflow — including the
destructive paths — against a simulated chip that really enforces the
increment-only rule, and the TEST mode against a simulated cluster. Where the coding definitions
are available, PRACTICE builds its chip to fit one of them (`web/lib/ncs/practice.ts`: made-up
values, the definition's options), so coding is rehearsed exactly as on a real chip —
CONNECT, READ, REWRITE, pick, WRITE CHIP — with nothing opened. A real chip's dump can also be
REWRITE's SOURCE, and READ's PRACTICE CHIP (shown while PRACTICE is ticked and nothing is
connected) makes a file the chip PRACTICE reads.

`next dev` draws what a release draws. REWRITE's CODING section and the TEST mode are
experimental and appear in a preview build:

```bash
npm run build:preview && npm run serve:out   # http://localhost:5050 (or PORT)
```

It serves the reference data the way the preview does — `/api/ref/<name>` from `REFDATA_OUT`
(default `C:\EDIABAS-derived\m35080-refdata`, where the generator writes it) — so the coding
definitions and TEST's names arrive without opening a file. There is no gate, so it answers this
machine only: a request from any other address is refused. No SYNC and no other `/api` either.
localhost is a secure context, so the UNO and the K+DCAN cable work there as on the deployed
preview. For the gate and SYNC, see [Running the gate and SYNC locally](#running-the-gate-and-sync-locally).

```bash
npm run test        # token rules → BMW-data guard → ds2-core and Mate copy checks → the vitest suite
npm run typecheck   # the app, then functions/
npm run build       # static export to web/out (production identity)
python -m unittest discover -s ../tools/refdata   # the generator
npm run build:preview && npm run e2e   # TEST from the buttons to the values on the screen
```

`npm run e2e` serves `out/` and presses TEST's own buttons in Chromium, with a simulated cluster
behind `navigator.serial`: it compares what the screen shows with what that cluster holds, and
makes answers late, the cluster silent, and the cable disappear. It needs Playwright, which is not
a dependency here (install it globally). Pictures and `report.json` go to `web/e2e-report/`. A
simulated cluster is not proof about a real one.

## The ACW build

There is one environment: the ACW build (AGENTS Co-WORKS), at
<https://e46-m35080-migration-preview.pages.dev>, open to everyone since 2026-12. Its variant, host
and scripts are still named `preview`; only what a reader sees is ACW (`web/scripts/brand-label.mjs`).

- **The gate is open.** `web/functions/_middleware.ts` is the owner gate (a copy of tsunagi-m3's
  `tools/owner-gate`), with `GATE_MODE=open` in `web/wrangler.jsonc`: every browser is let through,
  and an owner is put on the request only when m3 confirms one who holds `owner_preview`. The API
  answers 401 without an owner. Take the setting away and the next deployment is closed, as it was.
- **What is not ours is for owners only.** `/api/ref/*` (the reference data made from BMW's files)
  is 401 for everyone who is not a signed-in owner, open gate or not: `OWNER_ONLY` in the
  middleware, and the route itself. `public/` holds icons, the manifest and the host's
  configuration, nothing else (`test/previewNotice.test.ts`).
- **Desktop Chrome or Edge only.** The bridge and the K+DCAN cable are reached over Web Serial,
  which no phone browser and neither Firefox nor Safari has.
- **Nothing is sent without a sign-in.** `ownerApi()` (`web/lib/sync/ownerApi.ts`) is the one way to
  the app's own API: it asks whether the first-run dialog was answered, then the gate, and makes a
  request only on `active`. The reference data asks the same gate (`web/lib/refdata/load.ts`). An
  error record waits on the device only where an account was once confirmed; elsewhere it is not
  kept.
- **SYNC.** RECORDS › SYNC keeps this device's records — each backup, and the image after each
  write — in the owner's own account, where another device can use them as a REWRITE SOURCE. When
  an operation fails, the app sends an error record by itself. Both are stored per owner; nobody
  else can list, read or delete them. TEST reports are downloaded, never sent. Not signed in, the
  panel says what a sign-in adds, with the one line about MOROMI and the link to MESH — the only
  place in the app with either.
- **The first-run dialog** (`web/components/PreviewNotice.tsx`, words in `web/lib/copy/sync.ts`):
  the disclaimer, and under it what the build sends. It covers the app for everyone, signed in or
  not. The notice is remembered as `preview-notice:v3`, the disclaimer as `disclaimer:v1` only when
  DON'T SHOW AGAIN is ticked. The full text is the privacy policy
  (<https://m3.tsunagi.app/en/privacy-policy#preview>), linked from the dialog and from the shield
  in the header.
- **Production sends nothing.** A build without `app-variant=preview` has no SYNC panel, no PRIVACY
  link, no first-run dialog and makes no `/api` or `/_gate` request (`lib/sync/cloud.ts`
  `canSync()`, pinned by `test/sync.test.ts`; `lib/refdata/load.ts`).

The source carries production's identity (`E46 M35080 /// MIGRATION`, `M35080`, the M ICON
`migration` set). The ACW build is branded after the compile — `— ACW`, `A M35080`, the dev icon
set, and `app-variant=preview` with `app-label=ACW`:

```bash
npm run build          # next build → build-id → gen-sw → verify-export
npm run build:preview  # next build → build-id → brand-preview out preview → gen-sw → verify-export
```

### Reference data (operator)

The coding definitions and the lamp/input names are BMW-derived: they are built on the
operator's machine, outside this tree, and never committed or bundled
(`THIRD-PARTY-NOTICES.md` 3.3; `scripts/check-bmw-data.mjs` refuses them in a commit).

```bash
# NCS Expert's files (NCS_DATEN), the private translations (M35080_TERMS), the Diagnosis
# translator (DIAG_TOOLS) and the SGBD dumps (SGBD_DUMP_DIR) are read from the environment;
# the JSON is written to REFDATA_OUT, outside the repository.
PYTHONIOENCODING=utf-8 M35080_TERMS=<data repo>/terms/m35080 python tools/refdata/gen_refdata.py
cd web && node scripts/upload-refdata.mjs --check && node scripts/upload-refdata.mjs
```

`--check` on the generator reports drift and translation coverage; on the uploader it validates
both files and stops. The uploader puts them in the bucket named in `wrangler.jsonc`
(`m35080-refdata`, private), and the only way out of it is `/api/ref`, to a signed-in owner.

### Deploying

```bash
cd web && npm run deploy            # or: npm run deploy -- --check (stops before the upload)
```

`web/scripts/deploy.mjs` refuses unless the project in `wrangler.jsonc` is
`e46-m35080-migration-preview` with `RUNS_DB` and `REFDATA` bound and the `m35080-refdata`
bucket present; the gate is present and
`npm run gate:verify` passes; `check-public-tree` passes; the tree is clean and
nothing gitignored sits under `public/` or `functions/`; `origin` is
`github.com/mushitaro/e46-m35080-migration`, `HEAD` equals `origin/main` after a
fetch, and GitHub shows an anonymous caller that the repository is public and
serves that commit. Then it runs the tests (this app writes to an EEPROM:
nothing deploys unless they pass), typecheck and `build:preview`, checks the
branding and the build id, and runs wrangler from `web/` with `--branch main`.
`scripts/verify-deploy.mjs` reads the deployment back — that the app answers without a session and
that `/api/*` and `/api/ref/*` are 401; give it an owner session from tsunagi-m3's
`access-session.mjs` in `GATE_SESSION_FILE` to check the owner's side. **A push does not deploy**: `.github/workflows/test.yml` runs the
public-tree check, the suite, the generator's tests and the build, and stops.

The SYNC tables live in the D1 database `tsunagi-m-preview-runs`, shared with
E46M3 /// MONITORING (`m35080_*` tables, `web/migrations/0001_m35080_sync.sql`).

### Running the gate and SYNC locally

`next dev` has no functions. To see the gate and SYNC, build the preview and
serve it with wrangler, on localhost only:

```bash
cd web
# web/.dev.vars (gitignored — never commit it):
#   M3_CLIENT_SECRET=<32+ random characters, or `npm run access:client -- --dev-vars` in tsunagi-m3>
#   GATE_DEV_ACCOUNT=<an account id>   # skip m3 entirely: you are signed in as this account
npx wrangler@4 d1 migrations apply tsunagi-m-preview-runs --local
npm run build:preview
npx wrangler@4 pages dev out --port <a free port>
```

`GATE_DEV_ACCOUNT` (and `GATE_DEV_M3`) work only on `localhost` and
`127.0.0.1`; the gate ignores them on any other host. Without
`GATE_DEV_ACCOUNT` the gate behaves as deployed: open, and nobody is signed in.

### Offline

The service worker is generated per build (`scripts/gen-sw.mjs` from
`scripts/sw.template.js`), its cache named after a hash of the files. Documents
are network-first — this tool writes to an EEPROM, so running a stale build is a
hazard, not an inconvenience — and fall back to the installed build offline, or
when the gate answers with a redirect or any non-2xx. `/_gate/*` and `/api/*`
always go to the network. There is no `skipWaiting`: an update lands on the next
cold start, and an install does not even download while a page has the bridge
connected.

### Public repository

This repository is public under the MIT licence (`LICENSE`). No real chip image,
VIN, BMW data or secret may be committed: `scripts/check-public-tree.mjs` and
`scripts/check-bmw-data.mjs` run from the pre-commit hook (`npm run hooks:install`
in `web/`), in CI and before a deploy. See `THIRD-PARTY-NOTICES.md`. The tests use synthetic
images and definitions only; the checks against real chips and real definitions
(`layoutEvidence`, `ncsEvidence`) run only on the operator's machine, when environment variables
point at the files, and print aggregates.

## Parts list

The SETUP step (the UNO bench) and TEST's BENCH view carry bills of materials with checkboxes.
Selected items open one at a time — **AliExpress has no public add-to-cart API**, so you add
each to your own cart on its own page; affiliate attribution is set by the click itself, so
nothing is lost.

Links and prices are resolved **at build time** and committed, so the build stays
hermetic and a stale price shows up in the diff rather than ageing silently:

```bash
cd web && node --env-file=.env.local scripts/sync-aliexpress.mjs
```

Needs `ALIEXPRESS_APP_KEY`, `ALIEXPRESS_APP_SECRET` and `ALIEXPRESS_TRACKING_ID`.
Run it with `--dry` to see what it would fetch without spending quota. Anything
in `data/parts.json` or `data/bench-parts.json` with no `productId` ships as a search link
instead of an invented one.
