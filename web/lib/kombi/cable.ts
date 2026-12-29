/**
 * The K+DCAN cable TEST talks through, and how its line is set. The cable itself is Mate's; it knows
 * nothing about a cluster.
 */
import { WebSerialCable, type CablePort, type SerialPortLike, type WireSettings } from '@tsunagi/mate';

/**
 * DS2 uses even parity: with 8N1 every byte that has an even number of set bits is a framing error.
 * DTR and RTS stay low, as they were in every test so far.
 *
 * `returnsOwnBytes`: the K-line is one wire used both ways, so what is sent comes back first.
 *
 * `deliveryMs`: an FTDI chip passes on what it has when its latency timer runs out, 16 ms unless
 * someone changed it in the driver, and Web Serial cannot change it. Four more for the browser.
 */
export const DS2_WIRE: WireSettings = {
  line: { baudRate: 9600, dataBits: 8, parity: 'even', stopBits: 1, dtr: false, rts: false },
  returnsOwnBytes: true,
  deliveryMs: 20,
};

export function kombiCable(requestPort: () => Promise<SerialPortLike>): CablePort {
  return new WebSerialCable(DS2_WIRE.line, { requestPort });
}
