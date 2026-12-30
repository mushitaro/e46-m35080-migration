/**
 * The cluster link: every telegram this tool sends a cluster goes through here, and through mayRun
 * first.
 *
 * Underneath is Mate's link (time, order, repeats, late answers); kombiPeer.ts tells it what a cluster
 * is. It is held privately: a caller that had it could send any bytes it liked and the gate would be a
 * suggestion. mayRun is Mate's `Gate`, so it is asked again right before every single send, repeats and
 * markers included. The heartbeat and the session end go through it too.
 *
 * Retries follow tsunagi-m-link section 19. A telegram that did not arrive is re-sent when sending
 * it twice changes nothing: a read, or a drive that SETS a state (this needle at 40 degrees, these
 * lamps). The gong and the piezo are events - a lost reply does not mean a lost chime - so they get
 * one attempt. A negative reply is never re-sent: the cluster heard it and said no.
 *
 * An answer does not say what it answers: an EEPROM reply carries no address. So while a telegram that
 * got no answer may still get one, a marker goes in front of the next telegram and what comes before the
 * marker's answer is given to nobody. When every answer comes, nothing extra is sent.
 *
 * One operation at a time; a second one is refused with GATE_HELD before anything is sent. The only
 * thing here that runs without a reader's click is the heartbeat, so a click that lands during one
 * waits for its turn instead of failing. STOP does not wait: it goes ahead of everything, and after the
 * 9F nothing is sent, no marker either.
 *
 * Every approved telegram is logged with what came of it (`sent`): what was asked, next to what
 * happened (tsunagi-m-link section 15). The TEST report is built from that log, and the tests audit
 * the device's own trace against it.
 */

import {
  DS2_DEFAULT_TIMINGS,
  Ds2Error,
  Ds2Status,
  buildDs2Frame,
  classifyEchoMismatch,
  describeStatus,
  isDs2Error,
  toHex,
  type Ds2ErrorCode,
  type Ds2ErrorKind,
  type Ds2Frame,
  type Ds2Timings,
} from '@tsunagi/ds2-core';
import { Link, LinkError, permitWrite, type CablePort, type OwnSteps, type Peer } from '@tsunagi/mate';
import * as drives from './actuations';
import { DS2_LINE, cableError } from './cable';
import {
  decodeAnalog,
  decodeEeprom,
  decodeFaults,
  decodeIdent,
  decodeInputs,
  decodeOdometer,
  decodeVin,
  type Decoded,
  type Ident,
  type PortValue,
} from './decode';
import { bodyOf, ds2Framing, frameOf, judge, markerFor, requestOf } from './kombiPeer';
import { EEPROM_MAX_WORDS, KOMBI_ADDRESS, KombiControl, type GaugeId, type KombiRequest, type KombiVariant } from './protocol';
import * as reads from './reads';
import {
  clusterHeldNeedles,
  mayRun,
  nextNeedleSpan,
  type GateContext,
  type GateRefusal,
  type NeedleSpan,
  type RequestClass,
  type RequestKind,
} from './runGate';
import { variantOf } from './variant';

/** Refused by mayRun. Nothing was sent. */
export class KombiGateError extends Error {
  constructor(
    readonly reason: GateRefusal,
    readonly kind: RequestKind | null,
    readonly request: KombiRequest,
  ) {
    super(`not sent: ${kind ?? 'a telegram not on the list'} refused by the gate (${reason})`);
    this.name = 'KombiGateError';
  }
}

export type SentOutcome =
  | { kind: 'pending' }
  | { kind: 'acknowledged' }
  /** The cluster answered with a negative status, recorded as its number. */
  | { kind: 'rejected'; status: number; description: string }
  /** No usable answer: the error's code, verbatim, and for a timeout where the line went quiet. */
  | { kind: 'failed'; code: string; message: string; silence?: LineSilence }
  /** The gate stayed held past the wait; the bytes never left. */
  | { kind: 'not-sent' };

/**
 * Where a telegram that timed out went quiet - carried as data (tsunagi-m-link section 6), because
 * the four need opposite checks and one READ_TIMEOUT hides which it was.
 *
 *   no-echo       not even our own telegram came back: the cable is not driving the K-line, so
 *                 nothing reached the cluster (the cable's power on OBD 16, its port, its mode)
 *   partial-echo  part of it came back: something pulled the line down while we sent
 *   no-answer     it went out and came back whole, and the cluster said nothing (the wire to it,
 *                 its pin, its supply)
 *   cut-short     the cluster began to answer and stopped
 */
