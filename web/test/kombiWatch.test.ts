import { afterEach, describe, expect, it } from 'vitest';
import { WebSerialTransport } from '@tsunagi/ds2-core';
import { KombiGateError, KombiLink } from '@/lib/kombi/kombiLink';
import { KOMBI_VARIANTS, type KombiVariant } from '@/lib/kombi/protocol';
import { clusterHeldNeedles } from '@/lib/kombi/runGate';
import {
  ANALOG_STEADY,
  SUPPLY_FAULT,
  simulatedKombiPort,
  type SimulatedKombiOptions,
} from '@/lib/kombi/simulatedKombi';
import {
  WATCH_GIVE_UP_AFTER,
  WATCH_MAX_MS,
  WATCH_MIN_INTERVAL_MS,
  WatchTally,
  runWatch,
  watchPlan,
  watchSources,
} from '@/lib/kombi/watch';
import { lateImage } from './support/lateImage';

/**
 * WATCH against a simulated cluster, through the real transport and link. The clock is the test's:
 * each round advances it, so a "20 second" watch is a fixed number of rounds and takes no time.
 */

const FAST = { responseTimeoutMs: 60, retryDelayMs: 1, resyncSettleMs: 0, breakSettleMs: 1 };

const opened: KombiLink[] = [];
afterEach(async () => {
  for (const l of opened) await l.disconnect().catch(() => {});
  opened.length = 0;
});

async function bench(options: Partial<SimulatedKombiOptions> & { variant: KombiVariant }) {
  const sim = simulatedKombiPort({ chip: lateImage({ codedVin: 'CD67890', km: 123_456 }), ...options });
  const link = new KombiLink(new WebSerialTransport({ requestPort: sim.requestPort }), { timings: FAST });
  opened.push(link);
  await link.connect();
  return { ...sim, link };
}

/** A clock that moves only when the watch sleeps. */
function clock() {
  let t = 1_000_000;
  return { now: () => t, sleep: async (ms: number) => void (t += ms) };
}

const ctx = (variant: KombiVariant | null) => ({ variant, benchConfirmed: false, needles: clusterHeldNeedles() });

describe('what a watch may read', () => {
  it('is what the gate lets through: inputs everywhere, the analogue block not on a KOMBIR40, nothing before IDENT', () => {
    expect(watchSources(ctx('KOMBI46'))).toEqual(['inputs', 'analog']);
    expect(watchSources(ctx('KOMBI46R'))).toEqual(['inputs', 'analog']);
    expect(watchSources(ctx('KOMBIR40'))).toEqual(['inputs']);
    expect(watchSources(ctx(null))).toEqual([]);
  });

  it('is bounded: no longer than the limit, no faster than the line can share, only sources on offer', () => {
    expect(watchPlan({ durationMs: 10 * 60_000, intervalMs: 1 }, ['inputs'])).toEqual({
      sources: ['inputs'],
      durationMs: WATCH_MAX_MS,
      intervalMs: WATCH_MIN_INTERVAL_MS,
    });
    expect(watchPlan({ sources: ['analog', 'inputs'] }, ['inputs']).sources).toEqual(['inputs']);
    expect(watchPlan({ durationMs: Number.NaN }, ['inputs']).durationMs).toBe(1000);
  });
});

describe('the tally', () => {
  it('counts a bit that changes, and lists none that did not', () => {
    const t = new WatchTally();
    for (const v of [0b0000, 0b0001, 0b0000, 0b0001, 0b0001]) t.addInputs([{ port: 0x03, value: v | 0b1000 }, { port: 0x0d, value: 0 }]);
    const s = t.summary({ startedAt: 0, durationMs: 1, rounds: 5, ended: 'complete', identChanged: false });
    expect(s.inputs?.samples).toBe(5);
    expect(s.inputs?.changed).toEqual([{ key: 'P3.b0', changes: 3, high: 3, low: 2 }]);
    expect(s.inputs?.first).toEqual([{ port: 0x03, value: 0b1000 }, { port: 0x0d, value: 0 }]);
  });

  it('keeps each analogue byte\'s first, last, least and most, by position', () => {
    const t = new WatchTally();
    for (const block of [[200, 64], [156, 64], [200, 64], [201, 64]]) t.addAnalog(Uint8Array.from(block));
    const s = t.summary({ startedAt: 0, durationMs: 1, rounds: 4, ended: 'complete', identChanged: false });
    expect(s.analog).toEqual({
      samples: 4,
      first: 'C8 40',
      last: 'C9 40',
      bytes: [
        { key: 'A0', first: 200, last: 201, min: 156, max: 201, changes: 3 },
        { key: 'A1', first: 64, last: 64, min: 64, max: 64, changes: 0 },
      ],
    });
  });

  it('says nothing was read rather than "nothing changed"', () => {
    const s = new WatchTally().summary({ startedAt: 0, durationMs: 1, rounds: 0, ended: 'stopped', identChanged: null });
    expect(s.inputs).toBeNull();
    expect(s.analog).toBeNull();
  });
});

