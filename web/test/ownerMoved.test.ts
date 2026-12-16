import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import { readFileSync, readdirSync } from 'node:fs';

/**
 * The operator's rows are found under the account id the gate gives today
 * (migrations/0002_m35080_owner_moved.sql).
 *
 * Since identity moved to M's platform (2026-11-27) the gate puts the platform's id on every
 * request, and the operator's m3 account was joined onto it; the rows sent before were filed under
 * the m3 id, and every route asks `owner = ?`. The store is filled as it stood before 0002 (the
 * operator's row under the old id, someone else's beside it), the migrations from 0002 on are
 * applied, and the real routes are asked as the gate would ask them. Without 0002 these fail.
 */

/** The operator's account on m3 until 2026-11-27, and the one on the platform it was joined onto. */
const OLD = 'ac5c6c31-5137-4fd7-9b5d-ceb17f98027c';
const NEW = '50e199f8-22c8-4201-b3d8-ea2b15d0d715';
const OTHER = 'other000-0000-4000-8000-000000000001';
const FIRST = '0002';

/**
 * The routes, loaded at run time: they are Workers code (functions/tsconfig.json), and a static
 * import would pull them into the browser project's typecheck, whose globals they do not share.
 */
type Route = (ctx: never) => Promise<Response>;
const route = async (file: string): Promise<Route> => {
  const at = new URL(`../functions/api/diagnostics/${file}`, import.meta.url).href;
  return ((await import(/* @vite-ignore */ at)) as { onRequestGet: Route }).onRequestGet;
};
const TABLES = ['m35080_sessions', 'm35080_diagnostics'];

interface Statement {
  all(...v: unknown[]): Record<string, unknown>[];
  get(...v: unknown[]): Record<string, unknown> | undefined;
  run(...v: unknown[]): { changes: number | bigint };
}
interface Database {
  exec(sql: string): void;
  prepare(sql: string): Statement;
}
const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as { DatabaseSync: new (p: string) => Database };

const DIR = new URL('../migrations/', import.meta.url);
const files = readdirSync(DIR).filter((f) => /^\d{4}_.*\.sql$/.test(f)).sort();
const before = files.filter((f) => f < FIRST);
const rest = files.filter((f) => f >= FIRST);
const apply = (db: Database, list: string[]) => {
  for (const f of list) db.exec(readFileSync(new URL(f, DIR), 'utf8'));
};

/** D1's shape over node:sqlite: prepare → bind → all / first / run. */
function d1(db: Database) {
  const bound = (sql: string, v: unknown[]) => ({
    async all() { return { results: db.prepare(sql).all(...v) }; },
    async first() { return db.prepare(sql).get(...v) ?? null; },
    async run() { return { meta: { changes: Number(db.prepare(sql).run(...v).changes) } }; },
  });
  return { prepare: (sql: string) => ({ bind: (...v: unknown[]) => bound(sql, v), ...bound(sql, []) }) };
}

const T0 = Date.UTC(2026, 9, 1);
function store() {
  const db = new DatabaseSync(':memory:');
  apply(db, before);
  const put = db.prepare('INSERT INTO m35080_diagnostics (id, owner, created_at, synced_at, phase, error, practice) VALUES (?,?,?,?,?,?,0)');
  put.run('diag-bench-0001', OLD, T0, T0 + 1, 'reading', 'timeout');
  put.run('diag-other-0001', OTHER, T0 + 10, T0 + 11, 'writing', 'refused');
  return db;
}

const asNew = (db: Database, url: string, params: Record<string, string> = {}) =>
  ({ request: new Request(`https://e46-m35080-migration-preview.pages.dev${url}`), env: { RUNS_DB: d1(db) }, data: { owner: { id: NEW, label: '#TEST' } }, params }) as never;
const count = (db: Database, sql: string, ...v: unknown[]) => Number(db.prepare(sql).get(...v)!.n);

describe('migrations/0002: the operator\'s rows under the id the gate gives today', () => {
  it('is there, after 0001', () => {
    expect(rest.some((f) => f.startsWith(FIRST))).toBe(true);
  });

  it('lists and opens the error record sent before the move', async () => {
    const db = store();
    apply(db, rest);
    const listDiagnostics = await route('index.ts');
    const getDiagnostic = await route('[id].ts');
    const list = (await (await listDiagnostics(asNew(db, '/api/diagnostics'))).json()) as { diagnostics: { id: string }[] };
    expect(list.diagnostics.map((d) => d.id)).toEqual(['diag-bench-0001']);
    const one = await getDiagnostic(asNew(db, '/api/diagnostics/diag-bench-0001', { id: 'diag-bench-0001' }));
    expect(one.status).toBe(200);
  });

  it('leaves nothing under the old id, touches no one else\'s row, and adds or loses none', () => {
    const db = store();
    const totals = TABLES.map((t) => count(db, `SELECT count(*) AS n FROM ${t}`));
    apply(db, rest);
    expect(TABLES.map((t) => count(db, `SELECT count(*) AS n FROM ${t} WHERE owner = ?`, OLD))).toEqual([0, 0]);
    expect(db.prepare('SELECT owner FROM m35080_diagnostics WHERE id = ?').get('diag-other-0001')!.owner).toBe(OTHER);
    expect(TABLES.map((t) => count(db, `SELECT count(*) AS n FROM ${t}`))).toEqual(totals);
  });

  it('changes nothing more when applied twice, and touches no MONITORING table', () => {
    const mine = rest.filter((f) => f.startsWith(FIRST));
    expect(mine.length).toBe(1);
    const db = store();
    apply(db, rest);
    const snap = () => JSON.stringify(TABLES.map((t) => db.prepare(`SELECT id, owner FROM ${t} ORDER BY id`).all()));
    const once = snap();
    apply(db, mine);
    expect(snap()).toBe(once);
    expect(readFileSync(new URL(mine[0], DIR), 'utf8').replace(/--.*$/gm, '')).not.toMatch(/monitoring_/);
  });
});
