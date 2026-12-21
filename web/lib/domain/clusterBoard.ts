/**
 * A map of one cluster's board: where a block is, what can be measured there, and what a healthy
 * one reads. (Stage 3 of docs/DIAGNOSIS.md.)
 *
 * THIS FILE HOLDS NO MAP. There is none: no part position, no test point and no expected voltage
 * for this cluster exists in this repository, and none is to be written from memory, from a photo
 * found online, or from how such boards are usually laid out. What is here is the SHAPE a map has,
 * and the rule that makes a guess unrepresentable: a point without a record of who measured it,
 * when, and with what does not validate - so it cannot be loaded, shown or handed to an assistant.
 *
 * A map belongs to one kind of board - a variant and IDENT's hardware number - because the same
 * connector carries different boards. It is filled in at the bench, point by point (SURVEY, in
 * docs/DIAGNOSIS.md), and until the operator decides where maps are kept it lives in a file on the
 * measurer's own machine: nothing here commits one or uploads one.
 *
 * The blocks are diagnosis's (lib/diagnosis/case.ts): a finding names a block, and a map says
 * where on the board that block is.
 */

import { PLAIN_BLOCKS } from '@/lib/diagnosis/case';
import { UNITS, type Unit } from '@/lib/kombi/observe';
import { KOMBI_VARIANTS, type KombiVariant } from '@/lib/kombi/protocol';

export const BOARD_MAP_SCHEMA = 1;

/** The blocks a point can belong to: the plain ones. A lamp's or a needle's own circuit is named by its key. */
export type BoardBlock = (typeof PLAIN_BLOCKS)[number] | `lamp:${string}` | `needle:${string}`;

/** How a value came to be in a map. Without all three it is a guess, and a guess is refused. */
export type Measured = {
  /** The day it was measured, `YYYY-MM-DD`. */
  on: string;
  /** What it was measured with: the meter or scope, as the measurer names it. */
  with: string;
  /** The state of the board at the time: `supply 12.0 V, session open, nothing driven`. */
  state: string;
};

export type BoardPoint = {
  /** Short and unique within the map: `TP1`, `X11175-4`, `U3-8`. */
  id: string;
  block: BoardBlock;
  /** What the point is, in the measurer's words. */
  label: string;
  /** What it read, on the board the map was made from. */
  value: number;
  unit: Unit;
  measured: Measured;
};

export type BoardMap = {
  schema: typeof BOARD_MAP_SCHEMA;
  variant: KombiVariant;
  /** IDENT's hardware number of the board that was measured. */
  hardware: number;
  /** Which board this was: the measurer's own note. Never a VIN. */
  note: string;
  points: BoardPoint[];
};

export type BoardMapRefusal =
  | 'not-an-object'
  | 'schema'
  | 'variant'
  | 'hardware'
  | 'points'
  | 'point-id'
  | 'point-id-twice'
  | 'point-block'
  | 'point-label'
  | 'point-value'
  | 'point-unit'
  | 'point-not-measured'
  | 'vin-like';

export type BoardMapRead = { ok: true; map: BoardMap } | { ok: false; reason: BoardMapRefusal; at: string | null };

const isBoardBlock = (x: unknown): x is BoardBlock =>
  typeof x === 'string' && ((PLAIN_BLOCKS as readonly string[]).includes(x) || /^lamp:B\d+\.b[0-7]$/.test(x) || /^needle:[a-z]+$/.test(x));
const text = (x: unknown, max: number): x is string => typeof x === 'string' && x.trim().length > 0 && x.length <= max;
const day = (x: unknown): x is string => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x) && !Number.isNaN(Date.parse(x));
/** A full VIN, anywhere in a text. A map is about a board, and must not name the car it came from. */
const vinLike = (s: string) => /(?<![A-Z0-9])[A-HJ-NPR-Z0-9]{17}(?![A-Z0-9])/.test(s.toUpperCase());

/**
 * Reads a map from a file's JSON. All of it or none: one point that was not measured refuses the
 * map, so that nobody works from a file that is partly real.
 */
export function readBoardMap(json: unknown): BoardMapRead {
  const no = (reason: BoardMapRefusal, at: string | null = null): BoardMapRead => ({ ok: false, reason, at });
  if (!json || typeof json !== 'object' || Array.isArray(json)) return no('not-an-object');
  const m = json as Record<string, unknown>;
  if (m.schema !== BOARD_MAP_SCHEMA) return no('schema');
  if (!(KOMBI_VARIANTS as readonly unknown[]).includes(m.variant)) return no('variant');
  if (typeof m.hardware !== 'number' || !Number.isInteger(m.hardware) || m.hardware < 0 || m.hardware > 0xff) return no('hardware');
  if (!Array.isArray(m.points)) return no('points');
  const note = typeof m.note === 'string' ? m.note.slice(0, 200) : '';
  if (vinLike(note)) return no('vin-like', 'note');

  const seen = new Set<string>();
  const points: BoardPoint[] = [];
  for (const raw of m.points as unknown[]) {
    const p = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const at = typeof p.id === 'string' ? p.id : null;
    if (!text(p.id, 24)) return no('point-id', at);
    if (seen.has(p.id)) return no('point-id-twice', at);
    seen.add(p.id);
    if (!isBoardBlock(p.block)) return no('point-block', at);
    if (!text(p.label, 120)) return no('point-label', at);
    if (typeof p.value !== 'number' || !Number.isFinite(p.value)) return no('point-value', at);
    if (!(UNITS as readonly unknown[]).includes(p.unit)) return no('point-unit', at);
    const how = (p.measured && typeof p.measured === 'object' ? p.measured : {}) as Record<string, unknown>;
    if (!day(how.on) || !text(how.with, 80) || !text(how.state, 160)) return no('point-not-measured', at);
    if ([p.id, p.label, how.with, how.state].some((s) => vinLike(s as string))) return no('vin-like', at);
    points.push({ id: p.id, block: p.block, label: p.label.trim(), value: p.value, unit: p.unit as Unit, measured: { on: how.on, with: how.with.trim(), state: how.state.trim() } });
  }
  return { ok: true, map: { schema: BOARD_MAP_SCHEMA, variant: m.variant as KombiVariant, hardware: m.hardware, note, points } };
}

/** Whether a map is for the cluster on the bench: the same variant and the same hardware number. */
export function mapFits(map: BoardMap, cluster: { variant: KombiVariant | null; hardware: number | null }): boolean {
  return cluster.variant === map.variant && cluster.hardware === map.hardware;
}

/** The points of a block, for a finding that names it. */
export function pointsOf(map: BoardMap, block: BoardBlock): BoardPoint[] {
  return map.points.filter((p) => p.block === block);
}