export type LineSilence = 'no-echo' | 'partial-echo' | 'no-answer' | 'cut-short';

/** The silence a failure was. Null when something came that was wrong rather than missing. */
export function silenceOf(e: unknown): LineSilence | null {
  const link = isDs2Error(e) ? e.cause : e;
  if (!(link instanceof LinkError)) return null;
  switch (link.code) {
    case 'not-returned':
      return link.returned === 'nothing' ? 'no-echo' : link.returned === 'part' ? 'partial-echo' : null;
    case 'no-answer':
      return 'no-answer';
    case 'cut-short':
      return 'cut-short';
    default:
      return null;
  }
}

export type SentRecord = {
  kind: RequestKind;
  cls: RequestClass;
  /** The whole telegram as it goes on the wire, checksum included. */
  frame: Uint8Array;
  /** Wall-clock milliseconds, for the report. */
  at: number;
  outcome: SentOutcome;
};

export type Identity = {
  ident: Decoded<Ident>;
  variant: KombiVariant | null;
  /** IDENT's payload as it came, decoded or not: what to look at when the variant is not named. */
  reply: Uint8Array;
};

export type KombiLinkOptions = {
  timings?: Partial<Ds2Timings>;
};

/** How often a click that met a held gate looks again. */
const GATE_POLL_MS = 20;

/**
 * The quiet the cluster gets behind an answer before it is asked again. On a car (2026-12-30, KOMBI46R) it heard a
 * fault read sent straight behind its answer to IDENT 0 times of 16, and 16 of 16 after 40 ms. The 0 to 40 ms that
 * changed nothing (ds2-core, link.ts) were measured on the DME. Not measured for the other telegrams, nor for KOMBI46
 * and KOMBIR40. It is counted from the end of the last exchange, so it costs nothing where a person or the app took that long anyway.
 */
export const REST_MS = 50;

/** The heartbeat: onto the line as it is, and the line left as it is behind it. The next real operation clears it. */
const AS_IT_IS: OwnSteps = { clear: 'after-a-failure', settle: 'never', clearAtEnd: false, source: 'packages/ds2-core/src/link.ts, exchangeInner' };

/** STOP: how many 9Fs may stay without an answer, and how many go out in all. */
const STOP_SILENT = 2;
const STOP_SENDS = 8;
/** At the most this many failed telegrams are reckoned with, or an hour without ignition would cost a STOP dozens of 9Fs. */
const STOP_RECKONS = 3;

/** A telegram can get through after a marker the cluster did not hear: by a later try the line was clear. */
const MARKER_UNANSWERED: SentOutcome = { kind: 'failed', code: 'READ_TIMEOUT', message: 'no answer to the check in front of the next telegram' };

/** How long a permit holds: until the telegram has had its turn behind what is on the wire and a marker. */
const PERMIT_MS = 30_000;

/** What must not be sent twice, or goes ahead of everything. Mate calls it a write; all else may be repeated. */
const ONCE: ReadonlySet<RequestKind> = new Set(['gong', 'piezo', 'end-session']);

export class KombiLink {
  private readonly cable: CablePort;
  private readonly timings: Ds2Timings;
  private link: Link | null = null;
  private connected = false;
  /** An operation has the line. */
  private held = false;
  /** STOPs on their way. While there is one, nothing but 9F leaves: no repeat, and no click that was waiting. */
  private stopping = 0;
  /** Ends what is under way when a STOP comes. */
  private letGo = new AbortController();
  private ctx: GateContext = { variant: null, benchConfirmed: false, needles: clusterHeldNeedles() };
  private identity: Identity | null = null;
  private readonly log: SentRecord[] = [];
  /** The marker that is out, until it is known what came of it. */
  private marker: SentRecord | null = null;
  private markerAnswered = false;
  /** Telegrams that failed since the last session end: each may still be acknowledged, unknown to the link. */
  private failedSince = 0;
  /** The cluster, with a marker for the telegrams whose answer is read. */
  private readonly peer: Peer;
  /** The same for the heartbeat: nobody reads its answer, so nothing is put in front of it. */
  private readonly unmarked: Peer;

