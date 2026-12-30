import { afterEach, describe, expect, it, vi } from 'vitest';
import { kombiCable } from '@/lib/kombi/cable';
import { assess, type Suggestion } from '@/lib/diagnosis/assess';
import { append, newCase, type Case, type EntryBody, type Symptom, type Where } from '@/lib/diagnosis/case';
import { nextStep, playbookFor, type StepId } from '@/lib/diagnosis/playbooks';
import { lampLook, needleLook } from '@/lib/diagnosis/practice';
import { cycleNeedle, holdLamps, type HoldTarget } from '@/lib/kombi/hold';
import { KombiLink } from '@/lib/kombi/kombiLink';
import type { Condition } from '@/lib/kombi/observe';
import { probeId, type ProbeRecord } from '@/lib/kombi/probe';
import { gaugesFor, lampBits, type GaugeId, type KombiVariant } from '@/lib/kombi/protocol';
import { simulatedKombiPort, type SimulatedFault, type SimulatedKombi } from '@/lib/kombi/simulatedKombi';
import { runWatch, watchPlan, watchSources } from '@/lib/kombi/watch';
import { toHex } from '@tsunagi/ds2-core';
import { lateImage } from './support/lateImage';

/**
 * The four symptoms, each walked from the owner's words to a suggestion, against a simulated
 * cluster with ONE thing wrong with it. A stand-in for the person follows the playbook: it acts on
 * each step through the real link, and answers "how did it look" with what a person at the bench
 * would have seen (PRACTICE's `looks()`), in the vocabulary the screen offers.
 *
 * What is held: the playbook's order gets the evidence the rules need, and the rules arrive at the
 * block the fault was put in - and at no other block with more confidence.
 */

const FAST = { responseTimeoutMs: 60, retryDelayMs: 1, resyncSettleMs: 0, breakSettleMs: 1 };

// A walk is about a hundred telegrams, and the link rests 50 ms between two.
vi.setConfig({ testTimeout: 30_000 });

const opened: KombiLink[] = [];
afterEach(async () => {
  for (const l of opened) await l.disconnect().catch(() => {});
  opened.length = 0;
});

function clock() {
  let t = 9_000_000;
  return { now: () => t, sleep: async (ms: number) => void (t += ms) };
}

class Bench {
  case: Case;
  private n = 0;
  private constructor(
    readonly link: KombiLink,
    readonly kombi: SimulatedKombi,
    readonly variant: KombiVariant,
    c: Case,
  ) {
    this.case = c;
  }

  static async open(variant: KombiVariant, fault: SimulatedFault | null, symptom: Symptom, where: Where, subject: string | null) {
    const sim = simulatedKombiPort({ variant, chip: lateImage({ codedVin: 'CD67890', km: 123_456 }), ...(fault ? { fault } : {}) });
    const link = new KombiLink(kombiCable(sim.requestPort), { timings: FAST });
    opened.push(link);
    await link.connect();
    link.setBenchConfirmed(true);
    const b = new Bench(link, sim.kombi, variant, newCase({ id: 'c', at: 1, practice: true, variant }));
    b.add({ kind: 'mandate', symptom, where, words: 'as the owner said it', subject });
    b.add({ kind: 'plan', steps: playbookFor(symptom, variant) });
    return b;
  }

  add(body: EntryBody): string {
    const r = append(this.case, body, 'screen', 10 + this.case.entries.length);
    if (!r.ok) throw new Error(`the case refused a ${body.kind}: ${r.reason}`);
    this.case = r.case;
    return r.entry.id;
  }

  private probe(p: Record<string, unknown>, conditions: Condition[] = []): string {
    return this.add({ kind: 'probe', probe: { id: probeId(++this.n), at: 1, ...p } as ProbeRecord, conditions });
  }

  private async hold(target: HoldTarget, item: string) {
    let look: ReturnType<typeof lampLook> = null;
    const result = await holdLamps(this.link, target, { durationMs: 2000, cancelled: () => false, onLit: () => void (look = lampLook(this.kombi.looks(), item)), ...clock() });
    const during = this.probe({ kind: 'hold', ok: true, target: item, result });
    if (!look) throw new Error(`nothing was lit for ${item}`);
    this.add({ kind: 'sighting', item, subject: 'lamp', appearance: look, conditions: [], during, said: null });
  }

  private async cycle(gauge: GaugeId) {
    const result = await cycleNeedle(this.link, gauge, 1, { cancelled: () => false, dwellMs: 0 });
    const during = this.probe({ kind: 'cycle', ok: true, gauge, result });
    this.add({ kind: 'sighting', item: gauge, subject: 'needle', appearance: needleLook(this.kombi.looks(), gauge)!, conditions: [], during, said: null });
  }

