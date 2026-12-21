/**
 * WATCH - the same reads, over and over, and what changed between them.
 *
 * A fault that comes and goes is not in any one read. A watch repeats the reads the gate already
 * allows (the input ports, the analogue block) for a bounded time and keeps, per bit and per byte,
 * how often it changed and between which values - and every time the line went quiet, with where
 * (kombiLink.ts, LineSilence). It is the instrument under "does it flicker when I tap it".
 *
 * It adds NO telegram. Every round goes through KombiLink's own read methods, and so through
 * `mayRun`; a watch cannot send anything a single READ could not (test/kombiWatch.test.ts holds
 * that on the wire). It never drives: a lamp held on while a watch runs is held by someone else.
 *
 * What it does not do is say what a byte MEANS. Which analogue byte is the supply and which input
 * bit is which switch is reference data or a measurement at the bench - the summary names positions
 * (`A0`, `P3.b2`), and the reader or the playbook draws the conclusion.
 */

import { isDs2Error, toHex } from '@tsunagi/ds2-core';
import { analogKey, inputKey, type PortValue } from './decode';
import { KombiGateError, type KombiLink, type LineSilence } from './kombiLink';
import * as reads from './reads';
import { mayRun, type GateContext } from './runGate';

export type WatchSource = 'inputs' | 'analog';
export const WATCH_SOURCES: readonly WatchSource[] = ['inputs', 'analog'];

/** The longest a watch runs. Long enough to tap and flex a board; short enough to stay a test. */
export const WATCH_MAX_MS = 60_000;
/** The shortest pause between rounds: the line is shared with the heartbeat. */
export const WATCH_MIN_INTERVAL_MS = 200;
export const WATCH_DEFAULT_MS = 20_000;
export const WATCH_DEFAULT_INTERVAL_MS = 400;
/** Rounds in a row with no answer at all after which the watch stops asking: the cluster is gone, not flickering. */
export const WATCH_GIVE_UP_AFTER = 6;

export type WatchPlan = { sources: readonly WatchSource[]; durationMs: number; intervalMs: number };

/**
 * The sources the gate would let through right now - asked of the gate with the bytes a round
 * would send, never decided here (a KOMBIR40 has no analogue read on its list, so it has none).
 */
export function watchSources(ctx: GateContext): WatchSource[] {
  const variant = ctx.variant;
  if (!variant) return [];
  const probe: Record<WatchSource, boolean> = {
    inputs: reads.readInputs(variant).every((r) => mayRun(r, ctx).ok),
    analog: mayRun(reads.readAnalog(), ctx).ok,
  };
  return WATCH_SOURCES.filter((s) => probe[s]);
}

/** A plan clamped to what a watch may be: bounded in time, never faster than the line can share. */
export function watchPlan(want: Partial<WatchPlan>, available: readonly WatchSource[]): WatchPlan {
  const asked = want.sources ?? available;
  return {
    sources: WATCH_SOURCES.filter((s) => asked.includes(s) && available.includes(s)),
    durationMs: clamp(want.durationMs ?? WATCH_DEFAULT_MS, 1000, WATCH_MAX_MS),
    intervalMs: clamp(want.intervalMs ?? WATCH_DEFAULT_INTERVAL_MS, WATCH_MIN_INTERVAL_MS, 5000),
  };
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Number.isFinite(n) ? Math.round(n) : lo));

/** One input bit over the watch. Only bits that CHANGED are listed; `high` + `low` = samples. */
export type BitTally = { key: string; changes: number; high: number; low: number };
/** One analogue byte over the watch. Every byte is listed, moved or not. */
export type ByteTally = { key: string; first: number; last: number; min: number; max: number; changes: number };
/** A round that got no usable answer. */
export type WatchQuiet = { atMs: number; source: WatchSource; code: string; silence: LineSilence | null };

export type WatchSummary = {
  startedAt: number;
  durationMs: number;
  rounds: number;
  /** complete: ran its time. stopped: someone ended it. gave-up: the cluster stopped answering. */
  ended: 'complete' | 'stopped' | 'gave-up';
  inputs: { samples: number; first: PortValue[]; last: PortValue[]; changed: BitTally[] } | null;
  analog: { samples: number; first: string; last: string; bytes: ByteTally[] } | null;
  quiet: WatchQuiet[];
  /** IDENT read again at the end and held against the one from CONNECT. Null when it was not answered. */
  identChanged: boolean | null;
};

/**
 * The arithmetic of a watch, with no link in it, so it can be tested with made-up samples and fed
 * from anywhere.
 */
export class WatchTally {
  private inputSamples = 0;
  private firstInputs: PortValue[] | null = null;
  private lastInputs: PortValue[] | null = null;
  private readonly bits = new Map<string, BitTally>();
  private analogSamples = 0;
  private firstAnalog: Uint8Array | null = null;
  private lastAnalog: Uint8Array | null = null;
  private readonly bytes: ByteTally[] = [];
  readonly quiet: WatchQuiet[] = [];

  addInputs(ports: readonly PortValue[]): void {
    const prev = this.lastInputs;
    this.inputSamples += 1;
    for (const p of ports) {
      const before = prev?.find((x) => x.port === p.port)?.value;
      for (let bit = 0; bit < 8; bit++) {
        const key = inputKey(p.port, bit);
        const now = (p.value >> bit) & 1;
        let t = this.bits.get(key);
        if (!t) {
          t = { key, changes: 0, high: 0, low: 0 };
          this.bits.set(key, t);
        }
        if (now) t.high += 1;
        else t.low += 1;
        if (before !== undefined && ((before >> bit) & 1) !== now) t.changes += 1;
      }
    }
    this.firstInputs ??= ports.map((p) => ({ ...p }));
    this.lastInputs = ports.map((p) => ({ ...p }));
  }

