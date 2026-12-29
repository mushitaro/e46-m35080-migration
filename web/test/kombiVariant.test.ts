import { describe, expect, it } from 'vitest';
import { WebSerialTransport } from '@tsunagi/ds2-core';
import { KombiLink } from '@/lib/kombi/kombiLink';
import { simulatedKombiPort } from '@/lib/kombi/simulatedKombi';
import { indexNumber, variantOf } from '@/lib/kombi/variant';
import type { KombiVariant } from '@/lib/kombi/protocol';
import { lateImage } from './support/lateImage';

/**
 * Which IDENT reply names which cluster. The expectations are written as the bytes on the wire, so a
 * range compared with the raw byte instead of the number its digits spell fails here.
 */

/** An IDENT payload with made-up fields around the two bytes the rule reads. */
const ident = (first: number, diag: number) =>
  Uint8Array.of(first, 0x99, 0x99, 0x99, 0x01, 0x05, diag, 0x01, 0x12, 0x01, 0x00, 0x10, 0x00, 0x00);

const PART = 0x06;
const PART_D = 0xd0;

describe('the variant an IDENT reply names', () => {
  it('reads the diagnosis index as two digits', () => {
    expect(indexNumber(0x54)).toBe(54);
    expect(indexNumber(0x02)).toBe(2);
    // As the group file does with a digit past nine.
    expect(indexNumber(0x4a)).toBe(50);
  });

  it.each<[number, number, KombiVariant | null]>([
    [PART, 0x47, null],
    [PART, 0x48, 'KOMBI46'],
    [PART, 0x53, 'KOMBI46'],
    [PART, 0x54, 'KOMBI46R'],
    [PART, 0x64, 'KOMBI46R'],
    [PART, 0x65, null],
    [PART_D, 0x00, null],
    [PART_D, 0x01, 'KOMBIR40'],
    [PART_D, 0x02, 'KOMBIR40'],
    [PART_D, 0x03, null],
    [PART_D, 0x79, null],
    [PART_D, 0x80, 'KOMBIR40'],
    [PART_D, 0x84, 'KOMBIR40'],
    [PART_D, 0x85, null],
  ])('first byte %i, index byte %i: %s', (first, diag, variant) => {
    expect(variantOf(ident(first, diag))).toBe(variant);
  });

  it('keeps the two sides of the part number apart', () => {
    for (const diag of [0x01, 0x02, 0x80, 0x84]) expect(variantOf(ident(PART, diag))).toBeNull();
    for (const diag of [0x48, 0x53, 0x54, 0x64]) expect(variantOf(ident(PART_D, diag))).toBeNull();
    // Only the high nibble counts, and only D: its neighbours are not.
    expect(variantOf(ident(0xdf, 0x80))).toBe('KOMBIR40');
    for (const first of [0xc0, 0xe0, 0x0d]) {
      expect(variantOf(ident(first, 0x80))).toBeNull();
      expect(variantOf(ident(first, 0x54))).toBe('KOMBI46R');
    }
  });

  it('no longer names what the raw byte used to: 0x30-0x40 is no E46 cluster, and 0x50-0x54 no KOMBIR40', () => {
    for (let diag = 0x30; diag <= 0x40; diag++) {
      expect(variantOf(ident(PART, diag))).toBeNull();
      expect(variantOf(ident(PART_D, diag))).toBeNull();
    }
    for (let diag = 0x50; diag <= 0x54; diag++) {
      expect(variantOf(ident(PART, diag))).not.toBe('KOMBIR40');
      expect(variantOf(ident(PART_D, diag))).toBeNull();
    }
  });

  it('names nothing from a reply that stops before the index', () => {
    expect(variantOf(ident(PART, 0x54).subarray(0, 6))).toBeNull();
    expect(variantOf(ident(PART, 0x54).subarray(0, 7))).toBe('KOMBI46R');
    expect(variantOf(new Uint8Array(0))).toBeNull();
  });
});

describe('CONNECT', () => {
  const connect = async (variant: KombiVariant, diagIndex: number) => {
    const { kombi, requestPort } = simulatedKombiPort({ variant, chip: lateImage(), diagIndex });
    const link = new KombiLink(new WebSerialTransport({ requestPort }));
    return { kombi, link, identity: await link.connect() };
  };

  it('0x54 without a D is a KOMBI46R, and its needle gets the 46R scale', async () => {
    const { kombi, link, identity } = await connect('KOMBI46R', 0x54);
    expect(identity.variant).toBe('KOMBI46R');
    link.setBenchConfirmed(true);
    await link.setNeedle('speed', 10);
    expect(kombi.events.at(-1)).toEqual({ kind: 'needle', gauge: 'speed', degrees: 10 });
    await link.disconnect();
  });

  it('0x54 with a D is unknown: the shared reads go, and nothing that moves the cluster', async () => {
    const { kombi, link, identity } = await connect('KOMBIR40', 0x54);
    expect(identity.variant).toBeNull();
    link.setBenchConfirmed(true);
    expect(await link.readOdometer()).toMatchObject({ ok: true });
    await expect(link.soundGong()).rejects.toMatchObject({ reason: 'variant-unknown' });
    await expect(link.readEeprom(0, 1)).rejects.toMatchObject({ reason: 'variant-unknown' });
    expect(kombi.events).toEqual([]);
    await link.disconnect();
  });
});