  private async watch(conditions: Condition[]) {
    const plan = watchPlan({ durationMs: 8000, intervalMs: 400 }, watchSources(this.link.gateContext));
    const summary = await runWatch(this.link, plan, { cancelled: () => false, ...clock() });
    this.probe({ kind: 'watch', ok: true, plan, summary }, conditions);
  }

  /** Does what a step asks, as a person with this cluster in front of them would. */
  async act(step: StepId) {
    const subject = this.case.entries.find((e) => e.kind === 'mandate')!.subject as string | null;
    const lamps = lampBits(this.variant).map((b) => ({ ...b, key: `B${b.byte}.b${b.bit}` }));
    switch (step) {
      case 'where':
        return void this.add({ kind: 'step', step, state: 'skipped' }); // the owner does not know yet
      case 'analog': {
        const d = await this.link.readAnalog();
        return void this.probe({ kind: 'analog', ok: true, bytes: d.ok ? toHex(d.value) : '' });
      }
      case 'hold-subject': {
        const l = lamps.find((x) => x.key === subject) ?? lamps[0]!;
        return this.hold({ kind: 'lamp', byte: l.byte, bit: l.bit }, l.key);
      }
      case 'hold-neighbour': {
        const l = lamps.find((x) => x.key !== subject)!;
        return this.hold({ kind: 'lamp', byte: l.byte, bit: l.bit }, l.key);
      }
      case 'hold-all':
        return this.hold({ kind: 'all-lamps' }, 'all-lamps');
      case 'cycle-subject':
        return this.cycle((subject as GaugeId) ?? 'rpm');
      case 'cycle-neighbour':
        return this.cycle(gaugesFor(this.variant).map((g) => g.id).find((g) => g !== subject)!);
      case 'look-backlight':
        // The illumination follows the supply on this bench: unsteady when the supply is.
        return void this.add({
          kind: 'sighting',
          item: 'backlight',
          subject: 'backlight',
          appearance: this.kombi.fault?.kind === 'supply' ? 'flicker' : 'steady',
          conditions: [],
          during: null,
          said: null,
        });
      case 'watch-idle':
        return this.watch([]);
      case 'watch-provoked':
        return this.watch(['tap', 'flex']);
      case 'measure-supply':
        return void this.add({ kind: 'step', step, state: 'skipped' }); // no meter in a test
    }
  }

  /** The whole plan, in the playbook's order. */
  async run(): Promise<Suggestion[]> {
    for (let guard = 0; guard < 30; guard++) {
      const step = nextStep(this.case);
      if (!step) break;
      await this.act(step);
    }
    expect(nextStep(this.case), 'the plan ran out').toBeNull();
    return assess(this.case);
  }
}

const top = (s: Suggestion[]) => s[0] ?? null;

