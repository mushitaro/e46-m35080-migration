import { describe, expect, it } from 'vitest';
import { bodyOf, judge, markerFor } from '@/lib/kombi/kombiPeer';
import * as reads from '@/lib/kombi/reads';

/**
 * What the link is told about the cluster's answers. An answer does not say what it answers, so these
 * rules are what keeps a late one from being shown as another value.
 */
const V = 'KOMBI46' as const;
const identity = Uint8Array.of(0xa0, ...Array.from({ length: 20 }, (_, i) => i + 1));
const ack = (n: number) => Uint8Array.of(0xa0, ...new Uint8Array(n));
const words = (n: number) => bodyOf(reads.readEeprom(V, 0, n));
const IDENT = bodyOf(reads.readIdent());

describe('judge', () => {
  it('takes whatever comes as the answer while nothing else is open', () => {
    expect(judge(words(16), ack(3), false, identity)).toBe('answer');
  });
  it('tells by size once an earlier answer may still come', () => {
    expect(judge(words(16), ack(32), true, identity)).toBe('answer');
    expect(judge(words(16), ack(2), true, identity)).toBe('unrelated');
    expect(judge(bodyOf(reads.keepAlive()), ack(32), true, identity)).toBe('unrelated');
  });
  it("calls the marker's answer unrelated for every other read", () => {
    const all = [reads.readOdometer(), reads.readVin(), ...reads.readInputs(V), reads.readFaults(), reads.keepAlive(), reads.readEeprom(V, 0, 10)];
    for (const r of all) expect(judge(bodyOf(r), identity, true, identity)).toBe('unrelated');
    expect(judge(IDENT, identity, true, identity)).toBe('answer');
  });
  it('a refusal is never an answer', () => {
    expect(judge(IDENT, Uint8Array.of(0xb0), true, identity)).toBe('declined');
  });
});

describe('markerFor', () => {
  it('is IDENT, then a number of words nobody asked for, and never a request that is still open', () => {
    const open = [words(16)];
    for (let i = 0; i < 20; i++) {
      const marker = markerFor(open, V, identity);
      if (!marker) break;
      const body = bodyOf(marker);
      if (i === 0) expect(body).toEqual(IDENT);
      expect(open.some((b) => b.join() === body.join())).toBe(false);
      open.push(body);
    }
    expect(open.length).toBeGreaterThan(15);
  });
  it('without a known identity it does not lean on IDENT', () => {
    expect(bodyOf(markerFor([words(16)], V, null)!)).not.toEqual(IDENT);
  });
});