  constructor(cable: CablePort, options: KombiLinkOptions = {}) {
    this.cable = cable;
    this.timings = { ...DS2_DEFAULT_TIMINGS, ...options.timings };
    this.unmarked = {
      name: 'the cluster',
      address: KOMBI_ADDRESS,
      framing: ds2Framing,
      timing: { answerMs: this.timings.responseTimeoutMs, restMs: REST_MS },
      judge: (asked, reply) => {
        const verdict = judge(asked, reply.body, (this.link?.openRequests(this.unmarked) ?? 0) > 0, this.identityBody);
        if (verdict === 'answer' && this.marker && toHex(this.marker.frame.subarray(2, -1)) === toHex(asked)) this.markerAnswered = true;
        return verdict;
      },
    };
    this.peer = { ...this.unmarked, marker: (open) => this.markBehind(open) };
  }

  /** Where the last telegram went quiet, when it timed out: what a failed CONNECT tells the reader to check. */
  get lastSilence(): LineSilence | null {
    const outcome = this.log.at(-1)?.outcome;
    return outcome?.kind === 'failed' ? (outcome.silence ?? null) : null;
  }

  get isConnected(): boolean {
    return this.connected;
  }

  /** An exchange is on the wire right now. */
  get isBusy(): boolean {
    return this.held || this.stopping > 0;
  }

  get variant(): KombiVariant | null {
    return this.ctx.variant;
  }

  get ident(): Identity | null {
    return this.identity;
  }

  get benchConfirmed(): boolean {
    return this.ctx.benchConfirmed;
  }

  /** The gate's view of this link, for a UI that has to say what the gate will say. */
  get gateContext(): GateContext {
    return this.ctx;
  }

  needleSpan(gauge: GaugeId): NeedleSpan {
    return this.ctx.needles[gauge];
  }

  /** Every telegram the gate approved, in the order it was handed to the wire, with what came of it. */
  get sent(): readonly SentRecord[] {
    return this.log;
  }

  /** The reader's statement that the cluster is out of the car. Drives wait for it. */
  setBenchConfirmed(on: boolean): void {
    this.ctx = { ...this.ctx, benchConfirmed: on };
  }

  /* ------------------------------- connection ------------------------------- */

  /**
   * Opens the port and asks the cluster who it is. A cluster that does not answer IDENT is not
   * connected: the port is closed again and the error is the caller's.
   */
  async connect(): Promise<Identity> {
    await this.open();
    this.connected = true;
    try {
      return await this.identify();
    } catch (e) {
      this.connected = false;
      await this.close().catch(() => {});
      throw e;
    }
  }

  /** IDENT, and the variant it names. Also the way to ask again after a reply that did not decode. */
  async identify(): Promise<Identity> {
    const frame = await this.send(reads.readIdent(), 3);
    const ident = decodeIdent(frame.payload);
    // Only a positive answer names a cluster, as in the group file.
    const variant = frame.controlOrStatus === Ds2Status.ACKNOWLEDGE ? variantOf(frame.payload) : null;
    this.ctx = { ...this.ctx, variant };
    this.identity = { ident, variant, reply: Uint8Array.from(frame.payload) };
    return this.identity;
  }

  /**
   * Ends the session, and with it every output this tool was holding: the cluster takes its
   * needles and lamps back. Best effort - true only when the cluster acknowledged it.
   *
   * Whether or not the reply came, no needle is where this tool left it for certain any more, so
   * every needle goes back to "held by the cluster" and the next move starts at the rest angle.
   */
  async stop(): Promise<boolean> {
    let ended = false;
    if (this.connected) {
      this.stopping += 1;
      this.letGo.abort();
      try {
        ended = await this.endSession();
      } finally {
        this.stopping -= 1;
        if (this.stopping === 0) this.letGo = new AbortController();
      }
    }
    this.ctx = { ...this.ctx, needles: clusterHeldNeedles() };
    return ended;
  }

  /** stop(), then close the port. The bench confirmation goes with the connection. */
  async disconnect(): Promise<void> {
    if (this.connected) await this.stop();
    this.connected = false;
    this.ctx = { variant: null, benchConfirmed: false, needles: clusterHeldNeedles() };
    await this.close();
  }

