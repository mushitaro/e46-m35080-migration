/**
 * What went wrong on the way to the cluster, in the codes this tool shows and stores.
 *
 * Mate's link says what happened on the wire (`LinkError`), its cable what happened to the cable
 * (`CableError`). The screen, the TEST report, the WATCH and a case's record know neither: they read
 * a code. The codes live here, so a report from before the link was replaced and one from after it
 * can be laid side by side.
 */
import { CableError, LinkError, type CableErrorCode, type Outcome } from '@tsunagi/mate';

export type LineErrorCode =
  /** The browser cannot reach a cable. */
  | 'PORT_UNSUPPORTED'
  /** The browser can, but not this cable. */
  | 'DEVICE_UNSUPPORTED'
  | 'PORT_NOT_OPEN'
  | 'NOT_CONNECTED'
  /** Bytes that should have come did not: LineSilence says where the line went quiet. */
  | 'READ_TIMEOUT'
  | 'READ_FAILED'
  | 'WRITE_FAILED'
  /** The line returned something else than what was sent. */
  | 'ECHO_MISMATCH'
  /** An answer came and was damaged, or has a size that was not asked for. */
  | 'BROKEN_ANSWER'
  /** The cluster answered no. `status` is what it said. */
  | 'NEGATIVE_RESPONSE';

/** Codes after which the cable is gone, not a reply lost: a session cannot go on. */
export const CABLE_GONE: ReadonlySet<string> = new Set<LineErrorCode>([
  'READ_FAILED',
  'WRITE_FAILED',
  'PORT_NOT_OPEN',
  'NOT_CONNECTED',
]);

export class LineError extends Error {
  readonly code: LineErrorCode;
  /** Whether the cluster may have acted on it. */
  readonly outcome: Outcome;
  /** With NEGATIVE_RESPONSE: the status byte. */
  readonly status: number | null;

  constructor(code: LineErrorCode, message: string, details: { outcome: Outcome; status?: number; cause?: unknown }) {
    super(message, details.cause === undefined ? undefined : { cause: details.cause });
    this.name = 'LineError';
    this.code = code;
    this.outcome = details.outcome;
    this.status = details.status ?? null;
  }
}

export function isLineError(e: unknown): e is LineError {
  return e instanceof LineError;
}

/** The code a caught error is shown and recorded by. */
export function errorCode(e: unknown): string {
  if (isLineError(e)) return e.code;
  return e instanceof Error ? e.name : 'unknown';
}

const CABLE_CODE: Record<CableErrorCode, LineErrorCode> = {
  'unsupported-browser': 'PORT_UNSUPPORTED',
  'unsupported-cable': 'DEVICE_UNSUPPORTED',
  'not-connected': 'PORT_NOT_OPEN',
  timeout: 'READ_TIMEOUT',
  'receive-failed': 'READ_FAILED',
  'send-failed': 'WRITE_FAILED',
};

/** From opening the cable. Anything that is not the cable's own, such as a closed port picker, stays as it is. */
export function fromCable(e: unknown): unknown {
  return e instanceof CableError ? new LineError(CABLE_CODE[e.code], e.message, { outcome: 'not-sent', cause: e }) : e;
}

/**
 * From one exchange. `returned` is how many bytes had come back since the telegram was handed to the
 * cable, and `sent` how many it had: Mate says that the line did not return the telegram, the count
 * says whether nothing, a part or something else came.
 */
export function fromLink(e: unknown, seen: { sent: number; returned: number }): unknown {
  if (!(e instanceof LinkError)) return e;
  const as = (code: LineErrorCode) => new LineError(code, e.message, { outcome: e.outcome, cause: e });
  switch (e.code) {
    case 'no-answer':
    case 'cut-short':
      return as('READ_TIMEOUT');
    case 'not-returned':
      return as(seen.returned < seen.sent ? 'READ_TIMEOUT' : 'ECHO_MISMATCH');
    case 'broken-answer':
      return as('BROKEN_ANSWER');
    case 'line-disturbed':
    case 'lost':
      return as(cableCodeIn(e));
    case 'declined':
      return new LineError('NEGATIVE_RESPONSE', e.message, { outcome: e.outcome, status: e.reply?.[0], cause: e });
    case 'closed':
    case 'cancelled':
      return as('NOT_CONNECTED');
    case 'gate-closed':
    case 'no-permit':
      // kombiLink answers these itself: the gate's refusal is not the line's.
      return e;
  }
}

/** The cable's own reason, which the link may have wrapped more than once. A bare port error is a failed read. */
function cableCodeIn(e: LinkError): LineErrorCode {
  let cause: unknown = e.cause;
  while (cause instanceof LinkError) cause = cause.cause;
  return cause instanceof CableError ? CABLE_CODE[cause.code] : 'READ_FAILED';
}

export function toHex(bytes: Iterable<number>): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join(' ');
}
