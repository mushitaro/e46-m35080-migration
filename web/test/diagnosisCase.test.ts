import { describe, expect, it } from 'vitest';
import { append, briefOf, isBlock, isClosed, mandateOf, newCase, planOf, type Case, type EntryBody } from '@/lib/diagnosis/case';
import { evidenceFor, nextStep, playbookFor, PLAYBOOKS, stepStates, STEPS } from '@/lib/diagnosis/playbooks';
import type { ProbeRecord } from '@/lib/kombi/probe';

/** The case record's own rules: it only grows, and a claim has to point at evidence that exists. */

const open = (): Case => newCase({ id: 'c1', at: 1000, practice: false, variant: 'KOMBI46' });

function add(c: Case, body: EntryBody, by: 'screen' | 'chat' = 'screen'): Case {
  const r = append(c, body, by, 2000 + c.entries.length);
  if (!r.ok) throw new Error(`refused: ${r.reason}`);
  return r.case;
}

const watch: ProbeRecord = {
  id: 'p1',
  at: 1,
  kind: 'watch',
  ok: true,
  plan: { sources: ['inputs', 'analog'], durationMs: 2000, intervalMs: 400 },
  summary: {
    startedAt: 1,
    durationMs: 2000,
    rounds: 5,
    ended: 'complete',
    inputs: { samples: 5, first: [{ port: 0, value: 1 }], last: [{ port: 0, value: 0 }], changed: [{ key: 'P0.b0', changes: 4, high: 3, low: 2 }] },
    analog: {
      samples: 5,
      first: 'C8 40',
      last: 'C8 40',
      bytes: [
        { key: 'A0', first: 200, last: 200, min: 156, max: 200, changes: 2 },
        { key: 'A1', first: 64, last: 64, min: 64, max: 64, changes: 0 },
      ],
    },
    quiet: [],
    identChanged: false,
  },
};

describe('a case only grows', () => {
  it('numbers entries in order, keeps who wrote each, and leaves the case it was given untouched', () => {
    const c0 = open();
    const c1 = add(c0, { kind: 'mandate', symptom: 'warning-lamp', where: 'car', words: '  ABS の警告灯が  ちらつく ', subject: 'B2.b5' }, 'chat');
    const c2 = add(c1, { kind: 'note', text: 'only when cold' });
    expect(c0.entries).toEqual([]);
    expect(c2.entries.map((e) => `${e.id} ${e.kind} ${e.by}`)).toEqual(['e1 mandate chat', 'e2 note screen']);
    expect(mandateOf(c2)).toMatchObject({ words: 'ABS の警告灯が ちらつく', subject: 'B2.b5' });
  });

  it('takes a correction as a new entry: the latest mandate is the one that counts', () => {
    let c = add(open(), { kind: 'mandate', symptom: 'needle', where: 'unknown', words: 'x', subject: null });
    c = add(c, { kind: 'mandate', symptom: 'needle', where: 'both', words: 'x', subject: 'rpm' });
    expect(c.entries).toHaveLength(2);
    expect(mandateOf(c)).toMatchObject({ where: 'both', subject: 'rpm' });
  });

  it('once closed takes nothing but being opened again', () => {
    let c = add(open(), { kind: 'note', text: 'a' });
    c = add(c, { kind: 'status', status: 'closed' });
    expect(isClosed(c)).toBe(true);
    expect(append(c, { kind: 'note', text: 'b' }, 'screen', 1)).toEqual({ ok: false, reason: 'closed' });
    c = add(c, { kind: 'status', status: 'open' });
    expect(append(c, { kind: 'note', text: 'b' }, 'screen', 1).ok).toBe(true);
  });
});