  private async open(): Promise<void> {
    await this.cable.connect().catch((e: unknown) => {
      throw cableError(e);
    });
    const t = this.timings;
    this.link = new Link({
      cable: this.cable,
      baudRate: DS2_LINE.baudRate,
      returnsOwnBytes: true,
      steps: {
        againAfterMs: t.retryDelayMs,
        faultRestMs: t.breakSettleMs,
        faultRounds: t.breakRecoveryRounds,
        settleMs: t.resyncSettleMs,
        quietMs: t.drainQuietMs,
        quietRounds: t.drainMaxRounds,
        resumeMs: t.readRecoverySettleMs,
        source: 'packages/ds2-core/src/link.ts, DS2_DEFAULT_TIMINGS',
      },
      readTries: 3,
      gate: (_, body) => {
        const req = requestOf(body);
        if (this.stopping > 0 && req.control !== KombiControl.END_SESSION) return { refused: 'the session is being ended' };
        const verdict = mayRun(req, this.ctx);
        if (!verdict.ok) return { refused: verdict.reason };
        return ONCE.has(verdict.kind) ? 'write' : 'read';
      },
    });
  }

  private async close(): Promise<void> {
    this.link?.close();
    this.link = null;
    await this.cable.disconnect();
  }

  /**
   * Tester present, on the hook's timer. Never throws, never waits: when the gate is held the line
   * is busy anyway and the beat is skipped (tsunagi-m-link section 5). Nothing should branch on
   * the result.
   */
  async keepAlive(): Promise<boolean> {
    if (!this.connected || this.isBusy) return false;
    const req = reads.keepAlive();
    const verdict = mayRun(req, this.ctx);
    if (!verdict.ok) return false;
    try {
      // No repeat: a heartbeat that fails is simply a missed beat.
      return (await this.onWire(req, verdict.kind, verdict.cls, 1, true)).controlOrStatus === Ds2Status.ACKNOWLEDGE;
    } catch {
      return false;
    }
  }

  /* ---------------------------------- reads --------------------------------- */

  async readVin(): Promise<Decoded<string>> {
    return decodeVin(this.positive(await this.send(reads.readVin(), 3), 'VIN read').payload);
  }

  async readOdometer(): Promise<Decoded<number>> {
    return decodeOdometer(this.positive(await this.send(reads.readOdometer(), 3), 'Odometer read').payload);
  }

  async readFaults(): Promise<Decoded<Uint8Array>> {
    return decodeFaults(this.positive(await this.send(reads.readFaults(), 3), 'Fault memory read').payload);
  }

  async readInputs(): Promise<Decoded<PortValue[]>> {
    const replies: Uint8Array[] = [];
    for (const req of reads.readInputs(this.buildVariant())) {
      replies.push(this.positive(await this.send(req, 3), 'Input read').payload);
    }
    // Refused before anything was sent while the variant is unknown, so the variant is known here.
    return decodeInputs(this.ctx.variant!, replies);
  }

  /** The analogue block, raw. Refused by the gate on a variant that has no such read. */
  async readAnalog(): Promise<Decoded<Uint8Array>> {
    return decodeAnalog(this.positive(await this.send(reads.readAnalog(), 3), 'Analogue read').payload);
  }

  async readEeprom(word: number, count: number): Promise<Decoded<Uint8Array>> {
    const frame = this.positive(await this.send(reads.readEeprom(this.buildVariant(), word, count), 3), 'EEPROM read');
    return decodeEeprom(frame.payload, count);
  }

  /**
   * `count` words from `word`, as one byte array, read in the largest pieces the cluster takes.
   * Each piece is its own telegram and its own gate decision.
   */
  async readEepromWords(
    word: number,
    count: number,
    onProgress?: (done: number, total: number) => void,
  ): Promise<Decoded<Uint8Array>> {
    const out = new Uint8Array(count * 2);
    for (let done = 0; done < count; ) {
      const n = Math.min(EEPROM_MAX_WORDS, count - done);
      const part = await this.readEeprom(word + done, n);
      if (!part.ok) return part;
      out.set(part.value, done * 2);
      done += n;
      onProgress?.(done, count);
    }
    return { ok: true, value: out };
  }

  /* --------------------------------- drives --------------------------------- */

