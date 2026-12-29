import { describe, expect, it } from 'vitest';
import { simulatedPort } from '@tsunagi/ds2-core';
import { kombiCable } from '@/lib/kombi/cable';

/** The codes kombiLink, WATCH and the hook read. A cable error that kept its own code would end no session. */
describe('the K+DCAN cable behind the ds2-core contract', () => {
  it('opens at 9600 8E1 with DTR and RTS low', async () => {
    const { port, requestPort } = simulatedPort({ address: 0x80 });
    const cable = kombiCable(requestPort);
    await cable.open();
    expect(port.opens[0]).toMatchObject({ baudRate: 9600, dataBits: 8, parity: 'even', stopBits: 1 });
    expect(port.signals).toEqual([{ dataTerminalReady: false, requestToSend: false }]);
    await cable.close();
    await expect(cable.write(Uint8Array.of(1))).rejects.toMatchObject({ name: 'Ds2Error', code: 'PORT_NOT_OPEN' });
  });

  it('says how much had arrived when the line stays quiet', async () => {
    let feed!: ReadableStreamDefaultController<Uint8Array>;
    const cable = kombiCable(async () => fakePort((c) => (feed = c)));
    await cable.open();
    feed.enqueue(Uint8Array.of(0x80, 0x04));
    await expect(cable.readExact(4, 20)).rejects.toMatchObject({
      code: 'READ_TIMEOUT',
      kind: 'timeout',
      detail: { expected: 4, received: 2, timeoutMs: 20 },
    });
  });

  it('calls a cable that was pulled out READ_FAILED, which ends the session', async () => {
    let feed!: ReadableStreamDefaultController<Uint8Array>;
    const cable = kombiCable(async () => fakePort((c) => (feed = c)));
    await cable.open();
    feed.error(Object.assign(new Error('The device has been lost.'), { name: 'NetworkError' }));
    await expect(cable.readExact(1, 1000)).rejects.toMatchObject({
      code: 'READ_FAILED',
      kind: 'electrical',
      detail: { errorName: 'NetworkError' },
    });
    expect(cable.hasReadError()).toBe(true);
  });

  it('leaves a closed port picker as it is', async () => {
    const cancelled = Object.assign(new Error('No port selected'), { name: 'NotFoundError' });
    await expect(kombiCable(() => Promise.reject(cancelled)).open()).rejects.toBe(cancelled);
  });
});

function fakePort(start: (c: ReadableStreamDefaultController<Uint8Array>) => void) {
  return {
    readable: new ReadableStream<Uint8Array>({ start }),
    writable: new WritableStream<Uint8Array>(),
    open: async () => {},
    close: async () => {},
  };
}