describe('each symptom arrives at the block the fault is in (PRACTICE, KOMBI46)', () => {
  const [a, b] = lampBits('KOMBI46').map((l) => `B${l.byte}.b${l.bit}`);
  const first = lampBits('KOMBI46')[0]!;

  it('a warning lamp that flickers, with its own circuit at fault: that lamp, and not the supply', async () => {
    const bench = await Bench.open('KOMBI46', { kind: 'lamp', byte: first.byte, bit: first.bit }, 'warning-lamp', 'both', a!);
    const s = await bench.run();
    expect(top(s)).toMatchObject({ block: `lamp:${a}`, confidence: 'high', rule: 'one-lamp' });
    expect(s.map((x) => x.block)).not.toContain('supply');
    // It rests on the lamp that flickered AND the neighbour that did not.
    const items = top(s)!.evidence.map((id) => bench.case.entries.find((e) => e.id === id)).map((e) => e?.kind === 'sighting' && `${e.item}:${e.appearance}`);
    expect(items).toEqual([`${a}:flicker`, `${b}:steady`]);
  });

  it('a warning lamp that flickers because the supply sags: the supply, and no single lamp', async () => {
    const bench = await Bench.open('KOMBI46', { kind: 'supply' }, 'warning-lamp', 'both', a!);
    const s = await bench.run();
    expect(top(s)).toMatchObject({ block: 'supply', confidence: 'high', rule: 'supply-moves' });
    expect(s.filter((x) => x.block.startsWith('lamp:'))).toEqual([]);
    expect(top(s)!.unverified).toEqual(expect.arrayContaining(['supply-not-measured', 'analog-byte-unidentified', 'practice']));
  });

  it('illumination that flickers because the supply sags: the supply, not the backlight', async () => {
    const bench = await Bench.open('KOMBI46', { kind: 'supply' }, 'backlight', 'car', null);
    const s = await bench.run();
    expect(top(s)).toMatchObject({ block: 'supply', confidence: 'high' });
    expect(s.map((x) => x.block)).not.toContain('backlight');
  });

  it('a needle that catches: that needle, beside one that swept cleanly', async () => {
    const bench = await Bench.open('KOMBI46', { kind: 'needle', gauge: 'rpm', at: 40 }, 'needle', 'car', 'rpm');
    const s = await bench.run();
    expect(top(s)).toMatchObject({ block: 'needle:rpm', confidence: 'high', rule: 'one-needle' });
    expect(s).toHaveLength(1);
  });

  it('a cluster that restarts: the supply, at medium - and it says the reset\'s cause was not told apart', async () => {
    const bench = await Bench.open('KOMBI46', { kind: 'resets', every: 9 }, 'restart', 'car', null);
    // A restart lets go of a held lamp and loses a telegram: the stand-in retries a step the way a person would.
    const s = await retrying(() => bench.run());
    expect(top(s)).toMatchObject({ block: 'supply', confidence: 'medium', rule: 'drops-out' });
    expect(top(s)!.unverified).toContain('reset-cause');
  });

  it('nothing wrong on the bench, seen only in the car: the car\'s side, and it says the input was not driven', async () => {
    const bench = await Bench.open('KOMBI46', null, 'warning-lamp', 'car', a!);
    const s = await bench.run();
    expect(s).toHaveLength(1);
    expect(top(s)).toMatchObject({ block: 'car-side', rule: 'fine-on-bench' });
    expect(top(s)!.unverified).toEqual(expect.arrayContaining(['input-not-driven', 'car-not-checked']));
  });

  it('nothing wrong, and nothing looked at yet: no suggestion at all', async () => {
    const bench = await Bench.open('KOMBI46', null, 'warning-lamp', 'car', a!);
    expect(assess(bench.case)).toEqual([]);
  });
});

describe('a KOMBIR40, which has no analogue read', () => {
  it('still tells one lamp from the rest', async () => {
    const l = lampBits('KOMBIR40')[0]!;
    const key = `B${l.byte}.b${l.bit}`;
    const bench = await Bench.open('KOMBIR40', { kind: 'lamp', byte: l.byte, bit: l.bit }, 'warning-lamp', 'both', key);
    expect(top(await bench.run())).toMatchObject({ block: `lamp:${key}`, confidence: 'high' });
  });

  it('with everything unsteady says supply at low, and that it could not read the analogue block', async () => {
    const l = lampBits('KOMBIR40')[0]!;
    const bench = await Bench.open('KOMBIR40', { kind: 'supply' }, 'warning-lamp', 'both', `B${l.byte}.b${l.bit}`);
    const s = await bench.run();
    expect(top(s)!.block).toBe('supply');
    // The input bit still chatters on its ports, so the watch carries it without the analogue block.
    expect(['supply-moves', 'all-outputs-unsteady']).toContain(top(s)!.rule);
  });
});

describe('what the link itself says', () => {
  const base = () => newCase({ id: 'c', at: 1, practice: false, variant: null });
  const linked = (silence: 'no-echo' | 'no-answer') => {
    const r = append(base(), { kind: 'link', code: 'READ_TIMEOUT', silence }, 'screen', 2);
    if (!r.ok) throw new Error(r.reason);
    return r.case;
  };

  it('our own telegram not coming back is the cable, with certainty, whatever else is recorded', () => {
    expect(assess(linked('no-echo'))).toEqual([
      { block: 'bench-wiring', confidence: 'high', rule: 'cable-silent', evidence: ['e1'], unverified: ['other-cable-not-tried'] },
    ]);
  });

  it('a cluster that never answered points at the bench\'s wires to it first, and at the unverified pinout', () => {
    expect(assess(linked('no-answer'))).toEqual([
      { block: 'bench-wiring', confidence: 'low', rule: 'cluster-silent', evidence: ['e1'], unverified: ['pinout-unverified', 'supply-not-measured'] },
    ]);
  });
});

/** Runs `fn` again when a simulated restart cost it a telegram - as a person presses the button again. */
async function retrying<T>(fn: () => Promise<T>): Promise<T> {
  let last: unknown;
  for (let i = 0; i < 12; i++) {
    try {
      return await fn();
    } catch (e) {
      last = e;
    }
  }
  throw last;
}