describe('a claim rests on evidence', () => {
  const base = () => {
    let c = add(open(), { kind: 'mandate', symptom: 'warning-lamp', where: 'car', words: 'flicker', subject: 'B2.b5' });
    c = add(c, { kind: 'note', text: 'a hunch' }); // e2
    c = add(c, { kind: 'probe', probe: watch, conditions: [] }); // e3
    c = add(c, { kind: 'sighting', item: 'B2.b5', subject: 'lamp', appearance: 'flicker', conditions: ['tap'], during: null, said: null }); // e4
    return c;
  };

  it('a fact with no evidence, with evidence that is not there, or resting on a note, is refused', () => {
    const c = base();
    expect(append(c, { kind: 'fact', text: 'the supply sags', evidence: [] }, 'chat', 1)).toEqual({ ok: false, reason: 'no-evidence' });
    expect(append(c, { kind: 'fact', text: 'the supply sags', evidence: ['e99'] }, 'chat', 1)).toEqual({ ok: false, reason: 'evidence-unknown' });
    expect(append(c, { kind: 'fact', text: 'the supply sags', evidence: ['e2'] }, 'chat', 1)).toEqual({ ok: false, reason: 'evidence-not-evidence' });
    expect(append(c, { kind: 'fact', text: 'the supply sags', evidence: ['e1'] }, 'chat', 1)).toEqual({ ok: false, reason: 'evidence-not-evidence' });
    expect(append(c, { kind: 'fact', text: 'the supply sags', evidence: ['e3', 'e3'] }, 'chat', 1)).toMatchObject({ ok: true, entry: { evidence: ['e3'] } });
  });

  it('a finding needs a real block, evidence, and something it did not check', () => {
    const c = base();
    const f = { kind: 'finding' as const, block: 'supply' as const, confidence: 'medium' as const, text: 'supply', evidence: ['e3', 'e4'], unverified: ['not measured with a meter'] };
    expect(append(c, f, 'screen', 1).ok).toBe(true);
    expect(append(c, { ...f, evidence: [] }, 'screen', 1)).toEqual({ ok: false, reason: 'no-evidence' });
    expect(append(c, { ...f, unverified: [] }, 'screen', 1)).toEqual({ ok: false, reason: 'no-unverified' });
    expect(append(c, { ...f, unverified: ['   '] }, 'screen', 1)).toEqual({ ok: false, reason: 'no-unverified' });
    expect(append(c, { ...f, block: 'regulator U3' as never }, 'screen', 1)).toEqual({ ok: false, reason: 'bad-block' });
    // A finding cannot rest on another finding.
    const withFinding = add(c, f);
    expect(append(withFinding, { ...f, evidence: ['e5'] }, 'screen', 1)).toEqual({ ok: false, reason: 'evidence-not-evidence' });
  });

  it('knows a block from a made-up one', () => {
    for (const ok of ['supply', 'car-side', 'bench-wiring', 'lamp:B2.b5', 'needle:rpm', 'backlight']) expect(isBlock(ok), ok).toBe(true);
    for (const no of ['lamp:', 'lamp:abs', 'needle:oil', 'R12', '', 'lamp:B0.b9']) expect(isBlock(no), no).toBe(false);
  });

  it('refuses a word that does not fit the thing looked at, and an answer to nothing', () => {
    const c = base();
    const s = { kind: 'sighting' as const, item: 'gong', subject: 'sound' as const, conditions: [], during: null, said: null };
    expect(append(c, { ...s, appearance: 'steady' }, 'screen', 1).ok).toBe(true);
    expect(append(c, { ...s, appearance: 'stuck' }, 'screen', 1)).toEqual({ ok: false, reason: 'bad-value' });
    expect(append(c, { ...s, appearance: 'steady', during: 'e2' }, 'screen', 1)).toEqual({ ok: false, reason: 'unknown-entry' });
    expect(append(c, { kind: 'answer', to: 'e2', text: 'yes' }, 'screen', 1)).toEqual({ ok: false, reason: 'unknown-entry' });
    expect(append(c, { kind: 'measure', point: 'X11175/4', value: Number.NaN, unit: 'V', conditions: [], said: null }, 'screen', 1)).toEqual({
      ok: false,
      reason: 'bad-value',
    });
  });

  it('gives an assistant the case without the bulk of a watch, and with nothing dropped that moved', () => {
    const b = briefOf(base());
    const probe = b.entries.find((e) => e.kind === 'probe') as { probe: { summary: { analog: { moved: { key: string }[] }; inputs: object } } };
    expect(probe.probe.summary.analog.moved.map((x) => x.key)).toEqual(['A0']);
    expect(probe.probe.summary.inputs).toEqual({ samples: 5, changed: [{ key: 'P0.b0', changes: 4, high: 3, low: 2 }] });
    expect(JSON.stringify(b)).not.toMatch(/"A1"/); // the byte that did not move is not carried
  });
});

describe('the plan', () => {
  it('every playbook is made of known steps, starts by asking where, and ends at the meter', () => {
    for (const steps of Object.values(PLAYBOOKS)) {
      expect(steps.every((s) => (STEPS as readonly string[]).includes(s))).toBe(true);
      expect(new Set(steps).size).toBe(steps.length);
      expect(steps[0]).toBe('where');
      expect(steps.at(-1)).toBe('measure-supply');
    }
  });

  it('has no analogue step on a variant with no analogue read', () => {
    expect(playbookFor('warning-lamp', 'KOMBI46')).toContain('analog');
    expect(playbookFor('warning-lamp', 'KOMBIR40')).not.toContain('analog');
    expect(playbookFor('warning-lamp', null)).toContain('analog');
  });

  it('a step is done when its evidence is in the case, whoever put it there; a mark by hand wins', () => {
    let c = add(open(), { kind: 'mandate', symptom: 'warning-lamp', where: 'unknown', words: 'x', subject: 'B2.b5' });
    c = add(c, { kind: 'plan', steps: playbookFor('warning-lamp', 'KOMBI46') });
    expect(nextStep(c)).toBe('where');
    expect(append(c, { kind: 'step', step: 'no-such-step', state: 'done' }, 'screen', 1)).toEqual({ ok: false, reason: 'unknown-step' });

    c = add(c, { kind: 'mandate', symptom: 'warning-lamp', where: 'car', words: 'x', subject: 'B2.b5' });
    c = add(c, { kind: 'plan', steps: playbookFor('warning-lamp', 'KOMBI46') });
    expect(nextStep(c)).toBe('analog');
    c = add(c, { kind: 'step', step: 'analog', state: 'skipped' });
    expect(nextStep(c)).toBe('hold-subject');

    // A lamp other than the one named is the neighbour, not the subject.
    c = add(c, { kind: 'sighting', item: 'B1.b0', subject: 'lamp', appearance: 'steady', conditions: [], during: null, said: null }, 'chat');
    expect(evidenceFor('hold-subject', c)).toBe(false);
    expect(evidenceFor('hold-neighbour', c)).toBe(true);
    c = add(c, { kind: 'sighting', item: 'B2.b5', subject: 'lamp', appearance: 'flicker', conditions: [], during: null, said: 'ちらつく' }, 'chat');
    c = add(c, { kind: 'probe', probe: watch, conditions: ['tap'] });
    expect(stepStates(c).map((s) => `${s.id}:${s.state}`)).toEqual([
      'where:done',
      'analog:skipped',
      'hold-subject:done',
      'hold-neighbour:done',
      'hold-all:todo',
      'watch-idle:todo',
      'watch-provoked:done',
      'measure-supply:todo',
    ]);
    expect(planOf(c).find((s) => s.id === 'hold-subject')?.state).toBe('todo'); // nobody marked it; the evidence did
  });
});
