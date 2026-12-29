import { afterEach, describe, expect, it } from 'vitest';
import { kombiCable } from '@/lib/kombi/cable';
import { KombiLink } from '@/lib/kombi/kombiLink';
import { CABLE_GONE } from '@/lib/kombi/lineError';

/**
 * The codes the hook, the WATCH and the report read, from a cable that misbehaves byte by byte. A
 * failure of the cable under another code would leave a dead session open.
 */
const FAST = { timing: { answerMs: 60, lateMs: 60, betweenBytesMs: 5, restMs: 0 }, deliveryMs: 5 };
const IDENT = [0x80, 0x04, 0x00, 0x84];

type Feed = ReadableStreamDefaultController<Uint8Array>;
const links: KombiLink[] = [];
afterEach(async () => {
  for (const l of links.splice(0)) await l.disconnect().catch(() => {});
});

/** A port that hands each telegram written to it to `onSend`, which feeds back what it likes. */
function cluster(onSend: (telegram: Uint8Array, feed: Feed) => void) {
  const opens: unknown[] = [];
  const signals: unknown[] = [];
  let feed!: Feed;
  const link = new KombiLink(
    kombiCable(async () => ({
      readable: new ReadableStream<Uint8Array>({ start: (c) => void (feed = c) }),
      writable: new WritableStream<Uint8Array>({ write: (telegram) => onSend(telegram, feed) }),
      open: async (options: unknown) => void opens.push(options),
      close: async () => {},
      setSignals: async (s: unknown) => void signals.push(s),
    })),
    FAST,
  );
  links.push(link);
  return { link, opens, signals };
}

const answer = (feed: Feed, ...body: number[]) => {
  const head = [0x80, body.length + 3, ...body];
  feed.enqueue(Uint8Array.of(...head, head.reduce((sum, b) => sum ^ b, 0)));
};

describe('the K+DCAN cable under the cluster link', () => {
  it('opens at 9600 8E1 with DTR and RTS low, and says IDENT in the bytes a cluster knows', async () => {
    const said: number[][] = [];
    const { link, opens, signals } = cluster((telegram, feed) => {
      said.push([...telegram]);
      feed.enqueue(telegram.slice());
      answer(feed, 0xa0);
    });
    await link.connect();
    expect(opens[0]).toMatchObject({ baudRate: 9600, dataBits: 8, parity: 'even', stopBits: 1 });
    expect(signals).toEqual([{ dataTerminalReady: false, requestToSend: false }]);
    expect(said).toEqual([IDENT]);
  });

  it('tells the four silences apart', async () => {
    const silence = async (onSend: Parameters<typeof cluster>[0]) => {
      const { link } = cluster(onSend);
      await expect(link.connect()).rejects.toMatchObject({ code: 'READ_TIMEOUT' });
      return link.lastSilence;
    };
    expect(await silence(() => {})).toBe('no-echo');
    expect(await silence((t, feed) => feed.enqueue(t.slice(0, 2)))).toBe('partial-echo');
    expect(await silence((t, feed) => feed.enqueue(t.slice()))).toBe('no-answer');
    expect(await silence((t, feed) => feed.enqueue(Uint8Array.of(...t, 0x80, 0x10, 0xa0)))).toBe('cut-short');
  });

  it('calls a damaged answer BROKEN_ANSWER, which does not end a session', async () => {
    const { link } = cluster((t, feed) => feed.enqueue(Uint8Array.of(...t, 0x80, 0x04, 0xa0, 0x00)));
    await expect(link.connect()).rejects.toMatchObject({ code: 'BROKEN_ANSWER' });
    expect(link.lastSilence).toBeNull();
    expect(CABLE_GONE.has('BROKEN_ANSWER')).toBe(false);
  });

  it('calls a cable that was pulled out READ_FAILED, which ends the session', async () => {
    let gone = false;
    const { link } = cluster((telegram, feed) => {
      if (gone) return feed.error(Object.assign(new Error('The device has been lost.'), { name: 'NetworkError' }));
      feed.enqueue(telegram.slice());
      answer(feed, 0xa0);
    });
    await link.connect();
    gone = true;
    await expect(link.readVin()).rejects.toMatchObject({ code: 'READ_FAILED' });
    expect(CABLE_GONE.has('READ_FAILED')).toBe(true);
    expect(await link.stop()).toBe(false);
  });

  it('leaves a closed port picker as it is', async () => {
    const cancelled = Object.assign(new Error('No port selected'), { name: 'NotFoundError' });
    const link = new KombiLink(kombiCable(() => Promise.reject(cancelled)));
    await expect(link.connect()).rejects.toBe(cancelled);
    expect(link.isConnected).toBe(false);
  });
});