  /**
   * Holds a needle at `degrees`, and keeps the gate's idea of where it is honest: acknowledged, it
   * is there; refused - by the gate or by the cluster - it has not moved; no answer, it may be at
   * either end, and the next move has to suit both.
   */
  async setNeedle(gauge: GaugeId, degrees: number): Promise<void> {
    const before = this.ctx.needles[gauge];
    let frame: Ds2Frame;
    try {
      frame = await this.send(drives.setNeedle(this.buildVariant(), gauge, degrees), 3);
    } catch (e) {
      if (mayHaveLanded(e)) this.moveNeedle(gauge, nextNeedleSpan(before, degrees, false));
      throw e;
    }
    if (frame.controlOrStatus === Ds2Status.ACKNOWLEDGE) this.moveNeedle(gauge, nextNeedleSpan(before, degrees, true));
    this.positive(frame, 'Needle');
  }

  private moveNeedle(gauge: GaugeId, span: NeedleSpan): void {
    this.ctx = { ...this.ctx, needles: { ...this.ctx.needles, [gauge]: span } };
  }

  async setLamps(bytes: readonly number[]): Promise<void> {
    this.positive(await this.send(drives.setLamps(this.buildVariant(), bytes), 3), 'Lamps');
  }

  /** One lamp on, every other lamp off. */
  async showLamp(byte: number, bit: number): Promise<void> {
    this.positive(await this.send(drives.oneLamp(this.buildVariant(), byte, bit), 3), 'Lamp');
  }

  async lampsOff(): Promise<void> {
    this.positive(await this.send(drives.lampsOff(this.buildVariant()), 3), 'Lamps off');
  }

  /** Indicators, high beam, rear fog - a KOMBI46 only. */
  async setOutputs(bits: number): Promise<void> {
    this.positive(await this.send(drives.setOutputs(bits), 3), 'Outputs');
  }

  async soundGong(): Promise<void> {
    this.positive(await this.send(drives.soundGong(), 1), 'Gong');
  }

  async soundPiezo(): Promise<void> {
    this.positive(await this.send(drives.soundPiezo(), 1), 'Piezo');
  }

  /* -------------------------------- the path -------------------------------- */

  /**
   * The variant a variant-shaped telegram is BUILT for. While IDENT has not named one, the
   * telegram is built for KOMBI46 only so there are bytes to ask about - and the gate, seeing no
   * variant in the context, refuses them before anything is sent. The link does not refuse on its
   * own: a second place deciding would be a second decider.
   */
  private buildVariant(): KombiVariant {
    return this.ctx.variant ?? 'KOMBI46';
  }

  private record(req: KombiRequest, kind: RequestKind, cls: RequestClass): SentRecord {
    const record: SentRecord = {
      kind,
      cls,
      frame: buildDs2Frame(KOMBI_ADDRESS, req.control, req.payload),
      at: Date.now(),
      outcome: { kind: 'pending' },
    };
    this.log.push(record);
    return record;
  }

  /**
   * The one way a telegram leaves: the gate, the log, then the wire. `attempts` is 1 for anything
   * that must not be sent twice.
   */
  private async send(req: KombiRequest, attempts: number): Promise<Ds2Frame> {
    if (!this.connected) {
      throw new Ds2Error('NOT_CONNECTED', 'The cluster link is not connected.', { kind: 'protocol' });
    }
    const verdict = mayRun(req, this.ctx);
    if (!verdict.ok) throw new KombiGateError(verdict.reason, verdict.kind, req);
    return this.onWire(req, verdict.kind, verdict.cls, attempts);
  }

  private async onWire(req: KombiRequest, kind: RequestKind, cls: RequestClass, attempts: number, beat = false): Promise<Ds2Frame> {
    const record = this.record(req, kind, cls);
    try {
      // Taken in the same step where the line is free, so nothing can slip in between.
      if (this.isBusy) await this.turn();
    } catch (e) {
      record.outcome = { kind: 'not-sent' };
      throw e;
    }
    const body = bodyOf(req);
    const { signal } = this.letGo;
    this.held = true;
    try {
      const link = this.link!;
      const peer = beat ? this.unmarked : this.peer;
      const answer = ONCE.has(kind)
        ? link.write(peer, body, permitWrite(peer, body, PERMIT_MS), { signal })
        : link.read(peer, body, { tries: attempts, signal, ...(beat ? { steps: AS_IT_IS } : {}) });
      const frame = frameOf(await answer.catch(refusal));
      this.markerDone(MARKER_UNANSWERED);
      record.outcome = outcomeOf(frame);
      return frame;
    } catch (e) {
      const error = this.explain(e, body);
      const outcome = failureOf(error);
      // Not sent: it was the marker in front of it that failed.
      this.markerDone(e instanceof LinkError && e.outcome === 'not-sent' ? outcome : MARKER_UNANSWERED);
      record.outcome = outcome;
      this.failedSince = Math.min(this.failedSince + 1, STOP_RECKONS);
      throw error;
    } finally {
      this.held = false;
    }
  }

