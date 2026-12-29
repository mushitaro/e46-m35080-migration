/**
 * A cluster that answers DS2, for PRACTICE and for the tests.
 *
 * It is the DEVICE that is simulated, not the link (tsunagi-m-link section 24): the real
 * cable and the real link (KombiLink on Mate) run against it through ds2-core's simulated port, so the echo,
 * the framing and the retries are the ones a real cable gets. And it keeps STATE rather than a
 * script - a needle it was told to hold stays there until the session ends, a lamp stays lit until
 * the next lamp telegram - so what the reader sees in PRACTICE is what the tool did.
 *
 * Its content comes from a chip image, the way a real cluster's comes from its chip: the EEPROM
 * read answers from the image (under the word mapping this tool assumes), the VIN from the coded
 * field at 0x07A, the odometer from the counter at 0x000. Where a real cluster's behaviour is not
 * known - what it answers to a telegram it does not have - this one says PARAMETER ERROR, and says
 * so here rather than pretending to know.
 *
 * What it cannot rehearse: the K-line's electrical faults, the cable, timing.
 *
 * FAULTS. It can also be a cluster with something wrong with it (`fault`), so a diagnosis can be
 * rehearsed end to end. A fault changes two things: what the cluster ANSWERS (an analogue byte that
 * sags, an input bit that chatters, a session that drops) and what a person at the bench would SEE
 * (`looks()` - a lamp that flickers, a needle that stops short). The second is never on the wire:
 * PRACTICE shows it to the reader as "what you would see", and the reader answers as they would
 * at a real bench.
 */

import { Ds2Status, simulatedPort, type Ds2Frame, type ExchangeBehavior } from '@tsunagi/ds2-core';
import { CODED_VIN_AT, CODED_VIN_BYTES } from '@/lib/domain/layout';
import { decodeOdometer, SECURE_BYTES } from '@/lib/domain/odometer';
import {
  AIF_ODOMETER,
  AIF_VIN,
  ANALOG_BLOCK,
  Drive,
  EEPROM_WORD_LIMIT,
  FAULTS_ALL,
  GAUGE_IDS,
  INPUT_PORTS,
  INPUT_PORTS_46,
  INPUT_PORTS_46R,
  KOMBI_ADDRESS,
  KombiControl,
  LAMP_MASKS,
  NEEDLE_SCALE,
  OUTPUT_PORT,
  SEGMENT_EEPROM,
  gaugeOf,
  wordToByteAddress,
  type GaugeId,
  type KombiVariant,
} from './protocol';
import { VARIANT_RANGES } from './variant';

export type SimulatedKombiOptions = {
  variant: KombiVariant;
  /** The chip inside it: 1024 bytes, the image the reads answer from. */
  chip: Uint8Array;
  /** IDENT's diagnosis index, the raw byte. Defaults to the bottom of the variant's range. */
  diagIndex?: number;
  /** The raw fault-memory reply. Defaults to none. */
  faults?: Uint8Array;
  /** Input port values by port number. Ports not given read 0. */
  inputs?: Readonly<Record<number, number>>;
  /** The analogue block's bytes. Defaults to ANALOG_STEADY - made-up values, plainly not a measurement. */
  analog?: Uint8Array;
  /** Something wrong with this cluster. Defaults to nothing. */
  fault?: SimulatedFault;
};

/**
 * What can be wrong with it. Each is one cause a diagnosis should arrive at, not a symptom:
 *
 *   supply       the board's supply sags now and then: an analogue byte dips, an input bit
 *                chatters, and every lamp and needle a person looks at is unsteady
 *   lamp         one lamp's own circuit: it flickers when lit, and nothing else is wrong
 *   needle       one needle's movement: it stops short of `at` on the way up
 *   resets       the cluster restarts every `every` telegrams: it goes quiet for one (all its
 *                retries), and comes back holding nothing
 */
