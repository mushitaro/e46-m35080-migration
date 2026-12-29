/**
 * The K+DCAN cable TEST talks through: @tsunagi/vehicle-link behind the contract ds2-core's link
 * calls.
 *
 * The cable knows neither DS2 nor its error codes. Both are added here, because kombiLink, the
 * WATCH and the diagnosis read the codes to tell a silent cluster from a cable that is gone.
 */
import { Ds2Error, type Ds2ByteTransport, type LinkTiming } from '@tsunagi/ds2-core';
import {
  CableError,
  WebSerialCable,
  type CableErrorCode,
  type CablePort,
  type LineSettings,
  type SerialPortLike,
} from '@tsunagi/vehicle-link';

/**
 * DS2 uses even parity: with 8N1 every byte that has an even number of set bits is a framing error.
 * DTR and RTS stay low, as they were in every test so far.
 */
const DS2_LINE: LineSettings = {
  baudRate: 9600,
  dataBits: 8,
  parity: 'even',
  stopBits: 1,
  dtr: false,
  rts: false,
};

const DS2_CODE: Record<CableErrorCode, { code: Ds2Error['code']; kind: Ds2Error['kind'] }> = {
  'unsupported-browser': { code: 'PORT_UNSUPPORTED', kind: 'protocol' },
  'unsupported-cable': { code: 'DEVICE_UNSUPPORTED', kind: 'protocol' },
  'not-connected': { code: 'PORT_NOT_OPEN', kind: 'protocol' },
  timeout: { code: 'READ_TIMEOUT', kind: 'timeout' },
  'receive-failed': { code: 'READ_FAILED', kind: 'electrical' },
  'send-failed': { code: 'WRITE_FAILED', kind: 'electrical' },
};

export function kombiCable(requestPort: () => Promise<SerialPortLike>): Ds2ByteTransport {
  return new CableTransport(new WebSerialCable(DS2_LINE, { requestPort }));
}

class CableTransport implements Ds2ByteTransport {
  constructor(private readonly cable: CablePort) {}

  open(): Promise<void> {
    return this.cable.connect().catch(asDs2Error);
  }
  close(): Promise<void> {
    return this.cable.disconnect();
  }
  write(bytes: Uint8Array): Promise<void> {
    return this.cable.send(bytes).catch(asDs2Error);
  }
  readExact(length: number, timeoutMs: number): Promise<Uint8Array> {
    return this.cable.take(length, timeoutMs).catch((e: unknown) =>
      // What had arrived is still queued. kombiLink reads the count to say where the line went quiet.
      asDs2Error(e, { expected: length, received: this.cable.queued, timeoutMs }),
    );
  }
  purge(): void {
    this.cable.discard();
  }
  bufferedLength(): number {
    return this.cable.queued;
  }
  hasReadError(): boolean {
    return this.cable.fault !== null;
  }
  peekReadError(): Error | null {
    return this.cable.fault;
  }
  recoverRead(settleMs?: number): Promise<void> {
    return this.cable.resume(settleMs).catch(asDs2Error);
  }
  setTiming(timing: LinkTiming | null): void {
    this.cable.observe(
      timing && {
        arrived: (at) => timing.rx(at),
        sendStarted: (at) => timing.writeStart(at),
        sendFinished: (at) => timing.writeEnd(at),
        waitStarted: (at) => timing.parkStart(at),
        waitFinished: (at) => timing.parkEnd(at),
      },
    );
  }
}

/** Anything that is not the cable's own error, such as a closed port picker, passes through. */
function asDs2Error(e: unknown, detail: Record<string, unknown> = {}): never {
  if (!(e instanceof CableError)) throw e;
  const { code, kind } = DS2_CODE[e.code];
  const errorName = e.cause instanceof Error ? { errorName: e.cause.name } : {};
  throw new Ds2Error(code, e.message, { kind, detail: { ...detail, ...errorName }, cause: e });
}
