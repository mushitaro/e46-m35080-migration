import { afterEach, describe, expect, it } from 'vitest';
import { WebSerialTransport } from '@tsunagi/ds2-core';
import { CYCLE_MAX, HOLD_MAX_MS, cycleNeedle, holdLamps, holdMs } from '@/lib/kombi/hold';
import { KombiGateError, KombiLink } from '@/lib/kombi/kombiLink';
import { KOMBI_VARIANTS, lampBits, type KombiVariant } from '@/lib/kombi/protocol';
import { simulatedKombiPort, type SimulatedKombiOptions } from '@/lib/kombi/simulatedKombi';
import { lateImage } from './support/lateImage';

/** HOLD and CYCLE against a simulated cluster: what reached it, and how each one ends. */

const FAST = { responseTimeoutMs: 60, retryDelayMs: 1, resyncSettleMs: 0, breakSettleMs: 1 };

const opened: KombiLink[] = [];
afterEach(async () => {
  for (const l of opened) await l.disconnect().catch(() => {});
  opened.length = 0;
});

async function bench(options: Partial<SimulatedKombiOptions> & { variant: KombiVariant }, confirmed = true) {
  const sim = simulatedKombiPort({ chip: lateImage({ codedVin: 'CD67890', km: 123_456 }), ...options });
  const link = new KombiLink(new WebSerialTransport({ requestPort: sim.requestPort }), { timings: FAST });
  opened.push(link);
  await link.connect();
  link.setBenchConfirmed(confirmed);
  return { ...sim, link };
}

function clock() {
  let t = 5_000_000;
  return { now: () => t, sleep: async (ms: number) => void (t += ms) };
}

const lit = (lamps: number[] | null) => (lamps ?? []).reduce((n, b) => n + b.toString(2).replace(/0/g, '').length, 0);

describe('a hold is bounded', () => {
  it('never longer than the limit, never shorter than a second', () => {
    expect(holdMs(10 * 60_000)).toBe(HOLD_MAX_MS);
    expect(holdMs(1)).toBe(1000);
    expect(holdMs(undefined)).toBe(20_000);
    expect(holdMs(Number.NaN)).toBe(20_000);
  });
});

describe.each(KOMBI_VARIANTS)('HOLD on %s', (variant) => {
  it('lights one lamp, keeps it for its time, and puts the lamps out', async () => {
    const { link, kombi } = await bench({ variant });
    const [lamp] = lampBits(variant);
    let whileLit: number | null = null;
    const r = await holdLamps(link, { kind: 'lamp', byte: lamp!.byte, bit: lamp!.bit }, {
      durationMs: 5000,
      cancelled: () => false,
      onLit: () => void (whileLit = lit(kombi.lamps)),
      ...clock(),
    });
    expect(whileLit).toBe(1);
    expect(r).toEqual({ ended: 'complete', heldMs: 5000, released: true });
    expect(lit(kombi.lamps)).toBe(0);
    expect(kombi.events.filter((e) => e.kind === 'lamps')).toHaveLength(2);
  });

  it('lights every lamp the variant has, and no bit that is not a lamp', async () => {
    const { link, kombi } = await bench({ variant });
    let whileLit: number | null = null;
    await holdLamps(link, { kind: 'all-lamps' }, {
      durationMs: 1000,
      cancelled: () => false,
      onLit: () => void (whileLit = lit(kombi.lamps)),
      ...clock(),
    });
    expect(whileLit).toBe(lampBits(variant).length);
    expect(lit(kombi.lamps)).toBe(0);
  });

  it('stopped early, still puts the lamps out', async () => {
    const { link, kombi } = await bench({ variant });
    const [lamp] = lampBits(variant);
    const c = clock();
    const r = await holdLamps(link, { kind: 'lamp', byte: lamp!.byte, bit: lamp!.bit }, {
      durationMs: 60_000,
      cancelled: () => c.now() >= 5_000_300,
      ...c,
    });
    expect(r).toMatchObject({ ended: 'stopped', released: true });
    expect(r.heldMs).toBeLessThan(1000);
    expect(lit(kombi.lamps)).toBe(0);
  });

  it('ended by the session\'s STOP: sends nothing after it, because 9F already gave the lamps back', async () => {
    const { link, kombi, port } = await bench({ variant });
    let stopped = false;
    const c = clock();
    const r = await holdLamps(link, { kind: 'all-lamps' }, {
      durationMs: 60_000,
      cancelled: () => stopped,
      sessionEnded: () => stopped,
      onLit: () => void link.stop().then(() => void (stopped = true)),
      now: c.now,
      sleep: async (ms) => {
        await new Promise((r) => setTimeout(r, 1));
        await c.sleep(ms);
      },
    });
    expect(r).toMatchObject({ ended: 'session-ended', released: null });
    expect(port.trace.at(-1)?.request.controlOrStatus).toBe(0x9f);
    expect(kombi.lamps).toBeNull();
  });

  it('without ON THE BENCH: the gate refuses, and not one byte reaches the cluster', async () => {
    const { link, port } = await bench({ variant }, false);
    const before = port.trace.length;
    await expect(holdLamps(link, { kind: 'all-lamps' }, { cancelled: () => false, ...clock() })).rejects.toBeInstanceOf(KombiGateError);
    expect(port.trace.length).toBe(before);
  });

  it('a bit that is not a lamp is refused by the gate, not lit', async () => {
    const { link, kombi } = await bench({ variant });
    const real = new Set(lampBits(variant).map((b) => `${b.byte}.${b.bit}`));
    let open: { byte: number; bit: number } | null = null;
    for (let byte = 1; byte <= 7 && !open; byte++) for (let bit = 0; bit < 8 && !open; bit++) if (!real.has(`${byte}.${bit}`)) open = { byte, bit };
    if (!open) return; // every bit of every byte is a lamp on this variant
    await expect(holdLamps(link, { kind: 'lamp', ...open }, { cancelled: () => false, ...clock() })).rejects.toBeInstanceOf(KombiGateError);
    expect(kombi.events.filter((e) => e.kind === 'lamps' && lit((e as { bytes: number[] }).bytes) > 0)).toEqual([]);
  });

  it('CYCLE sweeps a needle up and back as often as asked, every step one the gate took', async () => {
    const { link, kombi } = await bench({ variant });
    const r = await cycleNeedle(link, 'rpm', 2, { cancelled: () => false, dwellMs: 0 });
    expect(r).toEqual({ ended: 'complete', sweeps: 2 });
    const angles = kombi.events.filter((e) => e.kind === 'needle').map((e) => (e as { degrees: number }).degrees);
    expect(Math.max(...angles)).toBe(90);
    expect(angles.filter((d) => d === 90)).toHaveLength(2);
    expect(angles.at(-1)).toBe(10);
    for (let i = 1; i < angles.length; i++) expect(Math.abs(angles[i]! - angles[i - 1]!)).toBeLessThanOrEqual(10);
    expect(kombi.events.filter((e) => e.kind === 'not-implemented')).toEqual([]);
  });

  it('CYCLE is bounded and stops between steps', async () => {
    const { link, kombi } = await bench({ variant });
    let steps = 0;
    const r = await cycleNeedle(link, 'fuel', 99, { cancelled: () => steps >= 4, dwellMs: 0, onStep: () => void steps++ });
    expect(r).toEqual({ ended: 'stopped', sweeps: 0 });
    expect(kombi.events.filter((e) => e.kind === 'needle')).toHaveLength(4);
    expect(CYCLE_MAX).toBe(5);
  });
});