export type SimulatedFault =
  | { kind: 'supply' }
  | { kind: 'lamp'; byte: number; bit: number }
  | { kind: 'needle'; gauge: GaugeId; at: number }
  | { kind: 'resets'; every?: number };

/** What a person at the bench would see - never on the wire. */
export type Looks = {
  /** Each lamp this tool is holding lit, by `B2.b5`, and how it looks. */
  lamps: Record<string, 'steady' | 'flicker'>;
  /** Each needle this tool is holding: where it was told to be, and where it is. */
  /**
   * `fellShort`: since this tool took the needle, it was sent past the place it catches - which a
   * person watching a sweep sees at the top, and which the needle's resting place afterwards hides.
   */
  needles: Partial<Record<GaugeId, { commanded: number; shown: number; unsteady: boolean; fellShort: boolean }>>;
};

/** Ten made-up bytes; byte 0 is the one the supply fault moves. */
export const ANALOG_STEADY = Uint8Array.from([0xc8, 0x40, 0x41, 0x7f, 0x60, 0x00, 0x00, 0x00, 0x00, 0x00]);
/** Which analogue byte the supply fault sags, and the input bit it makes chatter. */
export const SUPPLY_FAULT = { analogIndex: 0, sag: 0x2c, inputPort: 0x00, inputBit: 0 } as const;
/** How many telegrams a cluster with the `resets` fault answers before it restarts. */
export const RESET_EVERY = 9;

/** Everything it was made to do, in order - what a test asserts on, besides the telegram trace. */
export type KombiEvent =
  | { kind: 'needle'; gauge: GaugeId; degrees: number }
  | { kind: 'lamps'; bytes: number[] }
  | { kind: 'outputs'; bits: number }
  | { kind: 'gong' }
  | { kind: 'piezo' }
  | { kind: 'session-ended' }
  /** The `resets` fault: the cluster restarted and holds nothing. */
  | { kind: 'restarted' }
  | { kind: 'not-implemented'; control: number; payload: number[] };

type Reply = { status?: number; payload?: Uint8Array } | null;

const ACK: Reply = null;
const NOT_IMPLEMENTED: Reply = { status: Ds2Status.PARAMETER_ERROR };

/** Made-up IDENT fields: plainly not a real part. */
const IDENT_PART = [0x06, 0x99, 0x99, 0x99];
/** The same for a variant whose part-number field starts with D. */
const IDENT_PART_D = [0xd0, 0x99, 0x99, 0x99];
/** 54 as the byte 0x54: how IDENT carries its numbers. */
const twoDigits = (n: number) => (Math.floor(n / 10) << 4) | n % 10;

export class SimulatedKombi {
  readonly variant: KombiVariant;
  readonly events: KombiEvent[] = [];
  /** What each needle shows: a held angle, or null while the cluster shows its own input. */
  readonly needles: Record<GaugeId, number | null>;
  /** Needles sent past where they catch, since the cluster last had them back. */
  private readonly fellShort = new Set<GaugeId>();
  /** The lamp bytes being held, or null while the cluster drives its own lamps. */
  lamps: number[] | null = null;
  outputs: number | null = null;
  private readonly chip: Uint8Array;
  private readonly diagIndex: number;
  private readonly part: readonly number[];
  private readonly faults: Uint8Array;
  private readonly inputs: Readonly<Record<number, number>>;
  private readonly analog: Uint8Array;
  readonly fault: SimulatedFault | null;
  /**
   * Exchanges the port is to answer with silence before it asks `respond` again. ds2-core's
   * simulated device reads this array on every exchange, so pushing to it here schedules the NEXT
   * exchanges - the only way a `respond` callback can make the line go quiet.
   */
  readonly script: ExchangeBehavior[] = [];
  /** Telegrams answered since the last restart, and analogue / input reads answered in all. */
  private answered = 0;
  private analogReads = 0;
  private inputReads = 0;

