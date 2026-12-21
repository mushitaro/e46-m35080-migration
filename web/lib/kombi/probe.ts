/**
 * A PROBE: one thing a diagnosis asked of the cluster, and what came of it.
 *
 * CHECKS keeps the LATEST answer per item, because it is a pass over the cluster as it is now. A
 * diagnosis repeats the same thing under different conditions (a hold, then the same hold while
 * the board is tapped), so its results are a list that only grows - each with an id a finding can
 * point at as its evidence (lib/diagnosis).
 *
 * A probe that failed is kept too, with why: "the cluster stopped answering during the hold" is
 * evidence, and an absence would not be.
 */

import type { GaugeId } from './protocol';
import type { HoldResult } from './hold';
import type { GateRefusal } from './runGate';
import type { WatchPlan, WatchSummary } from './watch';

export type ProbeKind = 'analog' | 'watch' | 'hold' | 'cycle';

export type ProbeFailure = { code: string; message: string; refused: GateRefusal | null };

type Base = { id: string; at: number };

export type ProbeRecord =
  | (Base & { kind: 'analog'; ok: true; bytes: string })
  | (Base & { kind: 'watch'; ok: true; plan: WatchPlan; summary: WatchSummary })
  /** `target` is a lamp key (`B2.b5`) or `all-lamps`. */
  | (Base & { kind: 'hold'; ok: true; target: string; result: HoldResult })
  | (Base & { kind: 'cycle'; ok: true; gauge: GaugeId; result: { ended: 'complete' | 'stopped'; sweeps: number } })
  | (Base & { kind: ProbeKind; ok: false; what: string; failure: ProbeFailure });

/** `p3` - short, in order, unique within a session: what an evidence reference names. */
export const probeId = (n: number) => `p${n}`;

/** What a drive in progress is, for the screen and for whoever asks "what is it doing". */
export type Driving =
  | { kind: 'hold'; target: string; startedAt: number; durationMs: number; by: Actor }
  | { kind: 'cycle'; gauge: GaugeId; sweep: number; times: number; by: Actor };

export type Watching = { startedAt: number; plan: WatchPlan; rounds: number; by: Actor };

/** Who started it: a person at the screen, or the owner's assistant on their word. */
export type Actor = 'screen' | 'chat';
