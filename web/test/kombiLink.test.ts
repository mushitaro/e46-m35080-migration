import { afterEach, describe, expect, it } from 'vitest';
import { Ds2Error, Ds2Status, buildDs2Frame, isDs2Error, parseDs2Frame, type ExchangeBehavior, type TraceEntry } from '@tsunagi/ds2-core';
import { LinkError, type LinkErrorCode, type Returned } from '@tsunagi/mate';
import { kombiCable } from '@/lib/kombi/cable';
import { KombiGateError, KombiLink, REST_MS, silenceOf } from '@/lib/kombi/kombiLink';
import { GAUGE_IDS, KOMBI_VARIANTS, lampBits, wordToByteAddress, type KombiVariant } from '@/lib/kombi/protocol';
import {
  PRACTICE_DIFFERING_WORD,
  SimulatedKombi,
  practiceKombiOptions,
  simulatedKombiPort,
  type SimulatedKombiOptions,
} from '@/lib/kombi/simulatedKombi';
import { lateImage } from './support/lateImage';

/**
 * The REAL cable and link, driven through KombiLink, against a simulated cluster
 * (tsunagi-m-link section 24). Assertions are on what reached the device - its own trace - as
 * well as on what the link reports.
 */

const FAST = { responseTimeoutMs: 120, retryDelayMs: 1, resyncSettleMs: 0, breakSettleMs: 1 };

const opened: KombiLink[] = [];
afterEach(async () => {
  for (const l of opened) await l.disconnect().catch(() => {});
  opened.length = 0;
});

function chip(): Uint8Array {
  return lateImage({ codedVin: 'CD67890', km: 123_456 });
}

async function bench(options: Partial<SimulatedKombiOptions> & { variant: KombiVariant }, script: ExchangeBehavior[] = []) {
  const sim = simulatedKombiPort({ chip: chip(), ...options }, script);
  const link = new KombiLink(kombiCable(sim.requestPort), { timings: FAST });
  opened.push(link);
  const identity = await link.connect();
  return { ...sim, link, identity };
}

const controlsOf = (trace: TraceEntry[]) => trace.map((t) => t.request.controlOrStatus);

/** Every frame the device received was approved by mayRun, in the order approved (a retry re-sends the same one). */
function assertEveryWireFrameWasApproved(trace: TraceEntry[], link: KombiLink) {
  const approved = link.sent.map((s) => Array.from(s.frame).join(','));
  let i = 0;
  for (const t of trace) {
    const bytes = Array.from(t.bytes).join(',');
    while (i < approved.length && approved[i] !== bytes) i++;
    expect(i, `wire frame ${bytes} was never approved`).toBeLessThan(approved.length);
  }
}

