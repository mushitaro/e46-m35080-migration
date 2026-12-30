/**
 * What Mate's link has to be told about a cluster: where a DS2 telegram begins and ends, what an answer
 * means for the request that waits, and which read tells whether earlier answers are over. Pure: no
 * cable, no clock, no state.
 *
 * How a telegram is built and checked is ds2-core's. It is called from here and handed to Mate as a
 * `Framing`; Mate holds none of it.
 *
 * A body, in Mate's words, is the control byte (or the status) and the data behind it.
 */
import { DS2_MIN_FRAME_LENGTH, Ds2Status, buildDs2Frame, parseDs2Frame, type Ds2Frame } from '@tsunagi/ds2-core';
import type { Framing, Judgement } from '@tsunagi/mate';
import { AIF_VIN, EEPROM_MAX_WORDS, KOMBI_ADDRESS, KombiControl, request, type KombiRequest, type KombiVariant } from './protocol';
import * as reads from './reads';

export const bodyOf = (req: KombiRequest): Uint8Array => Uint8Array.of(req.control, ...req.payload);
export const requestOf = (body: Uint8Array): KombiRequest => request(body[0]!, [...body.subarray(1)]);
/** The frame an answer's body came in. */
export const frameOf = (body: Uint8Array): Ds2Frame => parseDs2Frame(buildDs2Frame(KOMBI_ADDRESS, body[0]!, body.subarray(1)));

export const ds2Framing: Framing = {
  encode: (address, body) => buildDs2Frame(address, body[0]!, body.subarray(1)),
  examine(bytes, from) {
    if (bytes.length < 2) return { kind: 'more', total: 2 };
    // The address first: out of step, a wrong length would swallow the next answer or cost a whole wait.
    if (from !== undefined && bytes[0] !== from) return { kind: 'broken', reason: 'it names another address' };
    const total = bytes[1]!;
    if (total < DS2_MIN_FRAME_LENGTH) return { kind: 'broken', reason: `its length byte is ${total}` };
    if (bytes.length < total) return { kind: 'more', total };
    try {
      const { address, controlOrStatus, payload } = parseDs2Frame(bytes.slice(0, total));
      return { kind: 'frame', total, frame: { address, body: Uint8Array.of(controlOrStatus, ...payload) } };
    } catch (e) {
      return { kind: 'broken', reason: (e as Error).message };
    }
  },
};

const same = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((x, i) => x === b[i]);

/** Whether `data` can be what the cluster says to `asked`, going by its size. */
function fits(asked: Uint8Array, data: number): boolean {
  switch (asked[0]) {
    case KombiControl.READ_MEMORY:
      return data === asked.at(-1)! * 2;
    case KombiControl.READ_AIF:
      // What decode.ts needs of each: the VIN's six bytes, the odometer's four.
      return data >= (asked[1] === AIF_VIN ? 6 : 4);
    case KombiControl.READ_FAULTS:
      // Any size: none at all when nothing is stored.
      return true;
    case KombiControl.IDENT:
    case KombiControl.READ_INPUTS:
      return data > 0;
    default:
      return data === 0;
  }
}

/**
 * What an answer means. It does not say what it answers, so `others` decides how strict this is: with no
 * other request open, whatever the cluster says is its answer, as it always was. `identity` is what this
 * cluster answered to IDENT, status byte and all.
 */
export function judge(asked: Uint8Array, reply: Uint8Array, others: boolean, identity: Uint8Array | null): Judgement {
  if (reply[0] !== Ds2Status.ACKNOWLEDGE) return 'declined';
  if (!others) return 'answer';
  // Long and known byte for byte, so it is told from every other answer.
  if (identity) {
    if (asked[0] === KombiControl.IDENT) return same(reply, identity) ? 'answer' : 'unrelated';
    if (same(reply, identity)) return 'unrelated';
  }
  return fits(asked, reply.length - 1) ? 'answer' : 'unrelated';
}

/**
 * The read to send while an earlier answer may still come (Mate's `Peer.marker`): the cluster answers in
 * order, so once this is answered, everything before it is over. IDENT, unless one is itself open; else a
 * few EEPROM words, in a number nobody else asked for; else what is left that `judge` can tell apart.
 * `open` are the requests that may still be answered and the one that comes next.
 */
export function markerFor(open: readonly Uint8Array[], variant: KombiVariant | null, identity: Uint8Array | null): KombiRequest | null {
  const words = new Set(open.filter((b) => b[0] === KombiControl.READ_MEMORY).map((b) => b.at(-1)!));
  const candidates = [
    ...(identity ? [reads.readIdent()] : []),
    ...(variant ? Array.from({ length: EEPROM_MAX_WORDS - 1 }, (_, i) => i + 1).filter((n) => !words.has(n)).map((n) => reads.readEeprom(variant, 0, n)) : []),
    reads.keepAlive(),
    reads.readOdometer(),
    reads.readVin(),
  ];
  return candidates.find((c) => !open.some((b) => same(b, bodyOf(c)))) ?? null;
}
