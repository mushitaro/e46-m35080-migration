/**
 * The cluster link: every telegram this tool sends a cluster goes through here, and through mayRun
 * first.
 *
 * It owns a Mate Link and never hands it out. Mate asks its gate right before every single send,
 * repeats included, and the gate it is given here IS mayRun - so what was allowed when a telegram was
 * queued is asked again when its turn comes. The heartbeat and the session end go through it too -
 * they are on its list, like everything else that is sent.
 *
 * Who does what:
 *   packages/mate          one exchange at a time, in order; the echo; waiting; repeats; recovery
 *   packages/ds2-next      the frame, which answers belong to a request, how long a cluster takes
 *   lib/kombi/runGate.ts   what may be sent
 *   here                   how often, the log, where each needle is, the variant, the session
 *
 * A telegram that did not arrive is sent again when sending it twice changes nothing: a read, or a
 * drive that SETS a state (this needle at 40 degrees, these lamps). The gong and the piezo are events
 * - a lost reply does not mean a lost chime - so to Mate they are writes: one permit, one send. A
 * negative reply is never repeated: the cluster heard it and said no.
 *
 * Requests queue. A click that lands during a heartbeat waits its turn instead of failing.
 *
 * Every approved telegram is logged with what came of it (`sent`): what was asked, next to what
 * happened (tsunagi-m-link section 15). The TEST report is built from that log, and the tests audit
 * the device's own trace against it.
 */

import { ds2Framing } from '@tsunagi/ds2-next/ds2/framing.ts';
import { KOMBI46_TIMING, kombi46Peer } from '@tsunagi/ds2-next/kombi46/peer.ts';
import { Link, LinkError, permitWrite, type CablePort, type Gate, type Peer, type Timing } from '@tsunagi/mate';
import { DS2_WIRE } from './cable';
import * as drives from './actuations';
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
import { LineError, errorCode, fromCable, fromLink, isLineError } from './lineError';
import { EEPROM_MAX_WORDS, KOMBI_ADDRESS, bodyOf, type GaugeId, type KombiRequest, type KombiVariant } from './protocol';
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
  /** Refused or given up before its turn came; the bytes never left. */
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

/** Where the line went quiet, for an error that says it did. Null for anything else. */
function silenceOf(e: unknown, returned: number): LineSilence | null {
  if (!isLineError(e) || e.code !== 'READ_TIMEOUT' || !(e.cause instanceof LinkError)) return null;
  if (e.cause.code === 'no-answer' || e.cause.code === 'cut-short') return e.cause.code;
  return returned === 0 ? 'no-echo' : 'partial-echo';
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
  /** For the tests, which do not wait as long as a bench does. */
  timing?: Partial<Timing>;
  deliveryMs?: number;
};

/**
 * What the telegram part says a cluster needs, and how patient this tool is on top of it.
 *
 * `restMs` is the documented pause before the next request. `restFloorMs` lets the link shorten it
 * while every answer comes, and go back when one does not: until the link was replaced this tool sent
 * its next telegram without any pause.
 *
 * `betweenBytesMs` is patience, not a need of the cluster's: the documented 20 ms took an answer that
 * stopped for a moment for one that was cut short. It is waited out only where something is missing.
 */
const CLUSTER_TIMING: Timing = { ...KOMBI46_TIMING, betweenBytesMs: 300, restFloorMs: 0 };

/** A gong or a piezo is never repeated, so its one answer gets longer: this, and `lateMs` on top. */
const EVENT_ANSWER_MS = 1500;
/** How long the permit of an event lasts. It may stand behind a read that is being repeated. */
const EVENT_PERMIT_MS = 30_000;

/** What came back for one telegram: the status, and what follows it. */
type Reply = { status: number; payload: Uint8Array };

/** The status that says yes. Every other one is a refusal. */
const ACKNOWLEDGED = 0xa0;

export class KombiLink {
  /**
   * One peer for the three variants: they share the address and the frame. The part knows the KOMBI46
   * and the KOMBI46R; a KOMBIR40 is spoken to the same way, as this tool always did.
   */
  private readonly peer: Peer;
  private readonly deliveryMs: number;
  private link: Link | null = null;
  private ctx: GateContext = { variant: null, benchConfirmed: false, needles: clusterHeldNeedles() };
  private identity: Identity | null = null;
  private readonly log: SentRecord[] = [];
  /** Telegrams handed to the link that have not come to an end. */
  private pending = 0;
  /** Bytes the cable delivered since the last telegram was handed to it. */
  private returned = 0;
  /** The gate's last refusal, for the error a caller gets. */
  private refusal: GateRefusal = 'not-allowed';

  constructor(
    private readonly cable: CablePort,
    options: KombiLinkOptions = {},
  ) {
    this.peer = { ...kombi46Peer({ timing: { ...CLUSTER_TIMING, ...options.timing } }), name: 'the cluster' };
    this.deliveryMs = options.deliveryMs ?? DS2_WIRE.deliveryMs;
    cable.observe({
      sendStarted: () => (this.returned = 0),
      arrived: (_at, count) => (this.returned += count),
    });
  }