  constructor(options: SimulatedKombiOptions) {
    this.variant = options.variant;
    this.chip = Uint8Array.from(options.chip);
    const range = VARIANT_RANGES.find((r) => r.variant === options.variant)!;
    this.diagIndex = options.diagIndex ?? twoDigits(range.lo);
    this.part = range.partStartsWithD ? IDENT_PART_D : IDENT_PART;
    this.faults = options.faults ?? new Uint8Array(0);
    this.inputs = options.inputs ?? {};
    this.analog = options.analog ?? ANALOG_STEADY;
    this.fault = options.fault ?? null;
    this.needles = Object.fromEntries(GAUGE_IDS.map((id) => [id, null])) as Record<GaugeId, number | null>;
  }

  /** The answer to one request. Passed to ds2-core's simulated device as its `respond`. */
  readonly respond = (req: Ds2Frame): Reply => {
    const reply = this.answer(req);
    this.restartIfDue();
    return reply;
  };

  /**
   * The `resets` fault: after every `every` answers the cluster restarts. The next telegram - and
   * each of its retries - meets silence, and when the line answers again nothing is held.
   */
  private restartIfDue(): void {
    if (this.fault?.kind !== 'resets') return;
    this.answered += 1;
    if (this.answered < (this.fault.every ?? RESET_EVERY)) return;
    this.answered = 0;
    this.script.push({ kind: 'silent' }, { kind: 'silent' }, { kind: 'silent' });
    for (const id of GAUGE_IDS) this.needles[id] = null;
    this.fellShort.clear();
    this.lamps = null;
    this.outputs = null;
    this.events.push({ kind: 'restarted' });
  }

  /** What a person would see of everything this tool is holding (see the file header). */
  looks(): Looks {
    const supply = this.fault?.kind === 'supply';
    const lamps: Looks['lamps'] = {};
    (this.lamps ?? []).forEach((value, i) => {
      for (let bit = 0; bit < 8; bit++) {
        if (!((value >> bit) & 1)) continue;
        const own = this.fault?.kind === 'lamp' && this.fault.byte === i + 1 && this.fault.bit === bit;
        lamps[`B${i + 1}.b${bit}`] = supply || own ? 'flicker' : 'steady';
      }
    });
    const needles: Looks['needles'] = {};
    for (const id of GAUGE_IDS) {
      const commanded = this.needles[id];
      if (commanded === null) continue;
      const stuck = this.fault?.kind === 'needle' && this.fault.gauge === id ? Math.min(commanded, this.fault.at) : commanded;
      needles[id] = { commanded, shown: stuck, unsteady: supply, fellShort: this.fellShort.has(id) };
    }
    return { lamps, needles };
  }

  private answer(req: Ds2Frame): Reply {
    const p = req.payload;
    switch (req.controlOrStatus) {
      case KombiControl.KEEP_ALIVE:
        return ACK;
      case KombiControl.END_SESSION:
        this.release();
        return ACK;
      case KombiControl.IDENT:
        return p.length === 0 ? { payload: this.identPayload() } : this.notImplemented(req);
      case KombiControl.READ_AIF:
        if (p.length === 1 && p[0] === AIF_VIN) return { payload: this.vinPayload() };
        if (p.length === 1 && p[0] === AIF_ODOMETER) return { payload: this.odometerPayload() };
        return this.notImplemented(req);
      case KombiControl.READ_FAULTS:
        return p.length === 1 && p[0] === FAULTS_ALL ? { payload: this.faults } : this.notImplemented(req);
      case KombiControl.READ_INPUTS:
        return this.readInputs(req);
      case KombiControl.READ_MEMORY:
        return this.readEeprom(req);
      case KombiControl.DRIVE:
        return this.drive(req);
      default:
        return this.notImplemented(req);
    }
  }

  private notImplemented(req: Ds2Frame): Reply {
    this.events.push({ kind: 'not-implemented', control: req.controlOrStatus, payload: Array.from(req.payload) });
    return NOT_IMPLEMENTED;
  }