describe.each(KOMBI_VARIANTS)('%s on the bench', (variant) => {
  it('connects, names its variant from IDENT, and reads', async () => {
    const { link, identity, kombi } = await bench({ variant });
    expect(identity.variant).toBe(variant);
    expect(identity.ident).toMatchObject({ ok: true, value: { partNumber: variant === 'KOMBIR40' ? null : '6999999' } });

    expect(await link.readVin()).toEqual({ ok: true, value: 'CD67890' });
    expect(await link.readOdometer()).toEqual({ ok: true, value: 123_456 });
    expect(await link.readFaults()).toEqual({ ok: true, value: new Uint8Array(0) });
    const inputs = await link.readInputs();
    expect(inputs.ok && inputs.value).toHaveLength(7);

    // The EEPROM read answers from the chip, under the assumed word mapping.
    const words = await link.readEepromWords(0x3d, 20);
    const image = chip();
    expect(words).toEqual({ ok: true, value: image.slice(wordToByteAddress(0x3d), wordToByteAddress(0x3d + 20)) });
    expect(kombi.events.filter((e) => e.kind === 'not-implemented')).toEqual([]);
  });

  it('drives nothing before the reader confirms the bench - not one byte reaches the cluster', async () => {
    const { link, port } = await bench({ variant });
    const before = port.trace.length;
    await expect(link.setNeedle('rpm', 10)).rejects.toMatchObject({ reason: 'bench-unconfirmed' });
    await expect(link.lampsOff()).rejects.toBeInstanceOf(KombiGateError);
    await expect(link.soundGong()).rejects.toBeInstanceOf(KombiGateError);
    expect(port.trace.length).toBe(before);
  });

  it('sweeps a needle up and down in steps, and refuses a jump', async () => {
    const { link, kombi, port } = await bench({ variant });
    link.setBenchConfirmed(true);
    for (const d of [10, 20, 30, 40, 50, 60, 70, 80, 90]) await link.setNeedle('rpm', d);
    expect(kombi.needles.rpm).toBe(90);

    const before = port.trace.length;
    await expect(link.setNeedle('rpm', 70)).rejects.toMatchObject({ reason: 'step-too-large' });
    expect(port.trace.length).toBe(before);
    expect(link.needleSpan('rpm')).toEqual({ lo: 90, hi: 90 });

    for (const d of [80, 70, 60, 50, 40, 30, 20, 10]) await link.setNeedle('rpm', d);
    expect(kombi.events.filter((e) => e.kind === 'needle').map((e) => (e as { degrees: number }).degrees)).toEqual([
      10, 20, 30, 40, 50, 60, 70, 80, 90, 80, 70, 60, 50, 40, 30, 20, 10,
    ]);
  });

  it('lights each lamp alone, then all off', async () => {
    const { link, kombi } = await bench({ variant });
    link.setBenchConfirmed(true);
    for (const { byte, bit } of lampBits(variant)) {
      await link.showLamp(byte, bit);
      expect(kombi.lamps?.reduce((n, b) => n + popcount(b), 0)).toBe(1);
      expect(((kombi.lamps?.[byte - 1] ?? 0) >> bit) & 1).toBe(1);
    }
    await link.lampsOff();
    expect(kombi.lamps?.every((b) => b === 0)).toBe(true);
  });

  it('STOP sends 9F, and the cluster takes everything back', async () => {
    const { link, kombi, port } = await bench({ variant });
    link.setBenchConfirmed(true);
    await link.setNeedle('fuel', 10);
    const [lamp] = lampBits(variant);
    await link.showLamp(lamp!.byte, lamp!.bit);
    expect(await link.stop()).toBe(true);

    expect(controlsOf(port.trace).at(-1)).toBe(0x9f);
    expect(kombi.needles.fuel).toBeNull();
    expect(kombi.lamps).toBeNull();
    expect(kombi.events.at(-1)).toEqual({ kind: 'session-ended' });
    // After the session, a needle starts from the rest angle again.
    for (const g of GAUGE_IDS) expect(link.needleSpan(g)).toBeNull();
    await expect(link.setNeedle('fuel', 20)).rejects.toMatchObject({ reason: 'step-too-large' });
  });

  it('every frame on the wire went through mayRun', async () => {
    const { link, port } = await bench({ variant });
    link.setBenchConfirmed(true);
    await link.readVin();
    await link.readInputs();
    await link.readEepromWords(0, 40);
    for (const d of [10, 20, 30]) await link.setNeedle('coolant', d);
    await link.showLamp(1, 0);
    if (variant !== 'KOMBIR40') {
      await link.soundGong();
      await link.soundPiezo();
    }
    await link.keepAlive();
    await expect(link.setNeedle('coolant', 90)).rejects.toBeInstanceOf(KombiGateError);
    await link.stop();

    expect(port.trace.length).toBeGreaterThan(10);
    assertEveryWireFrameWasApproved(port.trace, link);
    expect(link.sent.every((s) => s.outcome.kind === 'acknowledged')).toBe(true);
  });
});

