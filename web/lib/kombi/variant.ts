/**
 * Which cluster this is, from its IDENT reply.
 *
 * The rule is BMW's own: D_0080.grp, the group file EDIABAS runs for address 0x80. It looks at two
 * bytes of the reply:
 *
 *   - the diagnosis index, read as a two-digit NUMBER - the high nibble times ten plus the low one.
 *     The byte 0x54 is fifty-four, not 0x54 = 84. The ranges below are in those numbers.
 *   - the first nibble of the part-number field, D or not. The same index names a different SGBD on
 *     each side of that, so an index alone never names a KOMBIR40, and a D never names an E46 one.
 *
 *   not D   48-53          KOMBI46
 *   not D   54-64          KOMBI46R
 *   D       80-84, 01-02   KOMBIR40
 *
 * The same file has ranges for other cars' clusters; this tool speaks to none of them, so an index
 * in one of those is simply not a variant it knows.
 *
 * Until 2026-12-29 this file compared the raw byte with the ranges' numbers and did not look at the
 * part number: it called other cars' clusters KOMBI46, and an E46's own clusters KOMBIR40.
 *
 * There is no manual override. A second way to decide the variant would be a second decider, and
 * the variant decides which telegrams the gate lets through. Until IDENT has named it, the gate
 * allows only the reads every variant shares.
 */

import { IDENT_MIN_PAYLOAD } from './decode';
import type { KombiVariant } from './protocol';

export type VariantRange = {
  variant: KombiVariant;
  /** Whether the part-number field has to start with the nibble D, or has to not. */
  partStartsWithD: boolean;
  /** The diagnosis index as the number its two digits spell, both ends included. */
  lo: number;
  hi: number;
};

export const VARIANT_RANGES: readonly VariantRange[] = [
  { variant: 'KOMBI46', partStartsWithD: false, lo: 48, hi: 53 },
  { variant: 'KOMBI46R', partStartsWithD: false, lo: 54, hi: 64 },
  { variant: 'KOMBIR40', partStartsWithD: true, lo: 80, hi: 84 },
  { variant: 'KOMBIR40', partStartsWithD: true, lo: 1, hi: 2 },
];

/**
 * The diagnosis index as the group file reads it. A nibble above 9 is counted as it is (0x4A is 50),
 * because the group file does: this has to choose what BMW's tester would, on every byte.
 */
export function indexNumber(diagIndex: number): number {
  return (diagIndex >> 4) * 10 + (diagIndex & 0x0f);
}

/** The variant an IDENT reply names - its payload, from the part number on - or null. */
export function variantOf(ident: Uint8Array): KombiVariant | null {
  if (ident.length < IDENT_MIN_PAYLOAD) return null;
  const partStartsWithD = ident[0]! >> 4 === 0xd;
  const n = indexNumber(ident[6]!);
  return VARIANT_RANGES.find((r) => r.partStartsWithD === partStartsWithD && n >= r.lo && n <= r.hi)?.variant ?? null;
}
