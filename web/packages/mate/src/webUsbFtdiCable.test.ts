import { expect, it } from 'vitest';
import type { UsbDeviceLike, UsbLike, UsbStatus } from './browserUsb.ts';
import { baudDivisor, FtdiRequest, FtdiReset } from './ftdiChip.ts';
import type { LineSettings } from './port.ts';
import { WebUsbFtdiCable } from './webUsbFtdiCable.ts';

const LINE: LineSettings = { baudRate: 9600, dataBits: 8, parity: 'even', stopBits: 1, dtr: false, rts: false };
/** Far smaller than the real 64, so that a short answer already spans several packets. */
const PACKET = 8;

class FakeChip implements UsbDeviceLike {
    readonly vendorId = 0x0403;
    deviceVersionMajor = 6;
    opened = false;
    configuration: UsbDeviceLike['configuration'] = null;
    readonly requests: [request: number, value: number, index: number][] = [];
    readonly sent: number[] = [];
    status = 0;
    unplugged = false;
    /** How long the chip takes to say that it has emptied itself. */
    emptyingMs = 0;
    /** The requests to empty the chip and the sends, in the order they reached it. */
    readonly order: ('empty' | 'send')[] = [];
    /** A request number the chip answers with a stall. */
    refuses = -1;
    /** Bytes the line returns for what was sent, as a K-line does. */
    returnsSent = false;
    /** A line status that the next packet alone carries. */
    statusOnce = 0;
    transfers = 0;
    /** How many times a transfer followed a pause of the loop: 1 while one loop runs without a stop. */
    loopsSeen = 0;
    private lastTransferAt = -Infinity;
    private waiting: number[] = [];

    async open() { this.opened = true; }
    async close() { this.opened = false; }
    async claimInterface() {}
    async releaseInterface() {}
    async clearHalt() {}
    async selectConfiguration() {
        const end = (endpointNumber: number, direction: 'in' | 'out') =>
            ({ endpointNumber, direction, type: 'bulk', packetSize: PACKET }) as const;
        this.configuration = { interfaces: [{ interfaceNumber: 0, alternate: { endpoints: [end(1, 'in'), end(2, 'out')] } }] };
    }
    async controlTransferOut(s: { request: number; value: number; index: number }) {
        this.requests.push([s.request, s.value, s.index]);
        if (s.request === this.refuses) return { status: 'stall' as UsbStatus };
        if (s.request === 0 && s.value === 2) {
            // The chip empties itself when the request arrives. Its word that it is done comes later.
            this.order.push('empty');
            this.waiting = [];
            await new Promise((r) => setTimeout(r, this.emptyingMs));
        }
        return { status: 'ok' as UsbStatus };
    }
    async transferOut(_: number, data: ArrayBufferView | ArrayBufferLike) {
        this.order.push('send');
        this.sent.push(...(data as Uint8Array));
        if (this.returnsSent) this.waiting.push(...(data as Uint8Array));
        return { status: 'ok' as UsbStatus };
    }
    async transferIn(_: number, length: number) {
        this.transfers++;
        if (performance.now() - this.lastTransferAt > 3) this.loopsSeen++;
        await new Promise((r) => setTimeout(r, 1));
        this.lastTransferAt = performance.now();
        if (this.unplugged) throw Object.assign(new Error('gone'), { name: 'NetworkError' });
        const out: number[] = [];
        const status = this.statusOnce || this.status;
        this.statusOnce = 0;
        do out.push(1, status, ...this.waiting.splice(0, PACKET - 2));
        while (this.waiting.length > 0 && out.length + PACKET <= length);
        return { data: new DataView(Uint8Array.from(out).buffer), status: 'ok' as UsbStatus };
    }
    deliver(bytes: number[]) { this.waiting.push(...bytes); }
}

function setup(line = LINE) {
    const chip = new FakeChip();
    const usb: UsbLike = { getDevices: async () => [chip], requestDevice: async () => chip };
    return { chip, cable: new WebUsbFtdiCable(line, { usb }) };
}