describe('failures', () => {
  it('rings the gong once: an event is never re-sent after a lost reply', async () => {
    // IDENT answers; the gong's reply never comes (the echo does).
    const { link, port, kombi } = await bench({ variant: 'KOMBI46' }, [{ kind: 'respond' }, { kind: 'silent' }]);
    link.setBenchConfirmed(true);
    await expect(link.soundGong()).rejects.toSatisfy((e: unknown) => isDs2Error(e) && e.code === 'READ_TIMEOUT');
    expect(controlsOf(port.trace).filter((c) => c === 0x0c)).toHaveLength(1);
    expect(link.sent.at(-1)?.outcome).toMatchObject({ kind: 'failed', code: 'READ_TIMEOUT' });
    // 'silent' means the device did not act on it either, so no chime in its log.
    expect(kombi.events.filter((e) => e.kind === 'gong')).toHaveLength(0);
  });

  it('re-sends a needle that sets a state, and remembers it may be at either end', async () => {
    const { link, port } = await bench({ variant: 'KOMBI46' }, [
      { kind: 'respond' }, // IDENT
      { kind: 'respond' }, // rpm 10
      { kind: 'silent' },
      { kind: 'silent' },
      { kind: 'silent' }, // rpm 20, three attempts, no reply
    ]);
    link.setBenchConfirmed(true);
    await link.setNeedle('rpm', 10);
    await expect(link.setNeedle('rpm', 20)).rejects.toBeDefined();
    expect(controlsOf(port.trace).filter((c) => c === 0x0c)).toHaveLength(4);
    expect(link.needleSpan('rpm')).toEqual({ lo: 10, hi: 20 });
    // From there, only moves within one step of BOTH ends.
    await expect(link.setNeedle('rpm', 25)).rejects.toMatchObject({ reason: 'step-too-large' });
    await expect(link.setNeedle('rpm', 15)).resolves.toBeUndefined();
    expect(link.needleSpan('rpm')).toEqual({ lo: 15, hi: 15 });
  });

  it('a negative reply is recorded with its number and never re-sent; the needle has not moved', async () => {
    const { link, port } = await bench({ variant: 'KOMBI46R' }, [
      { kind: 'respond' },
      { kind: 'respond', status: Ds2Status.PARAMETER_ERROR },
    ]);
    link.setBenchConfirmed(true);
    await expect(link.setNeedle('speed', 10)).rejects.toSatisfy(
      (e: unknown) => isDs2Error(e) && e.code === 'NEGATIVE_RESPONSE' && e.detail.status === 0xb0,
    );
    expect(controlsOf(port.trace).filter((c) => c === 0x0c)).toHaveLength(1);
    expect(link.needleSpan('speed')).toBeNull();
    expect(link.sent.at(-1)?.outcome).toMatchObject({ kind: 'rejected', status: 0xb0 });
  });

  it('after a failure, the same STOP still ends the session', async () => {
    const { link, port } = await bench({ variant: 'KOMBI46' }, [{ kind: 'respond' }, { kind: 'silent' }]);
    link.setBenchConfirmed(true);
    await expect(link.soundPiezo()).rejects.toBeDefined();
    expect(await link.stop()).toBe(true);
    expect(controlsOf(port.trace).at(-1)).toBe(0x9f);
    expect(link.sent.map((s) => [s.kind, s.outcome.kind])).toEqual([
      ['ident', 'acknowledged'],
      ['piezo', 'failed'],
      ['end-session', 'acknowledged'],
    ]);
  });

  it('after a failure, one acknowledged 9F is not enough: it may be the failed telegram that was acknowledged', async () => {
    const { link, port } = await bench({ variant: 'KOMBI46' }, [{ kind: 'respond' }, { kind: 'silent' }]);
    expect(await link.keepAlive()).toBe(false);
    expect(await link.stop()).toBe(true);
    expect(controlsOf(port.trace)).toEqual([0x00, 0x9e, 0x9f, 0x9f]);
    await link.disconnect();
  });

  it('STOP pressed while a read hangs still sends 9F, and nothing else after it was pressed', async () => {
    // Everything but 9F is lost from here on: the read in front of STOP would be sent three times.
    const { link, port, kombi } = await bench({ variant: 'KOMBI46' }, [{ kind: 'respond' }, { kind: 'respond' }, { kind: 'silent' }]);
    link.setBenchConfirmed(true);
    await link.showLamp(1, 0);
    const read = link.readVin();
    const refused = expect(read).rejects.toMatchObject({ code: 'NOT_SENT' });
    await new Promise((r) => setTimeout(r, REST_MS + 20));
    const click = expect(link.showLamp(1, 1)).rejects.toMatchObject({ code: 'GATE_HELD' });
    expect(await link.stop()).toBe(true);
    await Promise.all([refused, click]);
    expect(controlsOf(port.trace)).toEqual([0x00, 0x0c, 0x02, 0x9f]);
    expect(link.sent.filter((s) => s.outcome.kind === 'not-sent')).toHaveLength(1);
    expect(kombi.lamps).toBeNull();
    // The next session sends again.
    expect(await link.readVin()).toMatchObject({ ok: true });
  });

  it('a click that meets the heartbeat waits for the gate instead of failing', async () => {
    const { link, port } = await bench({ variant: 'KOMBI46' });
    const beat = link.keepAlive();
    const vin = link.readVin();
    expect(await beat).toBe(true);
    expect(await vin).toEqual({ ok: true, value: 'CD67890' });
    expect(controlsOf(port.trace).slice(-2)).toEqual([0x9e, 0x02]);
  });

  it('the heartbeat skips while an operation holds the line, and never throws', async () => {
    const { link } = await bench({ variant: 'KOMBI46' });
    const read = link.readEepromWords(0, 32);
    expect(await link.keepAlive()).toBe(false);
    await read;
    await link.disconnect();
    expect(await link.keepAlive()).toBe(false);
  });

  it('a cluster that never answers IDENT is not connected', async () => {
    const sim = simulatedKombiPort({ variant: 'KOMBI46', chip: chip() }, [{ kind: 'dead' }, { kind: 'dead' }, { kind: 'dead' }]);
    const link = new KombiLink(kombiCable(sim.requestPort), { timings: FAST });
    await expect(link.connect()).rejects.toBeDefined();
    expect(link.isConnected).toBe(false);
    await expect(link.readVin()).rejects.toMatchObject({ code: 'NOT_CONNECTED' });
  });

  it('says where IDENT went quiet: no echo at all is the cable, an echo and then nothing is the cluster', async () => {
    const quiet = async (kind: 'dead' | 'silent') => {
      const sim = simulatedKombiPort({ variant: 'KOMBI46', chip: chip() }, [{ kind }, { kind }, { kind }]);
      const link = new KombiLink(kombiCable(sim.requestPort), { timings: FAST });
      await expect(link.connect()).rejects.toMatchObject({ code: 'READ_TIMEOUT' });
      return { silence: link.lastSilence, outcome: link.sent.at(-1)?.outcome };
    };
    // Nothing back, not even the echo: the cable never drove the line.
    expect(await quiet('dead')).toMatchObject({ silence: 'no-echo', outcome: { kind: 'failed', code: 'READ_TIMEOUT', silence: 'no-echo' } });
    // The echo whole, then silence: the telegram was on the line and the cluster did not answer.
    expect(await quiet('silent')).toMatchObject({ silence: 'no-answer', outcome: { kind: 'failed', silence: 'no-answer' } });
  });

  it('classifies a timeout by what the exchange had seen, and nothing else', () => {
    const silence = (code: LinkErrorCode, returned?: Returned) =>
      silenceOf(new Ds2Error('READ_TIMEOUT', 'x', { kind: 'timeout', cause: new LinkError(code, 'x', { returned }) }));
    expect(silence('not-returned', 'nothing')).toBe('no-echo');
    expect(silence('not-returned', 'part')).toBe('partial-echo');
    expect(silence('no-answer')).toBe('no-answer');
    expect(silence('cut-short')).toBe('cut-short');
    // Not a silence: what came was wrong, and says so by its code.
    expect(silence('not-returned', 'other')).toBeNull();
    expect(silence('broken-answer')).toBeNull();
    expect(silenceOf(new Error('x'))).toBeNull();
  });

  it('an index outside every range leaves the variant unknown: shared reads only', async () => {
    const { link, identity, port } = await bench({ variant: 'KOMBI46', diagIndex: 0x99 });
    expect(identity.variant).toBeNull();
    expect(await link.readVin()).toMatchObject({ ok: true });
    const before = port.trace.length;
    await expect(link.readInputs()).rejects.toMatchObject({ reason: 'variant-unknown' });
    await expect(link.readEeprom(0, 1)).rejects.toMatchObject({ reason: 'variant-unknown' });
    link.setBenchConfirmed(true);
    await expect(link.soundGong()).rejects.toMatchObject({ reason: 'variant-unknown' });
    expect(port.trace.length).toBe(before);
  });
});

