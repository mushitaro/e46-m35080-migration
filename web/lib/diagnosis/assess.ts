/**
 * From what a case has recorded to where the fault probably is.
 *
 * A SUGGESTION, never a finding. `assess` reads the evidence entries of a case and proposes blocks,
 * each with the entries it rests on and the things that were not checked; a person (or an assistant
 * on a person's word) turns one into a finding, or does not. Nothing here is written to a case.
 *
 * The reasoning is this tool's own and is the ordinary bench logic of telling a shared cause from
 * a local one:
 *
 *   - if the cable never drove the line, nothing is known about the cluster yet
 *   - what misbehaves TOGETHER (every lamp, lamps and needles, the link itself) shares a cause, and
 *     on one board the shared things are the supply and the processor
 *   - what misbehaves ALONE, beside a neighbour that was looked at and was fine, is local to it
 *   - what only misbehaves while the board is tapped or the plug is flexed is a joint, not a part
 *   - what is fine on the bench however it is provoked, but not in the car, is not in the cluster
 *
 * It is deliberately weak where the evidence is: a rule that would need a threshold nobody has
 * measured says `low` and names the missing measurement in `unverified`.
 */

import type { Condition } from '@/lib/kombi/observe';
import type { GaugeId } from '@/lib/kombi/protocol';
import type { Block, Case, Confidence, Entry } from './case';
import { mandateOf } from './case';

/**
 * How far an analogue byte has to travel during a watch before it counts as having moved. One or
 * two counts is a converter's ordinary noise. This is a judgement, not a measurement: no cluster's
 * analogue block has been watched on a bench yet (docs/DIAGNOSIS.md, "Not yet measured").
 */
export const ANALOG_MOVE = 4;

/** What a suggestion did not check. Keys, so the screen and the assistant say them in the reader's language. */
export type Unverified =
  | 'supply-not-measured'
  | 'analog-byte-unidentified'
  | 'analog-not-available'
  | 'not-provoked'
  | 'no-neighbour-checked'
  | 'reset-cause'
  | 'car-not-checked'
  | 'input-not-driven'
  | 'illumination-not-wired'
  | 'pinout-unverified'
  | 'other-cable-not-tried'
  | 'practice';

export type Rule =
  | 'cable-silent'
  | 'cluster-silent'
  | 'supply-moves'
  | 'joint-under-provocation'
  | 'drops-out'
  | 'all-outputs-unsteady'
  | 'one-lamp'
  | 'one-needle'
  | 'wrong-output'
  | 'backlight-alone'
  | 'fine-on-bench';

export type Suggestion = {
  block: Block;
  confidence: Confidence;
  rule: Rule;
  /** Entry ids, in the order they were recorded. */
  evidence: string[];
  unverified: Unverified[];
};

type Of<K extends Entry['kind']> = Extract<Entry, { kind: K }>;

const PROVOKED: readonly Condition[] = ['tap', 'flex'];
const provoked = (c: readonly Condition[]) => c.some((x) => PROVOKED.includes(x));
const bad = (s: Of<'sighting'>) => s.appearance !== 'steady';
const RANK: Record<Confidence, number> = { high: 0, medium: 1, low: 2 };