  addAnalog(block: Uint8Array): void {
    const prev = this.lastAnalog;
    this.analogSamples += 1;
    block.forEach((value, i) => {
      const t = this.bytes[i];
      if (!t) {
        this.bytes[i] = { key: analogKey(i), first: value, last: value, min: value, max: value, changes: 0 };
        return;
      }
      if (prev && prev[i] !== undefined && prev[i] !== value) t.changes += 1;
      t.last = value;
      t.min = Math.min(t.min, value);
      t.max = Math.max(t.max, value);
    });
    this.firstAnalog ??= Uint8Array.from(block);
    this.lastAnalog = Uint8Array.from(block);
  }

  addQuiet(q: WatchQuiet): void {
    this.quiet.push(q);
  }

  summary(meta: Pick<WatchSummary, 'startedAt' | 'durationMs' | 'rounds' | 'ended' | 'identChanged'>): WatchSummary {
    return {
      ...meta,
      inputs:
        this.inputSamples === 0
          ? null
          : {
              samples: this.inputSamples,
              first: this.firstInputs ?? [],
              last: this.lastInputs ?? [],
              changed: [...this.bits.values()].filter((b) => b.changes > 0),
            },
      analog:
        this.analogSamples === 0
          ? null
          : {
              samples: this.analogSamples,
              first: toHex(this.firstAnalog ?? new Uint8Array(0)).toUpperCase(),
              last: toHex(this.lastAnalog ?? new Uint8Array(0)).toUpperCase(),
              bytes: this.bytes.map((b) => ({ ...b })),
            },
      quiet: [...this.quiet],
    };
  }
}

export type WatchOptions = {
  /** Asked before every round: true ends the watch at once ('stopped'). */
  cancelled: () => boolean;
  /** True while something else holds the line (a check, a drive being sent): the round is skipped, not queued. */
  busy?: () => boolean;
  onRound?: (rounds: number, elapsedMs: number) => void;
  /** Injected in tests. */
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
};

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Runs a watch on an open link. Resolves with the summary on every path that is about the CLUSTER
 * (it stopped answering, it answered a negative status, it restarted); throws only what is about
 * this tool or the cable - the gate refusing a read, the port gone - because those are not
 * findings.
 */
export async function runWatch(link: KombiLink, plan: WatchPlan, opts: WatchOptions): Promise<WatchSummary> {
  const now = opts.now ?? Date.now;
  const sleep = opts.sleep ?? wait;
  const tally = new WatchTally();
  const startedAt = now();
  const identBefore = link.ident ? toHex(link.ident.reply) : null;
  let rounds = 0;
  let quietRun = 0;
  let ended: WatchSummary['ended'] = 'complete';

  const round = async (source: WatchSource): Promise<boolean> => {
    try {
      if (source === 'inputs') {
        const d = await link.readInputs();
        if (d.ok) tally.addInputs(d.value);
        else tally.addQuiet({ atMs: now() - startedAt, source, code: `unreadable:${d.reason}`, silence: null });
      } else {
        const d = await link.readAnalog();
        if (d.ok) tally.addAnalog(d.value);
        else tally.addQuiet({ atMs: now() - startedAt, source, code: `unreadable:${d.reason}`, silence: null });
      }
      return true;
    } catch (e) {
      if (e instanceof KombiGateError || !isDs2Error(e) || CABLE_GONE.has(e.code)) throw e;
      tally.addQuiet({ atMs: now() - startedAt, source, code: e.code, silence: link.lastSilence });
      // A negative status is an answer: the cluster is there. Only a timeout counts toward giving up.
      return e.code !== 'READ_TIMEOUT';
    }
  };

  while (now() - startedAt < plan.durationMs && plan.sources.length > 0) {
    if (opts.cancelled()) {
      ended = 'stopped';
      break;
    }
    if (!opts.busy?.()) {
      let answered = false;
      for (const source of plan.sources) answered = (await round(source)) || answered;
      rounds += 1;
      quietRun = answered ? 0 : quietRun + 1;
      opts.onRound?.(rounds, now() - startedAt);
      if (quietRun >= WATCH_GIVE_UP_AFTER) {
        ended = 'gave-up';
        break;
      }
    }
    await sleep(plan.intervalMs);
  }

  // IDENT once more: a cluster that restarted into something else, or answers differently now, is a finding.
  let identChanged: boolean | null = null;
  if (ended !== 'stopped' && identBefore !== null) {
    try {
      identChanged = toHex((await link.identify()).reply) !== identBefore;
    } catch (e) {
      if (e instanceof KombiGateError || !isDs2Error(e) || CABLE_GONE.has(e.code)) throw e;
      tally.addQuiet({ atMs: now() - startedAt, source: 'inputs', code: `ident:${e.code}`, silence: link.lastSilence });
    }
  }

  return tally.summary({ startedAt, durationMs: now() - startedAt, rounds, ended, identChanged });
}

/** Codes after which the cable is gone, not the cluster quiet (the hook ends the session on these). */
const CABLE_GONE = new Set(['READ_FAILED', 'WRITE_FAILED', 'PORT_NOT_OPEN', 'NOT_CONNECTED']);
