/**
 * What a person saw, and what they measured - the half of a bench diagnosis no telegram carries.
 *
 * CHECKS asks one question per item ("did it light?") and takes SEEN / NOT SEEN, because it is a
 * pass over everything. A diagnosis asks HOW it looked, and under what condition, because a lamp
 * that lights but flickers when the board is tapped is the whole finding.
 *
 * The words are this tool's own. Nothing here is a threshold or a verdict: `dim` is what the
 * person said, and a measurement is the number they read off their meter at a point they named.
 */

import type { Observation } from './checks';

/**
 * How a thing looked (or sounded, or moved).
 *
 *   steady    as it should be, and it stayed that way
 *   flicker   it comes and goes
 *   dim       lit, weaker than its neighbours
 *   dead      nothing - no light, no movement, no sound
 *   wrong     something ELSE answered: another lamp lit, another needle moved
 *   stuck     a needle that stops short, or catches at one place
 */
export const APPEARANCES = ['steady', 'flicker', 'dim', 'dead', 'wrong', 'stuck'] as const;
export type Appearance = (typeof APPEARANCES)[number];

/** What kind of thing was looked at - it decides which words make sense for it. */
export type SubjectKind = 'lamp' | 'needle' | 'backlight' | 'display' | 'sound' | 'whole';

const WORDS: Record<SubjectKind, readonly Appearance[]> = {
  lamp: ['steady', 'flicker', 'dim', 'dead', 'wrong'],
  needle: ['steady', 'flicker', 'stuck', 'dead', 'wrong'],
  backlight: ['steady', 'flicker', 'dim', 'dead'],
  display: ['steady', 'flicker', 'dim', 'dead', 'wrong'],
  sound: ['steady', 'dead', 'wrong'],
  whole: ['steady', 'flicker', 'dead'],
};

export function appearancesFor(kind: SubjectKind): readonly Appearance[] {
  return WORDS[kind];
}

/**
 * What was being done to the cluster while it was looked at. Recorded, not enforced: how hard to
 * tap and how far to move a supply are the bench's rules (docs/BENCH.md), not this file's.
 */
export const CONDITIONS = ['tap', 'flex', 'supply-low', 'supply-high', 'warm', 'cold'] as const;
export type Condition = (typeof CONDITIONS)[number];

/** CHECKS' answer, read in the wider vocabulary: seen is steady, not seen is dead. */
export function appearanceOf(observation: Observation): Appearance {
  return observation === 'seen' ? 'steady' : 'dead';
}

/** Whether an appearance says something is wrong. `steady` is the only one that does not. */
export const isFault = (a: Appearance) => a !== 'steady';

export type Unit = 'V' | 'mV' | 'mA' | 'A' | 'ohm' | 'degC';
export const UNITS: readonly Unit[] = ['V', 'mV', 'mA', 'A', 'ohm', 'degC'];

/** A number read off a meter. `point` is a pin (`X11175/4`) or a test point the reader named. */
export type Measurement = { point: string; value: number; unit: Unit; conditions: Condition[] };

/** A measurement that can be kept: a named point, a finite number, a known unit. */
export function validMeasurement(m: Measurement): boolean {
  return m.point.trim().length > 0 && Number.isFinite(m.value) && UNITS.includes(m.unit) && m.conditions.every((c) => CONDITIONS.includes(c));
}
