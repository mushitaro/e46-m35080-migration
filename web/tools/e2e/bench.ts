/**
 * The other end of the cable, inside the browser: a simulated cluster behind `navigator.serial`, so the
 * screen is driven the way it is with a real K+DCAN cable - the port picker, the cable, the link, the
 * gate - and nothing in the app knows the difference. `window.bench` is the hand on the cable.
 *
 * It answers one telegram after another, at 9600 baud, the way a single device does. How long a real
 * cluster thinks has not been measured; the 50 ms here is made up. It does not hear a telegram that starts
 * within 40 ms of the end of its answer: on a car a cluster heard 0 of 16 at once and 16 of 16 after 40 ms
 * (2026-12-30; between the two nothing was measured).
 */
import { Ds2Status, buildDs2Frame, parseDs2Frame } from '@tsunagi/ds2-core';
import { KOMBI_ADDRESS } from '@/lib/kombi/protocol';
import { SimulatedKombi } from '@/lib/kombi/simulatedKombi';
import { lateImage } from '@/test/support/lateImage';

const BYTE_MS = 11 / 9.6;
const THINK_MS = 50;
const QUIET_MS = 40;
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

const kombi = new SimulatedKombi({ variant: 'KOMBI46', chip: lateImage({ codedVin: 'CD67890', km: 123_456 }) });
let out: ReadableStreamDefaultController<Uint8Array> | null = null;
let readable: ReadableStream<Uint8Array> | null = null;
let writable: WritableStream<Uint8Array> | null = null;
let turn: Promise<void> = Promise.resolve();
/** When its last answer ended. */
let answeredAt = -Infinity;

const bench = {
  /** Every telegram that arrived: when, and its bytes. */
  heard: [] as { at: number; hex: string }[],
  kombi,
  /** The next answer comes this much late. */
  lateMs: 0,
  /** Telegrams it did not hear, because they came too soon behind its answer. */
  missed: 0,
  /** It hears and says nothing. */
  silent: false,
  pull() {
    const old = out;
    out = null;
    readable = writable = null;
    old?.error(new DOMException('The device has been lost.', 'NetworkError'));
  },
};

const say = (bytes: Uint8Array) => {
  try {
    out?.enqueue(bytes);
  } catch {
    /* closed */
  }
};

function hear(chunk: Uint8Array) {
  const bytes = Uint8Array.from(chunk);
  bench.heard.push({ at: performance.now(), hex: Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join(' ') });
  if (performance.now() - answeredAt < QUIET_MS) {
    bench.missed += 1;
    setTimeout(() => say(bytes), bytes.length * BYTE_MS);
    return;
  }
  const late = bench.lateMs;
  bench.lateMs = 0;
  const { silent } = bench;
  setTimeout(() => say(bytes), bytes.length * BYTE_MS);
  turn = turn.then(async () => {
    await wait(bytes.length * BYTE_MS + THINK_MS + late);
    if (silent) return;
    const reply = kombi.respond(parseDs2Frame(bytes));
    const frame = buildDs2Frame(KOMBI_ADDRESS, reply?.status ?? Ds2Status.ACKNOWLEDGE, reply?.payload ?? new Uint8Array(0));
    await wait(frame.length * BYTE_MS);
    answeredAt = performance.now();
    say(frame);
  });
}

const port = {
  get readable() {
    return readable;
  },
  get writable() {
    return writable;
  },
  async open() {
    readable = new ReadableStream<Uint8Array>({ start: (c) => void (out = c) });
    writable = new WritableStream<Uint8Array>({ write: hear });
  },
  async close() {
    out = null;
    readable = writable = null;
  },
  async setSignals() {},
  getInfo: () => ({ usbVendorId: 0x0403, usbProductId: 0x6001 }),
};

Object.defineProperty(navigator, 'serial', {
  configurable: true,
  value: { requestPort: async () => port, getPorts: async () => [], addEventListener() {}, removeEventListener() {} },
});
Object.assign(window, { bench });