  /** Where the last telegram went quiet, when it timed out: what a failed CONNECT tells the reader to check. */
  get lastSilence(): LineSilence | null {
    const outcome = this.log.at(-1)?.outcome;
    return outcome?.kind === 'failed' ? (outcome.silence ?? null) : null;
  }

  get isConnected(): boolean {
    return this.link !== null;
  }

  /** An exchange is on the wire right now. */
  get isBusy(): boolean {
    return this.pending > 0;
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
    await this.cable.connect().catch((e: unknown) => {
      throw fromCable(e);
    });
    this.link = new Link({
      cable: this.cable,
      wire: { ...DS2_WIRE, deliveryMs: this.deliveryMs },
      gate: this.gate,
      readTries: 3,
    });
    try {
      return await this.identify();
    } catch (e) {
      await this.release().catch(() => {});
      throw e;
    }
  }

  /** IDENT, and the variant it names. Also the way to ask again after a reply that did not decode. */
  async identify(): Promise<Identity> {
    const { payload } = await this.send(reads.readIdent());
    const ident = decodeIdent(payload);
    const variant = ident.ok ? variantOf(ident.value.diagIndex) : null;
    this.ctx = { ...this.ctx, variant };
    this.identity = { ident, variant, reply: Uint8Array.from(payload) };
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
    if (this.link) {
      try {
        ended = (await this.send(reads.endSession(), 2)).status === ACKNOWLEDGED;
      } catch {
        ended = false;
      }
    }
    this.ctx = { ...this.ctx, needles: clusterHeldNeedles() };
    return ended;
  }

  /** stop(), then close the port. The bench confirmation goes with the connection. */
  async disconnect(): Promise<void> {
    if (this.link) await this.stop();
    this.ctx = { variant: null, benchConfirmed: false, needles: clusterHeldNeedles() };
    await this.release();
  }

  private async release(): Promise<void> {
    this.link?.close();
    this.link = null;
    await this.cable.disconnect();
  }

  /**
   * Tester present, on the hook's timer. Never throws, never waits: while something else is on the
   * line the beat is skipped (tsunagi-m-link section 5), and one that fails is a missed beat, not
   * repeated. Nothing should branch on the result. Mate's own keep-alive stays off: its beats would
   * not be in the log.
   */
  async keepAlive(): Promise<boolean> {
    if (!this.link || this.isBusy) return false;
    try {
      return (await this.send(reads.keepAlive(), 1)).status === ACKNOWLEDGED;
    } catch {
      return false;
    }
  }

  /* ---------------------------------- reads --------------------------------- */

  async readVin(): Promise<Decoded<string>> {
    return decodeVin(this.positive(await this.send(reads.readVin()), 'VIN read').payload);
  }

  async readOdometer(): Promise<Decoded<number>> {
    return decodeOdometer(this.positive(await this.send(reads.readOdometer()), 'Odometer read').payload);
  }

  async readFaults(): Promise<Decoded<Uint8Array>> {
    return decodeFaults(this.positive(await this.send(reads.readFaults()), 'Fault memory read').payload);
  }

  async readInputs(): Promise<Decoded<PortValue[]>> {
    const replies: Uint8Array[] = [];
    for (const req of reads.readInputs(this.buildVariant())) {
      replies.push(this.positive(await this.send(req), 'Input read').payload);
    }
    // Refused before anything was sent while the variant is unknown, so the variant is known here.
    return decodeInputs(this.ctx.variant!, replies);
  }

  /** The analogue block, raw. Refused by the gate on a variant that has no such read. */
  async readAnalog(): Promise<Decoded<Uint8Array>> {
    return decodeAnalog(this.positive(await this.send(reads.readAnalog()), 'Analogue read').payload);
  }

  async readEeprom(word: number, count: number): Promise<Decoded<Uint8Array>> {
    const { payload } = this.positive(await this.send(reads.readEeprom(this.buildVariant(), word, count)), 'EEPROM read');
    return decodeEeprom(payload, count);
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
    let reply: Reply;
    try {
      reply = await this.send(drives.setNeedle(this.buildVariant(), gauge, degrees));
    } catch (e) {
      if (mayHaveLanded(e)) this.moveNeedle(gauge, nextNeedleSpan(before, degrees, false));
      throw e;
    }
    if (reply.status === ACKNOWLEDGED) this.moveNeedle(gauge, nextNeedleSpan(before, degrees, true));
    this.positive(reply, 'Needle');
  }

  private moveNeedle(gauge: GaugeId, span: NeedleSpan): void {
    this.ctx = { ...this.ctx, needles: { ...this.ctx.needles, [gauge]: span } };
  }