/**
 * A cluster that answers every telegram in the order it came, and is `lateMs` late once, at telegram
 * `at` (0 is IDENT). What arrives meanwhile waits its turn, so those answers come late too. How a
 * real cluster treats a telegram that comes while it is busy has not been measured.
 */
async function inOrder(at: number, lateMs: number) {
  const kombi = new SimulatedKombi({ variant: 'KOMBI46', chip: chip() });
  const controls: number[] = [];
  let turn = Promise.resolve();
  let out!: ReadableStreamDefaultController<Uint8Array>;
  let closed = false;
  const port = {
    readable: new ReadableStream<Uint8Array>({ start: (c) => void (out = c), cancel: () => void (closed = true) }),
    writable: new WritableStream<Uint8Array>({
      write: (chunk) => {
        const bytes = Uint8Array.from(chunk);
        const late = controls.length === at ? lateMs : 0;
        const request = parseDs2Frame(bytes);
        controls.push(request.controlOrStatus);
        out.enqueue(bytes);
        turn = turn.then(async () => {
          if (late) await new Promise((r) => setTimeout(r, late));
          if (closed) return;
          const reply = kombi.respond(request);
          out.enqueue(buildDs2Frame(0x80, reply?.status ?? Ds2Status.ACKNOWLEDGE, reply?.payload ?? new Uint8Array(0)));
        });
      },
    }),
    open: async () => {},
    close: async () => {},
    setSignals: async () => {},
  };
  const link = new KombiLink(kombiCable(async () => port as never), { timings: FAST });
  opened.push(link);
  await link.connect();
  return { link, controls };
}