describe('what a person would see (PRACTICE)', () => {
  it('one lamp\'s own fault: that lamp flickers, its neighbour does not', async () => {
    const [a, b] = lampBits('KOMBI46');
    const { link, kombi } = await bench({ variant: 'KOMBI46', fault: { kind: 'lamp', byte: a!.byte, bit: a!.bit } });
    await link.showLamp(a!.byte, a!.bit);
    expect(kombi.looks().lamps).toEqual({ [`B${a!.byte}.b${a!.bit}`]: 'flicker' });
    await link.showLamp(b!.byte, b!.bit);
    expect(kombi.looks().lamps).toEqual({ [`B${b!.byte}.b${b!.bit}`]: 'steady' });
  });

  it('a sagging supply: every lamp flickers and every needle is unsteady', async () => {
    const { link, kombi } = await bench({ variant: 'KOMBI46', fault: { kind: 'supply' } });
    const [a] = lampBits('KOMBI46');
    await link.showLamp(a!.byte, a!.bit);
    await link.setNeedle('rpm', 10);
    expect(Object.values(kombi.looks().lamps)).toEqual(['flicker']);
    expect(kombi.looks().needles.rpm).toEqual({ commanded: 10, shown: 10, unsteady: true, fellShort: false });
  });

  it('a needle that catches: it follows up to the place and stops there, and the others do not', async () => {
    const { link, kombi } = await bench({ variant: 'KOMBI46', fault: { kind: 'needle', gauge: 'rpm', at: 40 } });
    for (const d of [10, 20, 30, 40, 50, 60]) await link.setNeedle('rpm', d);
    for (const d of [10, 20, 30, 40, 50, 60]) await link.setNeedle('fuel', d);
    expect(kombi.looks().needles.rpm).toEqual({ commanded: 60, shown: 40, unsteady: false, fellShort: true });
    expect(kombi.looks().needles.fuel).toEqual({ commanded: 60, shown: 60, unsteady: false, fellShort: false });
    // Back at rest it looks right again - which is why a person has to watch the sweep, and why this is remembered.
    for (const d of [50, 40, 30, 20, 10]) await link.setNeedle('rpm', d);
    expect(kombi.looks().needles.rpm).toEqual({ commanded: 10, shown: 10, unsteady: false, fellShort: true });
  });

  it('a cluster that restarts lets go of what it was holding', async () => {
    const { link, kombi } = await bench({ variant: 'KOMBI46', fault: { kind: 'resets', every: 3 } });
    const [a] = lampBits('KOMBI46');
    await link.showLamp(a!.byte, a!.bit); // IDENT was the first answer; this is the second
    expect(kombi.lamps).not.toBeNull();
    await link.readVin(); // the third: it restarts after answering
    expect(kombi.lamps).toBeNull();
    expect(kombi.events.at(-1)).toEqual({ kind: 'restarted' });
    await expect(link.readVin()).rejects.toMatchObject({ code: 'READ_TIMEOUT' });
    expect(link.lastSilence).toBe('no-answer');
    expect(await link.readVin()).toEqual({ ok: true, value: 'CD67890' });
  });
});