describe.each(KOMBI_VARIANTS)('a watch on %s', (variant) => {
  // Confirmed too: with ON THE BENCH given the gate would let a drive through, so only the watch
  // itself stands between a "read-only" tool and a lamp.
  it.each([false, true])('sends reads and nothing else (ON THE BENCH %s), and every frame was approved', async (confirmed) => {
    const { link, port } = await bench({ variant });
    link.setBenchConfirmed(confirmed);
    const from = link.sent.length;
    const c = clock();
    const plan = watchPlan({ durationMs: 4000, intervalMs: 400 }, watchSources(link.gateContext));
    const s = await runWatch(link, plan, { cancelled: () => false, ...c });

    expect(s.ended).toBe('complete');
    expect(s.rounds).toBe(10);
    const sent = link.sent.slice(from);
    expect(sent.length).toBeGreaterThan(0);
    expect(new Set(sent.map((r) => r.cls))).toEqual(new Set(['read']));
    expect(new Set(sent.map((r) => r.kind))).toEqual(new Set(variant === 'KOMBIR40' ? ['inputs', 'ident'] : ['inputs', 'analog', 'ident']));
    // On the wire: only READ_INPUTS (0B) and the closing IDENT (00) after the connect's own IDENT.
    expect(new Set(port.trace.slice(1).map((t) => t.request.controlOrStatus))).toEqual(new Set([0x0b, 0x00]));
    expect(s.quiet).toEqual([]);
    expect(s.identChanged).toBe(false);
  });

  it('on a healthy cluster, finds nothing that moved', async () => {
    const { link } = await bench({ variant });
    const s = await runWatch(link, watchPlan({ durationMs: 3000 }, watchSources(link.gateContext)), { cancelled: () => false, ...clock() });
    expect(s.inputs?.changed).toEqual([]);
    if (variant === 'KOMBIR40') expect(s.analog).toBeNull();
    else expect(s.analog?.bytes.every((b) => b.changes === 0 && b.min === b.max)).toBe(true);
  });

  it('stops when asked, and does not ask the cluster who it is on the way out', async () => {
    const { link } = await bench({ variant });
    let rounds = 0;
    const s = await runWatch(link, watchPlan({ durationMs: 60_000 }, watchSources(link.gateContext)), {
      cancelled: () => rounds >= 3,
      onRound: (n) => void (rounds = n),
      ...clock(),
    });
    expect(s).toMatchObject({ ended: 'stopped', rounds: 3, identChanged: null });
    expect(link.sent.at(-1)?.kind).not.toBe('ident');
  });

  it('skips a round while something else holds the line', async () => {
    const { link } = await bench({ variant });
    const from = link.sent.length;
    const s = await runWatch(link, watchPlan({ durationMs: 2000, intervalMs: 500 }, watchSources(link.gateContext)), {
      cancelled: () => false,
      busy: () => true,
      ...clock(),
    });
    expect(s.rounds).toBe(0);
    expect(link.sent.slice(from).map((r) => r.kind)).toEqual(['ident']);
  });
});

describe('what a watch finds', () => {
  it('a sagging supply: one analogue byte dips and one input bit chatters, named by position', async () => {
    const { link } = await bench({ variant: 'KOMBI46', fault: { kind: 'supply' } });
    const s = await runWatch(link, watchPlan({ durationMs: 8000, intervalMs: 400 }, watchSources(link.gateContext)), {
      cancelled: () => false,
      ...clock(),
    });
    const steady = ANALOG_STEADY[SUPPLY_FAULT.analogIndex]!;
    const moved = s.analog?.bytes.filter((b) => b.changes > 0) ?? [];
    expect(moved.map((b) => b.key)).toEqual([`A${SUPPLY_FAULT.analogIndex}`]);
    expect(moved[0]).toMatchObject({ max: steady, min: steady - SUPPLY_FAULT.sag });
    expect(s.inputs?.changed.map((b) => b.key)).toEqual(['P0.b0']);
    expect(s.inputs?.changed[0]?.changes).toBeGreaterThan(5);
  });

  it('a cluster that restarts: the rounds it missed are listed with where the line went quiet, and the watch goes on', async () => {
    const { link, kombi } = await bench({ variant: 'KOMBI46', fault: { kind: 'resets', every: 7 } });
    const s = await runWatch(link, watchPlan({ durationMs: 8000, intervalMs: 400 }, watchSources(link.gateContext)), {
      cancelled: () => false,
      ...clock(),
    });
    expect(s.ended).toBe('complete');
    expect(kombi.events.filter((e) => e.kind === 'restarted').length).toBeGreaterThan(1);
    expect(s.quiet.length).toBeGreaterThan(1);
    // It echoed our telegram and said nothing: the cluster, not the cable.
    expect(new Set(s.quiet.map((q) => `${q.code}/${q.silence}`))).toEqual(new Set(['READ_TIMEOUT/no-answer']));
    expect(s.inputs!.samples).toBeGreaterThan(5);
  });

  it('a cluster that has gone for good: gives up after a few rounds instead of asking for a minute', async () => {
    const { link, kombi } = await bench({ variant: 'KOMBI46' });
    for (let i = 0; i < 400; i++) kombi.script.push({ kind: 'silent' });
    const s = await runWatch(link, watchPlan({ durationMs: 60_000, intervalMs: 400 }, ['inputs']), { cancelled: () => false, ...clock() });
    expect(s.ended).toBe('gave-up');
    expect(s.rounds).toBe(WATCH_GIVE_UP_AFTER);
    expect(s.inputs).toBeNull();
    expect(s.identChanged).toBeNull();
    expect(s.quiet.at(-1)).toMatchObject({ code: 'ident:READ_TIMEOUT' });
  });

  it('a read the gate refuses is this tool\'s mistake, not a finding: it throws, and nothing was sent', async () => {
    const { link, port } = await bench({ variant: 'KOMBIR40' });
    const before = port.trace.length;
    await expect(
      runWatch(link, { sources: ['analog'], durationMs: 2000, intervalMs: 400 }, { cancelled: () => false, ...clock() }),
    ).rejects.toBeInstanceOf(KombiGateError);
    expect(port.trace.length).toBe(before);
  });
});