export function assess(c: Case): Suggestion[] {
  const mandate = mandateOf(c);
  const sightings = c.entries.filter((e): e is Of<'sighting'> => e.kind === 'sighting');
  const probes = c.entries.filter((e): e is Of<'probe'> => e.kind === 'probe');
  const links = c.entries.filter((e): e is Of<'link'> => e.kind === 'link');
  const measuredSupply = c.entries.some((e) => e.kind === 'measure' && (e.unit === 'V' || e.unit === 'mV'));
  const out: Suggestion[] = [];
  const base = (extra: Unverified[]): Unverified[] => [...new Set([...extra, ...(c.practice ? (['practice'] as const) : [])])];
  const put = (s: Omit<Suggestion, 'unverified'> & { unverified: Unverified[] }) =>
    out.push({ ...s, evidence: [...new Set(s.evidence)], unverified: base(s.unverified) });

  /* ---- the watches: what moved, what went quiet, and whether someone was provoking the board ---- */

  type W = { id: string; provoked: boolean; moved: boolean; chatter: boolean; dropouts: number; cableQuiet: number; answered: boolean; analog: boolean };
  const watches: W[] = probes.flatMap((e) => {
    const p = e.probe;
    if (!p.ok || p.kind !== 'watch') return [];
    const s = p.summary;
    const silent = (q: (typeof s.quiet)[number]) => q.code === 'READ_TIMEOUT' || q.code === 'ident:READ_TIMEOUT';
    return [
      {
        id: e.id,
        provoked: provoked(e.conditions),
        moved: (s.analog?.bytes ?? []).some((b) => b.max - b.min >= ANALOG_MOVE),
        chatter: (s.inputs?.changed.length ?? 0) > 0,
        dropouts: s.quiet.filter((q) => silent(q) && (q.silence === 'no-answer' || q.silence === 'cut-short')).length,
        cableQuiet: s.quiet.filter((q) => silent(q) && (q.silence === 'no-echo' || q.silence === 'partial-echo')).length,
        answered: (s.inputs?.samples ?? 0) + (s.analog?.samples ?? 0) > 0,
        analog: s.analog !== null,
      },
    ];
  });
  const idle = watches.filter((w) => !w.provoked);
  const shaken = watches.filter((w) => w.provoked);
  const anyAnalog = watches.some((w) => w.analog) || probes.some((e) => e.probe.ok && e.probe.kind === 'analog');

  /* ---- 1. the cable: nothing is known about the cluster until the line carries a telegram ---- */

  const cable = [
    ...links.filter((l) => l.silence === 'no-echo' || l.silence === 'partial-echo').map((l) => l.id),
    ...watches.filter((w) => w.cableQuiet > 0).map((w) => w.id),
  ];
  if (cable.length > 0) {
    put({ block: 'bench-wiring', confidence: 'high', rule: 'cable-silent', evidence: cable, unverified: ['other-cable-not-tried'] });
  }
  const silent = links.filter((l) => l.silence === 'no-answer' || l.silence === 'cut-short').map((l) => l.id);
  if (silent.length > 0 && !watches.some((w) => w.answered)) {
    // It never answered at all: the bench's own wires to it come before anything on its board.
    put({ block: 'bench-wiring', confidence: 'low', rule: 'cluster-silent', evidence: silent, unverified: ['pinout-unverified', 'supply-not-measured'] });
  }

  /* ---- 2. shared causes: the supply moving, the link dropping out, everything unsteady at once ---- */

  const movedIdle = idle.filter((w) => w.moved || w.chatter);
  const movedShaken = shaken.filter((w) => w.moved || w.chatter || w.dropouts > 0);
  const dropIdle = idle.filter((w) => w.dropouts > 0);
  const unsteady = sightings.filter(bad);
  const unsteadyKinds = new Set(unsteady.map((s) => s.subject));
  const everything = unsteady.filter((s) => s.item === 'all-lamps' || s.subject === 'whole');
  let shared = false;

  if (movedIdle.length > 0) {
    shared = true;
    const together = everything.length > 0 || unsteadyKinds.size >= 2 || dropIdle.length > 0;
    put({
      block: 'supply',
      confidence: together ? 'high' : 'medium',
      rule: 'supply-moves',
      evidence: [...movedIdle.map((w) => w.id), ...everything.map((s) => s.id), ...dropIdle.map((w) => w.id)],
      unverified: [...(measuredSupply ? [] : (['supply-not-measured'] as const)), 'analog-byte-unidentified', 'car-not-checked'],
    });
  } else if (movedShaken.length > 0 && idle.length > 0 && dropIdle.length === 0) {
    // Steady and answering when left alone, and not while tapped or flexed: a joint.
    shared = true;
    put({
      block: 'connector',
      confidence: 'medium',
      rule: 'joint-under-provocation',
      evidence: [...movedShaken.map((w) => w.id), ...idle.map((w) => w.id)],
      unverified: [...(measuredSupply ? [] : (['supply-not-measured'] as const)), 'car-not-checked'],
    });
  }

  if (dropIdle.length > 0 && movedIdle.length === 0) {
    shared = true;
    put({
      block: 'supply',
      confidence: 'medium',
      rule: 'drops-out',
      evidence: dropIdle.map((w) => w.id),
      unverified: ['reset-cause', ...(measuredSupply ? [] : (['supply-not-measured'] as const)), ...(anyAnalog ? [] : (['analog-not-available'] as const))],
    });
  }

  if (!shared && (everything.length > 0 || unsteadyKinds.size >= 2)) {
    shared = true;
    put({
      block: 'supply',
      confidence: 'low',
      rule: 'all-outputs-unsteady',
      evidence: unsteady.map((s) => s.id),
      unverified: [...(measuredSupply ? [] : (['supply-not-measured'] as const)), ...(anyAnalog ? [] : (['analog-not-available'] as const)), 'reset-cause'],
    });
  }

  /* ---- 3. local causes: one lamp, one needle, beside a neighbour that was looked at ---- */

  const single = (subject: 'lamp' | 'needle') => sightings.filter((s) => s.subject === subject && s.item !== 'all-lamps');
  const local = (subject: 'lamp' | 'needle', rule: 'one-lamp' | 'one-needle', blockOf: (item: string) => Block) => {
    const seen = single(subject);
    const items = [...new Set(seen.map((s) => s.item))];
    for (const item of items) {
      const mine = seen.filter((s) => s.item === item);
      const wrong = mine.filter((s) => s.appearance === 'wrong');
      if (wrong.length > 0) {
        // Something else answered: not this lamp's circuit, but whatever addresses the outputs.
        put({ block: 'mcu', confidence: 'low', rule: 'wrong-output', evidence: wrong.map((s) => s.id), unverified: ['no-neighbour-checked'] });
        continue;
      }
      const faulty = mine.filter(bad);
      if (faulty.length === 0) continue;
      const neighbours = seen.filter((s) => s.item !== item && !bad(s));
      if (shared && neighbours.length === 0) continue; // everything is unsteady: this one says nothing of its own
      put({
        block: blockOf(item),
        confidence: neighbours.length === 0 ? 'low' : shared ? 'medium' : 'high',
        rule,
        evidence: [...faulty.map((s) => s.id), ...neighbours.map((s) => s.id)],
        unverified: [...(neighbours.length === 0 ? (['no-neighbour-checked'] as const) : []), 'car-not-checked'],
      });
    }
  };
  local('lamp', 'one-lamp', (item) => `lamp:${item}`);
  local('needle', 'one-needle', (item) => `needle:${item as GaugeId}`);

  const backlight = sightings.filter((s) => s.subject === 'backlight');
  if (!shared && backlight.some(bad)) {
    put({
      block: 'backlight',
      confidence: 'low',
      rule: 'backlight-alone',
      evidence: backlight.filter(bad).map((s) => s.id),
      unverified: ['illumination-not-wired', ...(measuredSupply ? [] : (['supply-not-measured'] as const))],
    });
  }

  /* ---- 4. fine on the bench, wrong in the car: not in the cluster ---- */

  const subject = mandate?.subject ?? null;
  const about = sightings.filter((s) => (subject ? s.item === subject : s.subject !== 'whole'));
  if (mandate && (mandate.where === 'car' || mandate.where === 'unknown') && out.length === 0 && about.length > 0 && about.every((s) => !bad(s))) {
    const pushed = about.some((s) => provoked(s.conditions)) || shaken.length > 0;
    put({
      block: 'car-side',
      confidence: pushed && idle.length > 0 ? 'medium' : 'low',
      rule: 'fine-on-bench',
      evidence: [...about.map((s) => s.id), ...watches.map((w) => w.id)],
      unverified: [...(pushed ? [] : (['not-provoked'] as const)), 'input-not-driven', 'car-not-checked'],
    });
  }

  return out.sort((a, b) => RANK[a.confidence] - RANK[b.confidence]);
}
