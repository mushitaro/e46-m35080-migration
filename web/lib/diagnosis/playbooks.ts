/**
 * The playbooks: for each symptom, the steps that tell a shared cause from a local one, in the
 * order that costs least - ask first, then look, then provoke, then measure.
 *
 * Written by this tool. Not one step comes out of a BMW document: they are what anyone does at a
 * bench with something that flickers.
 *
 * A step is a KIND OF EVIDENCE to get, not a button. Whether it has been got is read off the case
 * (`stepStates`), so a step is done because its evidence exists - whoever recorded it, in whatever
 * order - and a person may still mark one done or skipped by hand (the car is not here; there is no
 * meter). What to say for a step is copy (lib/copy/diagnosis.ts); how to act on one is the screen's
 * and the assistant's, through the same hook.
 */

import type { KombiVariant } from '@/lib/kombi/protocol';
import type { Case, Entry, PlanStep, Symptom } from './case';
import { mandateOf, planOf } from './case';

export const STEPS = [
  /** Where does it happen - in the car only, or on the bench too? */
  'where',
  /** The cluster's own analogue readings, once, as a baseline. */
  'analog',
  /** Hold the lamp the owner named, and say how it looks. */
  'hold-subject',
  /** Hold a different lamp: is it only that one? */
  'hold-neighbour',
  /** Hold every lamp: do they all do it? */
  'hold-all',
  /** Sweep the needle the owner named. */
  'cycle-subject',
  /** Sweep a different needle. */
  'cycle-neighbour',
  /** Look at the illumination as the bench shows it. */
  'look-backlight',
  /** Watch the inputs and the analogue block with the board left alone. */
  'watch-idle',
  /** The same watch while the board is tapped and the plug is flexed. */
  'watch-provoked',
  /** The supply at the cluster's own pins, with a meter. */
  'measure-supply',
] as const;
export type StepId = (typeof STEPS)[number];

export const PLAYBOOKS: Record<Symptom, readonly StepId[]> = {
  'warning-lamp': ['where', 'analog', 'hold-subject', 'hold-neighbour', 'hold-all', 'watch-idle', 'watch-provoked', 'measure-supply'],
  backlight: ['where', 'analog', 'look-backlight', 'hold-all', 'watch-idle', 'watch-provoked', 'measure-supply'],
  needle: ['where', 'analog', 'cycle-subject', 'cycle-neighbour', 'watch-idle', 'watch-provoked', 'measure-supply'],
  restart: ['where', 'analog', 'watch-idle', 'watch-provoked', 'hold-all', 'measure-supply'],
};

/** The steps for a symptom on this variant. A KOMBIR40 has no analogue read on its list, so no such step. */
export function playbookFor(symptom: Symptom, variant: KombiVariant | null): StepId[] {
  return PLAYBOOKS[symptom].filter((s) => s !== 'analog' || variant !== 'KOMBIR40');
}

/** What a step needs before it can be acted on. The screen says why a step waits; the gate still decides. */
export type Needs = 'nothing' | 'session' | 'bench';
export const STEP_NEEDS: Record<StepId, Needs> = {
  where: 'nothing',
  analog: 'session',
  'hold-subject': 'bench',
  'hold-neighbour': 'bench',
  'hold-all': 'bench',
  'cycle-subject': 'bench',
  'cycle-neighbour': 'bench',
  'look-backlight': 'nothing',
  'watch-idle': 'session',
  'watch-provoked': 'session',
  'measure-supply': 'nothing',
};

type Of<K extends Entry['kind']> = Extract<Entry, { kind: K }>;

/** Whether the case already holds the evidence a step is for. */
export function evidenceFor(step: StepId, c: Case): boolean {
  const mandate = mandateOf(c);
  const subject = mandate?.subject ?? null;
  const sightings = c.entries.filter((e): e is Of<'sighting'> => e.kind === 'sighting');
  const watches = c.entries.filter((e): e is Of<'probe'> => e.kind === 'probe' && e.probe.ok && e.probe.kind === 'watch');
  const provoked = (e: { conditions: readonly string[] }) => e.conditions.includes('tap') || e.conditions.includes('flex');
  switch (step) {
    case 'where':
      return !!mandate && mandate.where !== 'unknown';
    case 'analog':
      return c.entries.some((e) => e.kind === 'probe' && e.probe.kind === 'analog');
    case 'hold-subject':
      return sightings.some((s) => s.subject === 'lamp' && s.item !== 'all-lamps' && (subject === null || s.item === subject));
    case 'hold-neighbour':
      return subject !== null && sightings.some((s) => s.subject === 'lamp' && s.item !== 'all-lamps' && s.item !== subject);
    case 'hold-all':
      return sightings.some((s) => s.item === 'all-lamps');
    case 'cycle-subject':
      return sightings.some((s) => s.subject === 'needle' && (subject === null || s.item === subject));
    case 'cycle-neighbour':
      return subject !== null && sightings.some((s) => s.subject === 'needle' && s.item !== subject);
    case 'look-backlight':
      return sightings.some((s) => s.subject === 'backlight');
    case 'watch-idle':
      return watches.some((w) => !provoked(w));
    case 'watch-provoked':
      return watches.some(provoked);
    case 'measure-supply':
      return c.entries.some((e) => e.kind === 'measure' && (e.unit === 'V' || e.unit === 'mV'));
  }
}

/**
 * The plan with each step's state: a mark made by hand wins (a step skipped stays skipped), and a
 * step nobody marked is done once its evidence is in the case.
 */
export function stepStates(c: Case): PlanStep[] {
  return planOf(c).map((s) => {
    if (s.state !== 'todo') return s;
    const known = (STEPS as readonly string[]).includes(s.id);
    return known && evidenceFor(s.id as StepId, c) ? { id: s.id, state: 'done' } : s;
  });
}

/** The first step still to do, or null when the plan is through. */
export function nextStep(c: Case): StepId | null {
  const next = stepStates(c).find((s) => s.state === 'todo');
  return next && (STEPS as readonly string[]).includes(next.id) ? (next.id as StepId) : null;
}