describe('an answer that comes after the link gave up on it', () => {
  // The answer times out after 120 ms here: 180 meets the first repeat, 300 the second, 500 comes
  // after the read has failed.
  it.each([180, 300, 500])('%i ms late, it is not taken for the reply to the next telegram', async (lateMs) => {
    const { link } = await inOrder(1, lateMs);
    const image = chip();
    const right = (word: number) => image.slice(wordToByteAddress(word), wordToByteAddress(word + 16));
    let read = 0;
    for (const word of [0x00, 0x10, 0x30, 0x40]) {
      const got = await link.readEeprom(word, 16).catch(() => null);
      if (got === null) continue;
      expect(got).toEqual({ ok: true, value: right(word) });
      read += 1;
    }
    expect(read).toBeGreaterThanOrEqual(3);
    expect(await link.readOdometer()).toEqual({ ok: true, value: 123_456 });
    expect(await link.readFaults()).toEqual({ ok: true, value: new Uint8Array(0) });
  });

  it('sends nothing extra when every answer comes', async () => {
    const { link, controls } = await inOrder(-1, 0);
    await link.readEepromWords(0, 64);
    await link.readVin();
    expect(controls).toEqual([0x00, 0x06, 0x06, 0x06, 0x06, 0x02]);
  });

  it('gives up with an error and no value when the cluster stays silent', async () => {
    const { link, controls } = await inOrder(1, 3000);
    await expect(link.readVin()).rejects.toMatchObject({ code: 'READ_TIMEOUT' });
    await expect(link.readOdometer()).rejects.toMatchObject({ code: 'READ_TIMEOUT' });
    // Three markers, no two alike, and the odometer was never asked for.
    expect(controls).toEqual([0x00, 0x02, 0x02, 0x02, 0x00, 0x06, 0x06]);
    expect(link.sent.slice(2).map((s) => [s.kind, s.outcome.kind])).toEqual([
      ['odometer', 'failed'],
      ['ident', 'failed'],
      ['eeprom', 'failed'],
      ['eeprom', 'failed'],
    ]);
  });

  it.each([
    ['first', 70, [0x00]],
    ['second', 260, [0x00, 0x06]],
    ['third', 430, [0x00, 0x06, 0x06]],
  ])('STOP pressed while the %s marker waits ends it: the next telegram is the 9F, and the last', async (_which, press, markers) => {
    const { link, controls } = await inOrder(1, 2000);
    await expect(link.readVin()).rejects.toMatchObject({ code: 'READ_TIMEOUT' });
    const next = link.readOdometer().catch((e: unknown) => e);
    await new Promise((r) => setTimeout(r, press));
    const stopped = link.stop();
    expect(await next).toMatchObject({ code: 'NOT_SENT' });
    await new Promise((r) => setTimeout(r, 500));
    expect(controls.slice(0, 4 + markers.length + 1)).toEqual([0x00, 0x02, 0x02, 0x02, ...markers, 0x9f]);
    // A 9F that got no answer is sent once more; nothing else is.
    expect(controls.slice(4 + markers.length).every((c) => c === 0x9f)).toBe(true);
    await stopped;
  });
});