  async setLamps(bytes: readonly number[]): Promise<void> {
    this.positive(await this.send(drives.setLamps(this.buildVariant(), bytes)), 'Lamps');
  }

  /** One lamp on, every other lamp off. */
  async showLamp(byte: number, bit: number): Promise<void> {
    this.positive(await this.send(drives.oneLamp(this.buildVariant(), byte, bit)), 'Lamp');
  }

  async lampsOff(): Promise<void> {
    this.positive(await this.send(drives.lampsOff(this.buildVariant())), 'Lamps off');
  }

  /** Indicators, high beam, rear fog - a KOMBI46 only. */
  async setOutputs(bits: number): Promise<void> {
    this.positive(await this.send(drives.setOutputs(bits)), 'Outputs');
  }

  async soundGong(): Promise<void> {
    this.positive(await this.send(drives.soundGong()), 'Gong');
  }

  async soundPiezo(): Promise<void> {
    this.positive(await this.send(drives.soundPiezo()), 'Piezo');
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

  /** The gate Mate asks before every send. An event may not be sent twice; a permit is what says so. */
  private readonly gate: Gate = (_peer, content) => {
    const verdict = mayRun({ control: content[0]!, payload: content.slice(1) }, this.ctx);
    if (!verdict.ok) {
      this.refusal = verdict.reason;
      return { refused: verdict.reason };
    }
    return isEvent(verdict.kind) ? 'write' : 'read';
  };

  /**
   * The one way a telegram leaves: the gate, the log, then the link, which asks the gate again.
   * `tries` is for what may be repeated; an event goes out once whatever it says.
   */
  private async send(req: KombiRequest, tries = 3): Promise<Reply> {
    const link = this.link;
    if (!link) throw new LineError('NOT_CONNECTED', 'The cluster link is not connected.', { outcome: 'not-sent' });
    const verdict = mayRun(req, this.ctx);
    if (!verdict.ok) throw new KombiGateError(verdict.reason, verdict.kind, req);

    const content = bodyOf(req);
    const frame = ds2Framing.encode(KOMBI_ADDRESS, content);
    const record: SentRecord = { kind: verdict.kind, cls: verdict.cls, frame, at: Date.now(), outcome: { kind: 'pending' } };
    this.log.push(record);
    this.pending += 1;
    try {
      const answer = isEvent(verdict.kind)
        ? await link.write(this.peer, content, permitWrite(this.peer, content, EVENT_PERMIT_MS), { answerMs: EVENT_ANSWER_MS })
        : await link.read(this.peer, content, { tries });
      record.outcome = { kind: 'acknowledged' };
      return replyOf(answer);
    } catch (e) {
      if (e instanceof LinkError && e.code === 'gate-closed') {
        record.outcome = { kind: 'not-sent' };
        throw new KombiGateError(this.refusal, verdict.kind, req);
      }
      if (e instanceof LinkError && e.code === 'declined' && e.reply) {
        // An answer like any other: `positive` turns it into an error where a yes was needed.
        const reply = replyOf(e.reply);
        record.outcome = { kind: 'rejected', status: reply.status, description: describeStatus(reply.status) };
        return reply;
      }
      const error = fromLink(e, { sent: frame.length, returned: this.returned });
      record.outcome = failureOf(error, silenceOf(error, this.returned));
      throw error;
    } finally {
      this.pending -= 1;
    }
  }

  /** A negative status is a fact about the cluster: raised, never repeated. */
  private positive(reply: Reply, what: string): Reply {
    if (reply.status === ACKNOWLEDGED) return reply;
    throw new LineError('NEGATIVE_RESPONSE', `${what} was refused: ${describeStatus(reply.status)}`, {
      outcome: 'answered',
      status: reply.status,
    });
  }
}

/** An event happens each time it is sent; everything else on the list reads, or sets a state. */
function isEvent(kind: RequestKind): boolean {
  return kind === 'gong' || kind === 'piezo';
}

function replyOf(answer: Uint8Array): Reply {
  return { status: answer[0]!, payload: answer.slice(1) };
}

/** The statuses a DS2 module refuses with, in words for the report. */
function describeStatus(status: number): string {
  switch (status) {
    case 0xa1:
      return 'busy';
    case 0xa2:
      return 'rejected';
    case 0xb0:
      return 'parameter error';
    case 0xb1:
      return 'function error';
    case 0xff:
      return 'not acknowledged';
    default:
      return `status 0x${status.toString(16).padStart(2, '0')}`;
  }
}

/** Whether bytes may have reached the cluster before this error: not when the gate or the link refused first. */
function mayHaveLanded(e: unknown): boolean {
  if (e instanceof KombiGateError) return false;
  return !(isLineError(e) && e.outcome === 'not-sent');
}

function failureOf(e: unknown, silence: LineSilence | null): SentOutcome {
  return {
    kind: 'failed',
    code: errorCode(e),
    message: e instanceof Error ? e.message : String(e),
    ...(silence ? { silence } : {}),
  };
}