  /**
   * The line, once whoever has it is done: a heartbeat, mostly. A click that is still waiting when STOP
   * is pressed gives up, or it would go out behind the 9F.
   */
  private async turn(): Promise<void> {
    const deadline = Date.now() + this.timings.responseTimeoutMs * 3;
    while (this.isBusy) {
      if (Date.now() >= deadline || this.stopping > 0) {
        throw new Ds2Error('GATE_HELD', 'Another device operation is already in progress', { kind: 'protocol' });
      }
      await sleep(GATE_POLL_MS);
    }
  }

  /**
   * 9F, ahead of everything, and once more when it got no answer. No marker goes with it: nothing may
   * follow a 9F but another one.
   *
   * An acknowledgement can be a late one, to a lamp or a heartbeat before the 9F. Each closes the oldest
   * telegram it fits and all before that, so another 9F is sent, while the cluster answers, until the
   * first one is among those. A line that lost what we sent hides a telegram from Mate's books altogether,
   * so each one that failed since the last session end takes one more acknowledged 9F.
   */
  private async endSession(): Promise<boolean> {
    const req = reads.endSession();
    const verdict = mayRun(req, this.ctx);
    const link = this.link;
    if (!verdict.ok || !link) return false;
    const record = this.record(req, verdict.kind, verdict.cls);
    const body = bodyOf(req);
    let silent = 0;
    let acknowledged = 0;
    for (let sends = 1; sends <= STOP_SENDS && silent < STOP_SILENT; sends++) {
      try {
        const sent = await link.writeAtOnce(this.peer, body, permitWrite(this.peer, body, PERMIT_MS));
        const reply = sent.kind === 'answered' ? sent.body : sent.reply;
        if (reply?.[0] === Ds2Status.ACKNOWLEDGE) acknowledged += 1;
        if (reply && (sent.kind === 'answered' || (reply[0] === Ds2Status.ACKNOWLEDGE && link.openRequests(this.peer) < sends))) {
          const frame = frameOf(reply);
          const ended = frame.controlOrStatus === Ds2Status.ACKNOWLEDGE;
          if (!ended || acknowledged > this.failedSince) {
            record.outcome = outcomeOf(frame);
            if (ended) this.failedSince = 0;
            return ended;
          }
        }
        record.outcome = failureOf(new Ds2Error('READ_TIMEOUT', sent.kind === 'left' ? sent.message : '', { kind: 'timeout' }));
        if (reply) continue;
      } catch (e) {
        record.outcome = failureOf(this.explain(e, body));
      }
      silent += 1;
      if (silent < STOP_SILENT) await sleep(this.cable.fault ? this.timings.breakSettleMs : this.timings.retryDelayMs);
    }
    return false;
  }

  /* ------------------------------ late answers ------------------------------ */

  /** What this cluster answers to IDENT, or null while that is not known. */
  private get identityBody(): Uint8Array | null {
    return this.identity ? Uint8Array.of(Ds2Status.ACKNOWLEDGE, ...this.identity.reply) : null;
  }

  /** Mate asks for a marker right before it sends it, so this is where it gets its line in the log. */
  private markBehind(open: readonly Uint8Array[]): Uint8Array | null {
    // One is still out from the try before: that one was not answered.
    this.markerDone(MARKER_UNANSWERED);
    const req = markerFor(open, this.ctx.variant, this.identityBody);
    if (!req) return null;
    const verdict = mayRun(req, this.ctx);
    if (!verdict.ok) return null;
    this.marker = this.record(req, verdict.kind, verdict.cls);
    this.markerAnswered = false;
    return bodyOf(req);
  }

  /** Closes the marker's line in the log: acknowledged when its own answer came, else `otherwise`. */
  private markerDone(otherwise: SentOutcome): void {
    if (this.marker) this.marker.outcome = this.markerAnswered ? { kind: 'acknowledged' } : otherwise;
    this.marker = null;
  }

  /* ------------------------------- the words -------------------------------- */