/** A cluster that does not hear a telegram within `quietMs` of the end of its own answer. Kept: how long each came after one. */
async function deafBehindItsAnswer(quietMs: number) {
  const kombi = new SimulatedKombi({ variant: 'KOMBI46R', chip: chip() });
  const heard: { control: number; behind: number }[] = [];
  let missed = 0;
  let answeredAt = -Infinity;
  let out!: ReadableStreamDefaultController<Uint8Array>;
  const port = {
    readable: new ReadableStream<Uint8Array>({ start: (c) => void (out = c) }),
    writable: new WritableStream<Uint8Array>({
      write: (chunk) => {
        const bytes = Uint8Array.from(chunk);
        out.enqueue(bytes);
        const behind = performance.now() - answeredAt;
        if (behind < quietMs) {
          missed += 1;
          return;
        }
        const request = parseDs2Frame(bytes);
        heard.push({ control: request.controlOrStatus, behind });
        const reply = kombi.respond(request);
        out.enqueue(buildDs2Frame(0x80, reply?.status ?? Ds2Status.ACKNOWLEDGE, reply?.payload ?? new Uint8Array(0)));
        answeredAt = performance.now();
      },
    }),
    open: async () => {},
    close: async () => {},
    setSignals: async () => {},
  };
  const link = new KombiLink(kombiCable(async () => port as never), { timings: FAST });
  opened.push(link);
  await link.connect();
  return { link, kombi, heard, missed: () => missed };
}

describe('a cluster that does not hear a telegram straight behind its own answer', () => {
  it('hears every one: reads, the heartbeat, the gong that is sent once, and STOP', async () => {
    const { link, kombi, heard, missed } = await deafBehindItsAnswer(40);
    link.setBenchConfirmed(true);
    expect(await link.readVin()).toEqual({ ok: true, value: 'CD67890' });
    expect(await link.readFaults()).toMatchObject({ ok: true });
    await link.readEepromWords(0, 64);
    expect(await link.keepAlive()).toBe(true);
    await link.showLamp(1, 0);
    await link.soundGong();
    expect(await link.stop()).toBe(true);
    expect(missed()).toBe(0);
    expect(kombi.lamps).toBeNull();
    expect(heard.map((h) => h.control)).toHaveLength(11);
    expect(link.sent.every((s) => s.outcome.kind === 'acknowledged')).toBe(true);
  });

  it('is not made to wait when it has been quiet for that long already', async () => {
    const { link, heard } = await deafBehindItsAnswer(40);
    await new Promise((r) => setTimeout(r, 200));
    const asked = performance.now();
    await link.readVin();
    expect(performance.now() - asked).toBeLessThan(REST_MS);
    expect(heard.at(-1)!.behind).toBeGreaterThanOrEqual(REST_MS);
  });
});

describe('PRACTICE cluster', () => {
  it('is the practice chip with one word different, and reports the coded VIN', async () => {
    const image = chip();
    const sim = simulatedKombiPort(practiceKombiOptions('KOMBI46R', image));
    const link = new KombiLink(kombiCable(sim.requestPort), { timings: FAST });
    opened.push(link);
    await link.connect();
    const read = await link.readEepromWords(0, 0x40);
    expect(read.ok).toBe(true);
    const got = read.ok ? read.value : new Uint8Array();
    const differing: number[] = [];
    for (let a = 0; a < got.length; a++) if (got[a] !== image[a]) differing.push(a);
    const at = wordToByteAddress(PRACTICE_DIFFERING_WORD);
    expect(differing).toEqual([at, at + 1]);
    expect(await link.readVin()).toEqual({ ok: true, value: 'CD67890' });
  });
});

function popcount(b: number): number {
  let n = 0;
  for (let x = b; x; x >>= 1) n += x & 1;
  return n;
}