it('computes the divisors FTDI documents, and refuses a rate it cannot hit', () => {
    expect(baudDivisor(9600)).toEqual({ value: 0x4138, index: 0 });
    expect(baudDivisor(38400)).toEqual({ value: 0xc04e, index: 0 });
    expect(baudDivisor(125000)).toEqual({ value: 0x0018, index: 0 });
    expect(baudDivisor(115200)).toBeNull();
});

it('sets the chip up: reset first, output lines after it, received bytes emptied last', async () => {
    const { chip, cable } = setup();
    await cable.connect();
    expect(chip.requests).toEqual([
        [0x00, 0, 1],
        [0x03, 0x4138, 0],
        [0x04, 0x0208, 1],
        [0x02, 0, 1],
        [0x09, 16, 1],
        [0x01, 0x0300, 1],
        [0x00, 2, 1],
    ]);
    await cable.disconnect();
    expect(chip.opened).toBe(false);
});

it('takes the two status bytes off every packet, not only the first', async () => {
    const { chip, cable } = setup();
    await cable.connect();
    const answer = Array.from({ length: 100 }, (_, i) => i);
    chip.deliver(answer);
    expect([...(await cable.take(100, 1000))]).toEqual(answer);
    await cable.disconnect();
});

it('names a line fault as Web Serial does, and receives again after resume', async () => {
    const { chip, cable } = setup();
    await cable.connect();
    chip.deliver([1]);
    await cable.take(1, 1000);
    chip.status = 0x04;
    await expect(cable.take(1, 1000)).rejects.toMatchObject({ code: 'receive-failed' });
    expect(cable.fault?.name).toBe('ParityError');

    chip.status = 0;
    await cable.resume(0);
    chip.deliver([2]);
    expect([...(await cable.take(1, 1000))]).toEqual([2]);
    await cable.disconnect();
});

it('changes the baud rate while the device stays open', async () => {
    const { chip, cable } = setup();
    await cable.connect();
    await cable.changeBaudRate(125000);
    expect(chip.opened).toBe(true);
    expect(chip.requests.filter(([r]) => r === 3).map(([, v]) => v)).toEqual([0x4138, 0x0018]);
    chip.deliver([5]);
    expect([...(await cable.take(1, 1000))]).toEqual([5]);
    await cable.disconnect();
});

it('goes on receiving through a change of speed, drops what came at the old one, and forgives the one status that is old', async () => {
    const { chip, cable } = setup();
    await cable.connect();
    await new Promise((r) => setTimeout(r, 5));
    const transfersBefore = chip.transfers;
    // Bytes at the old speed that the page already holds, and a framing error the chip noted while the speed changed.
    chip.deliver([1, 2]);
    await new Promise((r) => setTimeout(r, 5));
    chip.statusOnce = 0x08;
    await cable.changeBaudRate(125000);
    expect(cable.queued).toBe(0);
    chip.deliver([7]);
    expect([...(await cable.take(1, 500))]).toEqual([7]);
    expect(cable.fault).toBeNull();
    // The loop that was running went on: the transfers were never interrupted and begun anew.
    expect(chip.transfers).toBeGreaterThan(transfersBefore);
    expect(chip.loopsSeen).toBe(1);
    await cable.disconnect();
});

it('ends a wait when asked to, as a timeout would, and keeps what had arrived', async () => {
    const { chip, cable } = setup();
    await cable.connect();
    chip.deliver([1]);
    const waiting = cable.take(3, 5000);
    await new Promise((r) => setTimeout(r, 10));
    const startedAt = performance.now();
    cable.endWait();
    await expect(waiting).rejects.toMatchObject({ code: 'timeout' });
    expect(performance.now() - startedAt).toBeLessThan(100);
    expect(cable.queued).toBe(1);
    // Nothing waits now: asking again does nothing, and the next take works.
    cable.endWait();
    chip.deliver([2, 3]);
    expect([...(await cable.take(3, 500))]).toEqual([1, 2, 3]);
    await cable.disconnect();
});

it('asks the chip for a latency only when it differs from the one it has', async () => {
    const { chip, cable } = setup();
    await cable.connect();
    const asked = () => chip.requests.filter(([r]) => r === FtdiRequest.LATENCY_TIMER).map(([, v]) => v);
    await cable.setLatency(16);
    expect(asked()).toEqual([16]);
    await cable.setLatency(4);
    await cable.setLatency(4);
    expect(asked()).toEqual([16, 4]);
    await cable.disconnect();
});