  /** Session over: the cluster takes back everything it was holding. */
  private release(): void {
    for (const id of GAUGE_IDS) this.needles[id] = null;
    this.fellShort.clear();
    this.lamps = null;
    this.outputs = null;
    this.events.push({ kind: 'session-ended' });
  }

  private identPayload(): Uint8Array {
    // part number (4 BCD), hardware, coding index, diagnosis index, bus index, week, year,
    // supplier, software, CAN index, change index
    return Uint8Array.from([...this.part, 0x01, 0x05, this.diagIndex, 0x01, 0x12, 0x01, 0x00, 0x10, 0x00, 0x00]);
  }

  /** Byte 0 is not read by the SGBD; then the five bytes of the coded field, whatever they hold. */
  private vinPayload(): Uint8Array {
    return Uint8Array.from([0x00, ...this.chip.subarray(CODED_VIN_AT, CODED_VIN_AT + CODED_VIN_BYTES)]);
  }

  private odometerPayload(): Uint8Array {
    const odo = decodeOdometer(this.chip.subarray(0, SECURE_BYTES));
    const km = odo.ok ? Math.min(odo.km, 999_999) : 0;
    const digits = km.toString().padStart(6, '0');
    const bcd = [0, 2, 4].map((i) => (Number(digits[i]) << 4) | Number(digits[i + 1]));
    return Uint8Array.from([0x00, ...bcd]);
  }

  private readInputs(req: Ds2Frame): Reply {
    const p = req.payload;
    if (p[0] === ANALOG_BLOCK) return this.readAnalog(req);
    if (p[0] !== INPUT_PORTS) return this.notImplemented(req);
    if (this.variant !== 'KOMBI46R') {
      const all = INPUT_PORTS_46.every((port, i) => p[1 + i] === port) && p.length === 1 + INPUT_PORTS_46.length;
      if (!all) return this.notImplemented(req);
      this.inputReads += 1;
      return { payload: Uint8Array.from(INPUT_PORTS_46.map((port) => this.inputNow(port))) };
    }
    const port = p[1] ?? -1;
    const known = p.length === 3 && (INPUT_PORTS_46R as readonly number[]).includes(port);
    if (!known) return this.notImplemented(req);
    // One telegram per port: the first port of a round is what counts the round.
    if (port === INPUT_PORTS_46R[0]) this.inputReads += 1;
    return { payload: Uint8Array.from([this.inputNow(port)]) };
  }

  /** A port's value now: as given, except the bit the supply fault makes chatter on every other read. */
  private inputNow(port: number): number {
    const value = this.inputs[port] ?? 0;
    const chatter = this.fault?.kind === 'supply' && port === SUPPLY_FAULT.inputPort && this.inputReads % 2 === 0;
    return chatter ? value ^ (1 << SUPPLY_FAULT.inputBit) : value;
  }

  /**
   * The analogue block. A KOMBIR40 answers PARAMETER ERROR - this tool does not know that it has
   * the read, and the gate would not send it there anyway. With the supply fault, one byte sags on
   * every third read.
   */
  private readAnalog(req: Ds2Frame): Reply {
    if (req.payload.length !== 1 || this.variant === 'KOMBIR40') return this.notImplemented(req);
    this.analogReads += 1;
    const bytes = Uint8Array.from(this.analog);
    if (this.fault?.kind === 'supply' && this.analogReads % 3 === 0) {
      const i = SUPPLY_FAULT.analogIndex;
      bytes[i] = Math.max(0, (bytes[i] ?? 0) - SUPPLY_FAULT.sag);
    }
    return { payload: bytes };
  }