  /** Mate's failure in the codes the screens, the report and WATCH read. */
  private explain(e: unknown, body: Uint8Array): unknown {
    if (!(e instanceof LinkError)) return e;
    const error = (code: Ds2ErrorCode, kind: Ds2ErrorKind, detail: Record<string, unknown> = {}, more = '') =>
      new Ds2Error(code, more ? `${e.message} (${more})` : e.message, { kind, detail, cause: e });
    const got = e.received ?? new Uint8Array(0);
    switch (e.code) {
      case 'gate-closed':
      case 'no-permit':
        return error('NOT_SENT', 'refused');
      case 'cancelled':
        return new Ds2Error('NOT_SENT', 'Not sent: the session was ended.', { kind: 'refused', cause: e });
      case 'closed':
        return error('PORT_NOT_OPEN', 'protocol');
      case 'no-answer':
      case 'cut-short':
        return error('READ_TIMEOUT', 'timeout', { received: got.length });
      case 'not-returned': {
        if (e.returned !== 'other') return error('READ_TIMEOUT', 'timeout', { received: got.length });
        const analysis = classifyEchoMismatch(ds2Framing.encode(KOMBI_ADDRESS, body), got, KOMBI_ADDRESS);
        return error('ECHO_MISMATCH', analysis.kind, { analysis, got: toHex(got) }, analysis.verdict);
      }
      case 'broken-answer':
        if (got[0] !== KOMBI_ADDRESS) return error('ADDRESS_MISMATCH', 'desync', { got: toHex(got) });
        return got.length === 2 ? error('FRAME_LENGTH_INVALID', 'desync', { got: toHex(got) }) : error('CHECKSUM_MISMATCH', 'protocol', { got: toHex(got) });
      case 'declined':
        return error('NEGATIVE_RESPONSE', 'refused');
      case 'line-disturbed': {
        const fault = this.cable.fault?.name ?? causeName(e);
        // No fault: earlier answers took the whole time of this one, so for the caller it had none.
        return fault ? error('READ_FAILED', 'electrical', { errorName: fault }, fault) : error('READ_TIMEOUT', 'timeout');
      }
      case 'lost': {
        const own = cableError(innermost(e));
        return own instanceof Ds2Error ? own : error('READ_FAILED', 'electrical', { errorName: causeName(e) });
      }
    }
  }

  /** A negative status is a fact about the cluster: raised, never retried. */
  private positive(frame: Ds2Frame, what: string): Ds2Frame {
    if (frame.controlOrStatus === Ds2Status.ACKNOWLEDGE) return frame;
    const status = frame.controlOrStatus;
    const description = describeStatus(status);
    throw new Ds2Error('NEGATIVE_RESPONSE', `${what} rejected by the ECU: ${description} (status 0x${status.toString(16).padStart(2, '0')})`, {
      kind: 'refused',
      detail: { status, what, description },
    });
  }
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** A refusal is what the cluster said: it is read like any answer. */
function refusal(e: unknown): Uint8Array {
  if (e instanceof LinkError && e.code === 'declined' && e.reply) return e.reply;
  throw e;
}

/** The cable's own error, which the link may have wrapped more than once. */
function innermost(e: LinkError): unknown {
  let cause: unknown = e.cause;
  while (cause instanceof LinkError) cause = cause.cause;
  return cause;
}

function causeName(e: LinkError): string | null {
  const cause = innermost(e);
  if (!(cause instanceof Error)) return null;
  return cause.cause instanceof Error ? cause.cause.name : cause.name;
}

function outcomeOf(frame: Ds2Frame): SentOutcome {
  return frame.controlOrStatus === Ds2Status.ACKNOWLEDGE
    ? { kind: 'acknowledged' }
    : { kind: 'rejected', status: frame.controlOrStatus, description: describeStatus(frame.controlOrStatus) };
}

/** Whether bytes may have reached the cluster before this error: not when the gate or the link refused first. */
function mayHaveLanded(e: unknown): boolean {
  if (e instanceof KombiGateError) return false;
  return !(isDs2Error(e) && (e.code === 'GATE_HELD' || e.code === 'NOT_CONNECTED'));
}

function failureOf(e: unknown): SentOutcome {
  const silence = silenceOf(e);
  if (isDs2Error(e) && e.code === 'GATE_HELD') return { kind: 'not-sent' };
  return {
    kind: 'failed',
    code: isDs2Error(e) ? e.code : e instanceof Error ? e.name : 'unknown',
    message: e instanceof Error ? e.message : String(e),
    ...(silence ? { silence } : {}),
  };
}