it('reports a cable that was pulled out', async () => {
    const { chip, cable } = setup();
    await cable.connect();
    chip.unplugged = true;
    await expect(cable.take(1, 1000)).rejects.toThrow(/NetworkError/);
    await cable.disconnect();
});

it('refuses a chip that counts from another clock, and closes nothing it did not open', async () => {
    const { chip, cable } = setup();
    chip.deviceVersionMajor = 7;
    await expect(cable.connect()).rejects.toMatchObject({ code: 'unsupported-cable' });
    expect(chip.opened).toBe(false);
});

it('empties the chip once for every discard, and says which bytes it threw away itself', async () => {
    const { chip, cable } = setup();
    await cable.connect();
    const emptied = () => chip.requests.filter(([request, value]) => request === FtdiRequest.RESET && value === FtdiReset.RECEIVED).length;
    chip.deliver([7, 8]);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(cable.queued).toBe(2);
    const before = emptied();
    expect([...cable.discard()]).toEqual([7, 8]);
    // The request has reached the chip by now; its word that it is done comes later.
    await cable.send(Uint8Array.of(1));
    expect(emptied()).toBe(before + 1);
    expect(cable.queued).toBe(0);
    await cable.disconnect();
});

it('hands the request to empty the chip over before the next bytes, and does not wait for the chip to say it is done', async () => {
    const { chip, cable } = setup();
    await cable.connect();
    chip.returnsSent = true;
    chip.emptyingMs = 60;
    chip.order.length = 0;
    cable.discard();
    const before = performance.now();
    await cable.send(Uint8Array.of(1, 2, 3));
    expect(performance.now() - before).toBeLessThan(30);
    expect(chip.order).toEqual(['empty', 'send']);
    expect([...(await cable.take(3, 200))]).toEqual([1, 2, 3]);
    await cable.disconnect();
});

it('changes the latency while it is connected, and sets its own again on the next connect', async () => {
    const { chip, cable } = setup();
    await cable.connect();
    await cable.setLatency(4);
    await cable.disconnect();
    await cable.connect();
    expect(chip.requests.filter(([r]) => r === 9).map(([, v]) => v)).toEqual([16, 4, 16]);
    await cable.disconnect();
});

it('still receives at the old baud rate when the chip refuses the new one', async () => {
    const { chip, cable } = setup();
    await cable.connect();
    chip.refuses = 3;
    await expect(cable.changeBaudRate(125000)).rejects.toThrow(/refused/);
    expect(cable.fault).toBeNull();
    chip.deliver([6]);
    expect([...(await cable.take(1, 500))]).toEqual([6]);
    await cable.disconnect();
});

it('takes the browser\'s word that the cable left the bus, and does not wait for a transfer to fail', async () => {
    const chip = new FakeChip();
    const other = new FakeChip();
    const listeners = new Set<(event: { device: UsbDeviceLike }) => void>();
    const usb: UsbLike = {
        getDevices: async () => [chip],
        requestDevice: async () => chip,
        addEventListener: (_type, listener) => void listeners.add(listener),
        removeEventListener: (_type, listener) => void listeners.delete(listener),
    };
    const cable = new WebUsbFtdiCable(LINE, { usb });
    await cable.connect();
    expect(listeners.size).toBe(1);

    // Another device leaving is nobody's fault here.
    listeners.forEach((listener) => listener({ device: other }));
    expect(cable.fault).toBeNull();

    const waiting = cable.take(4, 5000);
    const askedAt = performance.now();
    listeners.forEach((listener) => listener({ device: chip }));
    await expect(waiting).rejects.toMatchObject({ code: 'receive-failed' });
    expect(performance.now() - askedAt).toBeLessThan(100);
    // The name a serial port gives to a cable that is gone: not a disturbed line, so nothing tries to clear it.
    expect(cable.fault?.name).toBe('NetworkError');

    await cable.disconnect();
    expect(listeners.size).toBe(0);
});