  private readEeprom(req: Ds2Frame): Reply {
    const p = req.payload;
    if (p.length !== 5 || p[0] !== SEGMENT_EEPROM) return this.notImplemented(req);
    const word = this.variant !== 'KOMBI46R' ? (p[3] ?? 0) : (((p[2] ?? 0) << 8) | (p[3] ?? 0));
    const count = p[4] ?? 0;
    const from = wordToByteAddress(word);
    const to = wordToByteAddress(word + count);
    if (count < 1 || word + count > EEPROM_WORD_LIMIT[this.variant] || to > this.chip.length) {
      return this.notImplemented(req);
    }
    return { payload: this.chip.slice(from, to) };
  }

  private drive(req: Ds2Frame): Reply {
    const p = req.payload;
    const sub = p[0];
    const gauge = gaugeOf(sub ?? -1);
    if (gauge && p.length === 3) {
      const degrees = (((p[1] ?? 0) << 8) | (p[2] ?? 0)) / NEEDLE_SCALE[this.variant];
      this.needles[gauge] = degrees;
      if (this.fault?.kind === 'needle' && this.fault.gauge === gauge && degrees > this.fault.at) this.fellShort.add(gauge);
      this.events.push({ kind: 'needle', gauge, degrees });
      return ACK;
    }
    if (sub === Drive.LAMPS) {
      const n = LAMP_MASKS[this.variant].length;
      const bytes = this.variant !== 'KOMBI46R' ? p.slice(1) : p[1] === 0x00 ? p.slice(2) : null;
      if (!bytes || bytes.length !== n) return this.notImplemented(req);
      this.lamps = Array.from(bytes);
      this.events.push({ kind: 'lamps', bytes: Array.from(bytes) });
      return ACK;
    }
    if (sub === Drive.PORT && this.variant === 'KOMBI46' && p.length === 3 && p[1] === OUTPUT_PORT) {
      this.outputs = p[2] ?? 0;
      this.events.push({ kind: 'outputs', bits: this.outputs });
      return ACK;
    }
    if (sub === Drive.GONG && p.length === 1) {
      this.events.push({ kind: 'gong' });
      return ACK;
    }
    if (sub === Drive.PIEZO && p.length === 1) {
      this.events.push({ kind: 'piezo' });
      return ACK;
    }
    return this.notImplemented(req);
  }
}

/** A simulated cluster behind a simulated serial port, ready for `kombiCable`. */
export function simulatedKombiPort(options: SimulatedKombiOptions, script: ExchangeBehavior[] = []) {
  const kombi = new SimulatedKombi(options);
  // A test's own script runs first; the cluster's faults append to the same array as they happen.
  kombi.script.push(...script);
  const { port, requestPort } = simulatedPort({ address: KOMBI_ADDRESS, script: kombi.script, respond: kombi.respond });
  return { kombi, port, requestPort };
}

/* -------------------------------- PRACTICE -------------------------------- */

/**
 * The word PRACTICE's cluster holds differently from the chip image it was given - outside the
 * odometer, the VIN fields and both checksummed regions, and inside what both variants can read.
 * A cluster writes its own EEPROM while it runs, so a read-back that differs somewhere is a real
 * outcome, and PRACTICE should show what it looks like.
 */
export const PRACTICE_DIFFERING_WORD = 0x18;

/**
 * PRACTICE's cluster, from the practice chip: the same content, one word different. Its VIN reply
 * is the chip's coded field, so a practice run shows EQUAL against that field and DIFFERENT
 * against the ASCII one - both outcomes, from one made-up chip.
 */
export function practiceKombiOptions(
  variant: KombiVariant,
  chip: Uint8Array,
  fault: SimulatedFault | null = null,
): SimulatedKombiOptions {
  const changed = Uint8Array.from(chip);
  const at = wordToByteAddress(PRACTICE_DIFFERING_WORD);
  changed[at] = (changed[at] ?? 0) ^ 0x5a;
  changed[at + 1] = (changed[at + 1] ?? 0) ^ 0xa5;
  return { variant, chip: changed, ...(fault ? { fault } : {}) };
}
