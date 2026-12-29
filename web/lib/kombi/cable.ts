/**
 * The K+DCAN cable TEST talks through: Mate's, with this tool's line settings and error words. Mate
 * moves bytes and knows nothing about a cluster.
 */
import { Ds2Error, type Ds2ErrorCode, type Ds2ErrorKind } from '@tsunagi/ds2-core';
import { CableError, WebSerialCable, type CableErrorCode, type CablePort, type LineSettings, type SerialPortLike } from '@tsunagi/mate';

/**
 * DS2 uses even parity: with 8N1 every byte that has an even number of set bits is a framing error.
 * DTR and RTS stay low, as they were in every test so far; some K+DCAN cables switch on them.
 */
export const DS2_LINE: LineSettings = { baudRate: 9600, dataBits: 8, parity: 'even', stopBits: 1, dtr: false, rts: false };

export function kombiCable(requestPort: () => Promise<SerialPortLike>): CablePort {
  return new WebSerialCable(DS2_LINE, { requestPort });
}

const DS2_CODE: Record<CableErrorCode, { code: Ds2ErrorCode; kind: Ds2ErrorKind }> = {
  'unsupported-browser': { code: 'PORT_UNSUPPORTED', kind: 'protocol' },
  'unsupported-cable': { code: 'DEVICE_UNSUPPORTED', kind: 'protocol' },
  'not-connected': { code: 'PORT_NOT_OPEN', kind: 'protocol' },
  timeout: { code: 'READ_TIMEOUT', kind: 'timeout' },
  'receive-failed': { code: 'READ_FAILED', kind: 'electrical' },
  'send-failed': { code: 'WRITE_FAILED', kind: 'electrical' },
};

/** The cable's own error in this tool's words. Anything else, such as a closed port picker, stays as it is. */
export function cableError(e: unknown): unknown {
  if (!(e instanceof CableError)) return e;
  const { code, kind } = DS2_CODE[e.code];
  return new Ds2Error(code, e.message, { kind, detail: e.cause instanceof Error ? { errorName: e.cause.name } : {}, cause: e });
}
