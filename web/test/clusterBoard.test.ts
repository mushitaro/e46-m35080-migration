import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BOARD_MAP_SCHEMA, mapFits, pointsOf, readBoardMap } from '@/lib/domain/clusterBoard';

/**
 * The board map's one rule: a value nobody measured cannot be in a map. Synthetic maps only - the
 * points and values below are made up and describe no board.
 */

const point = (over: object = {}) => ({
  id: 'TP1',
  block: 'supply',
  label: 'made-up point after the made-up regulator',
  value: 5.01,
  unit: 'V',
  measured: { on: '2026-12-21', with: 'bench multimeter', state: 'supply 12.0 V, session open, nothing driven' },
  ...over,
});
const map = (over: object = {}) => ({ schema: BOARD_MAP_SCHEMA, variant: 'KOMBIR40', hardware: 7, note: 'synthetic', points: [point()], ...over });

describe('readBoardMap', () => {
  it('reads a map whose every point was measured', () => {
    const r = readBoardMap(map({ points: [point(), point({ id: 'TP2', block: 'lamp:B1.b0' }), point({ id: 'TP3', block: 'needle:rpm' })] }));
    expect(r).toMatchObject({ ok: true });
    if (r.ok) {
      expect(pointsOf(r.map, 'supply').map((p) => p.id)).toEqual(['TP1']);
      expect(pointsOf(r.map, 'lamp:B1.b0')).toHaveLength(1);
    }
  });

  it.each([
    ['no record of the measurement', point({ measured: undefined })],
    ['no day', point({ measured: { with: 'meter', state: 'supply 12 V' } })],
    ['a day that is not one', point({ measured: { on: 'last week', with: 'meter', state: 'supply 12 V' } })],
    ['no instrument', point({ measured: { on: '2026-12-21', with: '', state: 'supply 12 V' } })],
    ['no state of the board', point({ measured: { on: '2026-12-21', with: 'meter' } })],
  ])('refuses a point with %s: a guess is not a point', (_why, p) => {
    expect(readBoardMap(map({ points: [point({ id: 'OK1' }), p] }))).toEqual({ ok: false, reason: 'point-not-measured', at: 'TP1' });
  });

  it.each([
    ['schema', map({ schema: 2 }), 'schema'],
    ['variant', map({ variant: 'KOMBI99' }), 'variant'],
    ['hardware', map({ hardware: '7' }), 'hardware'],
    ['points', map({ points: null }), 'points'],
    ['a block diagnosis does not have', map({ points: [point({ block: 'capacitor C12' })] }), 'point-block'],
    ['a value that is not a number', map({ points: [point({ value: '5 V' })] }), 'point-value'],
    ['a unit it does not know', map({ points: [point({ unit: 'kV' })] }), 'point-unit'],
    ['the same id twice', map({ points: [point(), point()] }), 'point-id-twice'],
    ['not an object', [], 'not-an-object'],
  ])('refuses a wrong %s', (_what, json, reason) => {
    expect(readBoardMap(json)).toMatchObject({ ok: false, reason });
  });

  it('refuses a map that names a car: a VIN in the note or in a point', () => {
    /* Made up, and not a BMW's: seventeen VIN characters is all the rule looks for. */
    const vin = 'XX0TESTVEH0000001';
    expect(readBoardMap(map({ note: `from ${vin}` }))).toMatchObject({ ok: false, reason: 'vin-like' });
    expect(readBoardMap(map({ points: [point({ label: `board of ${vin}` })] }))).toMatchObject({ ok: false, reason: 'vin-like' });
  });

  it('fits only the cluster it was measured on: the same variant and hardware number', () => {
    const r = readBoardMap(map());
    if (!r.ok) throw new Error(r.reason);
    expect(mapFits(r.map, { variant: 'KOMBIR40', hardware: 7 })).toBe(true);
    expect(mapFits(r.map, { variant: 'KOMBIR40', hardware: 8 })).toBe(false);
    expect(mapFits(r.map, { variant: 'KOMBI46', hardware: 7 })).toBe(false);
    expect(mapFits(r.map, { variant: null, hardware: null })).toBe(false);
  });
});

describe('the repository', () => {
  it('holds no board map: none has been measured, and none is to be committed until the operator says where', () => {
    const dirs = ['public', 'data', 'lib/domain'].map((d) => join(process.cwd(), d)).filter(existsSync);
    const maps = dirs
      .flatMap((d) => readdirSync(d).map((f) => join(d, f)))
      .filter((f) => f.endsWith('.json'))
      .filter((f) => {
        try {
          return readBoardMap(JSON.parse(readFileSync(f, 'utf8'))).ok;
        } catch {
          return false;
        }
      });
    expect(maps).toEqual([]);
  });
});
