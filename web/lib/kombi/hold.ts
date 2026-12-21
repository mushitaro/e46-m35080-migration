/**
 * HOLD and CYCLE - the two ways a diagnosis drives the cluster that a pass over the checks does not.
 *
 *   hold    a lamp, or every lamp, kept on for a bounded time, so a person can watch it - and tap
 *           the board, flex the connector, move the supply - while it is supposed to be steady
 *   cycle   one needle swept up and back several times, so a movement that catches shows where
 *
 * Neither adds a telegram. A hold is CHECKS' lamp command, left standing; a cycle is CHECKS' sweep,
 * repeated. Each byte still goes through KombiLink and so through `mayRun` - ON THE BENCH, the
 * variant, the lamp masks, the needle's range and step are decided there and nowhere else.
 *
 * What this file owns is the ENDING. A hold always ends with the lamps off, however it ended -
 * its time ran out, someone stopped it, the link threw - and it is bounded, so a tab left alone
 * cannot keep a lamp burning. A needle is given back by STOP (9F), which is the session's.
 *
 * The one ending that sends nothing is STOP itself: 9F has already handed every lamp back to the
 * cluster, and a lamps-off sent after it would be a new drive - it would take the lamps away from
 * the cluster again, with no session left to give them back.
 */

import { sweepNeedle, type Cancelled } from './checks';
import type { KombiLink } from './kombiLink';
import { lampBits, type GaugeId, type KombiVariant } from './protocol';

/** The longest a lamp is held. The same bound as a watch, so the two can run side by side. */
export const HOLD_MAX_MS = 60_000;
export const HOLD_DEFAULT_MS = 20_000;
/** How often a hold looks at its clock and its cancel flag. */
const HOLD_POLL_MS = 100;

/** What to hold: one lamp by its position, or every lamp this variant's mask allows. */
export type HoldTarget = { kind: 'lamp'; byte: number; bit: number } | { kind: 'all-lamps' };

export type HoldResult = {
  /** complete: ran its time. stopped: someone ended the hold. session-ended: STOP ended everything. */
  ended: 'complete' | 'stopped' | 'session-ended';
  heldMs: number;
  /**
   * Whether the cluster acknowledged the lamps going off again. False means: look at the cluster.
   * Null when the session's STOP took them back instead - how that went is the session's record.
   */
  released: boolean | null;
};

export function holdMs(want: number | undefined): number {
  const n = Number.isFinite(want) ? Math.round(want as number) : HOLD_DEFAULT_MS;
  return Math.min(HOLD_MAX_MS, Math.max(1000, n));
}

/**
 * The lamp bytes a hold lights: the one bit, or every lamp bit of the variant. What the screen
 * shows as commanded, and - for all lamps - what is sent. Whether a single bit IS a lamp is the
 * gate's question, asked when it is sent.
 */
export function holdBytes(variant: KombiVariant, target: HoldTarget): number[] {
  const all = lampBits(variant);
  const bytes = Array.from({ length: Math.max(...all.map((b) => b.byte)) }, () => 0);
  if (target.kind === 'lamp') {
    if (target.byte >= 1 && target.byte <= bytes.length) bytes[target.byte - 1] = 1 << target.bit;
    return bytes;
  }
  for (const b of all) bytes[b.byte - 1] = (bytes[b.byte - 1] ?? 0) | (1 << b.bit);
  return bytes;
}

/**
 * Lights the target, waits, and puts the lamps out. Throws what the lighting threw (a refusal by
 * the gate, the cluster's negative status, a timeout) - after trying to put the lamps out, because
 * a command that timed out may have landed.
 */
export async function holdLamps(
  link: KombiLink,
  target: HoldTarget,
  opts: {
    durationMs?: number;
    cancelled: Cancelled;
    /** True once the session has been ended (STOP, the cable lost): the hold then sends nothing more. */
    sessionEnded?: () => boolean;
    onLit?: () => void;
    now?: () => number;
    sleep?: (ms: number) => Promise<void>;
  },
): Promise<HoldResult> {
  const now = opts.now ?? Date.now;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const duration = holdMs(opts.durationMs);
  let lit = false;
  let startedAt = now();
  let ended: HoldResult['ended'] = 'complete';
  try {
    if (target.kind === 'lamp') await link.showLamp(target.byte, target.bit);
    else await link.setLamps(holdBytes(link.variant ?? 'KOMBI46', target));
    lit = true;
    startedAt = now();
    opts.onLit?.();
    while (now() - startedAt < duration) {
      if (opts.cancelled()) {
        ended = 'stopped';
        break;
      }
      await sleep(HOLD_POLL_MS);
    }
  } catch (e) {
    if (!opts.sessionEnded?.()) await lampsOffQuietly(link);
    throw e;
  }
  const heldMs = lit ? now() - startedAt : 0;
  if (opts.sessionEnded?.()) return { ended: 'session-ended', heldMs, released: null };
  return { ended, heldMs, released: await lampsOffQuietly(link) };
}

/** Lamps off, reporting whether the cluster acknowledged it. Never throws: it runs on the way out. */
async function lampsOffQuietly(link: KombiLink): Promise<boolean> {
  try {
    await link.lampsOff();
    return true;
  } catch {
    return false;
  }
}

/** The most sweeps one cycle makes. */
export const CYCLE_MAX = 5;

/**
 * Sweeps one needle up and back `times` times, stopping between steps when cancelled. Leaves the
 * needle at the rest angle, still held by this tool: STOP gives it back.
 */
export async function cycleNeedle(
  link: KombiLink,
  gauge: GaugeId,
  times: number,
  opts: { cancelled: Cancelled; dwellMs?: number; onStep?: (degrees: number, sweep: number) => void },
): Promise<{ ended: 'complete' | 'stopped'; sweeps: number }> {
  const n = Math.min(CYCLE_MAX, Math.max(1, Math.round(times) || 1));
  for (let sweep = 0; sweep < n; sweep++) {
    const r = await sweepNeedle(link, gauge, {
      cancelled: opts.cancelled,
      dwellMs: opts.dwellMs,
      onStep: (d) => opts.onStep?.(d, sweep + 1),
    });
    if (r === 'cancelled') return { ended: 'stopped', sweeps: sweep };
  }
  return { ended: 'complete', sweeps: n };
}
