import { describe, expect, it } from 'vitest';
import { GUIDE } from '@/lib/assist/guide';
import { HELLO_APP, RELAY_GUIDE_TOOL, helloOf } from '@/lib/assist/hello';
import { TOOLS, callTool, scrub, toolsFor, type Bench, type BenchStatus, type Scope } from '@/lib/assist/tools';
import { append, newCase, type Case, type EntryBody } from '@/lib/diagnosis/case';
import { playbookFor } from '@/lib/diagnosis/playbooks';
import type { ProbeRecord } from '@/lib/kombi/probe';

/**
 * The assistant's tools: that the rules are enforced by the tab. Each refusal here is one the model
 * could otherwise talk its way past - a drive with no word, a drive before ON THE BENCH, a control
 * tool on a read-only grant - and the one thing that is refused to nobody, STOP.
 *
 * The bench is a stand-in that records what reached it: a drive that the tools refuse must never
 * arrive there at all.
 */

const VIN7 = 'KL12345';
const READ: Scope[] = ['read'];
const BOTH: Scope[] = ['read', 'control'];

function standIn(over: Partial<BenchStatus> = {}) {
  const reached: string[] = [];
  let current: Case | null = null;
  let n = 0;
  const status: BenchStatus = {
    mode: 'test',
    tab: 'case',
    link: 'ready',
    practice: true,
    sessionOpen: true,
    variant: 'KOMBI46',
    benchConfirmed: true,
    busy: null,
    driving: null,
    watching: null,
    ...over,
  };
  const add = (body: EntryBody, by: 'screen' | 'chat') => {
    if (!current) return { ok: false as const, reason: 'closed' as const };
    const r = append(current, body, by, 1);
    if (r.ok) current = r.case;
    return r;
  };
  const probe = (p: object) => ({ id: `p${++n}`, at: 1, ...p }) as ProbeRecord;
  const bench: Bench = {
    status: () => status,
    secrets: () => [VIN7],
    read: async (kind) => {
      reached.push(`read:${kind}`);
      return kind === 'compare' ? [{ field: 'vin-coded', result: 'equal' }] : { bytes: 'C8 40' };
    },
    watch: async () => {
      reached.push('watch');
      return probe({ kind: 'analog', ok: true, bytes: 'C8' });
    },
    hold: async (target) => {
      reached.push(`hold:${target.kind === 'lamp' ? `B${target.byte}.b${target.bit}` : 'all-lamps'}`);
      return probe({ kind: 'hold', ok: true, target: 'x', result: { ended: 'complete', heldMs: 1000, released: true } });
    },
    cycle: async (gauge, times) => {
      reached.push(`cycle:${gauge}x${times}`);
      return probe({ kind: 'cycle', ok: true, gauge, result: { ended: 'complete', sweeps: times } });
    },
    stop: () => void reached.push('stop'),
    show: (tab) => (reached.push(`show:${tab}`), true),
    cases: {
      list: () => (current ? [current] : []),
      current: () => current,
      open: (m, by) => {
        current = newCase({ id: 'case-test', at: 1, practice: true, variant: 'KOMBI46' });
        add({ kind: 'mandate', ...m }, by);
        return add({ kind: 'plan', steps: playbookFor(m.symptom, 'KOMBI46') }, by);
      },
      add,
      addProbe: (p, conditions, by) => add({ kind: 'probe', probe: p, conditions }, by),
    },
  };
  return { bench, reached, theCase: () => current };
}

const DRIVE = { what: 'hold', target: 'B1.b0', seconds: 10, owner_said: 'いいよ、点けて' };

describe('the tool table', () => {
  it('names every tool once, with the category prefix the connector routes by', () => {
    const names = TOOLS.map((t) => t.name);
    expect(new Set(names).size).toBe(names.length);
    for (const n of names) expect(n).toMatch(/^migration_[a-z_]+$/);
  });

  it('has no tool for what only a person does on the screen', () => {
    /* Writing the chip, permitting a cable, confirming ON THE BENCH, saving a file. A name that
       appears here is a door that was opened. */
    for (const t of TOOLS) expect(t.name, t.name).not.toMatch(/write|flash|rewrite|backup|bench_confirm|confirm|permit|connect|save|report|delete|eeprom/);
  });

  it('shows a read-only grant no control tool, and gives every grant STOP', () => {
    const read = toolsFor(READ).map((t) => t.name);
    expect(read).toEqual(['migration_status', 'migration_capabilities', 'migration_read', 'migration_watch', 'migration_case', 'migration_stop']);
    expect(toolsFor(BOTH)).toHaveLength(TOOLS.length);
    expect(toolsFor([])).toEqual([]);
  });

  it('agrees with the guide: every tool is named there, and nothing else is', () => {
    const inGuide = new Set(GUIDE.match(/migration_[a-z_]+/g));
    expect([...inGuide].sort()).toEqual(TOOLS.map((t) => t.name).sort());
  });
});

describe('migration_drive: refused by the tab, not by good manners', () => {
  it('drives on the word, with ON THE BENCH confirmed and a session open', async () => {
    const { bench, reached, theCase } = standIn();
    await callTool('migration_case_open', { symptom: 'warning-lamp', words: 'the lamp flickers' }, bench, BOTH);
    const r = await callTool('migration_drive', DRIVE, bench, BOTH);
    expect(r).toMatchObject({ ok: true });
    expect(reached).toEqual(['hold:B1.b0']);
    /* The word is in the record before the drive it allowed, both entered by the assistant. */
    const tail = theCase()!.entries.slice(-2);
    expect(tail.map((e) => [e.kind, e.by])).toEqual([['note', 'chat'], ['probe', 'chat']]);
    expect(tail[0]).toMatchObject({ text: expect.stringContaining('いいよ、点けて') });
  });

  it.each([
    ['no word', { ...DRIVE, owner_said: '' }, {}, 'no-word'],
    ['a word that is only spaces', { ...DRIVE, owner_said: '   ' }, {}, 'no-word'],
    ['no word at all', { what: 'hold', target: 'B1.b0' }, {}, 'no-word'],
    ['ON THE BENCH not confirmed', DRIVE, { benchConfirmed: false }, 'bench-not-confirmed'],
    ['no session', DRIVE, { sessionOpen: false, benchConfirmed: false }, 'no-session'],
    ['a target that is not a lamp', { ...DRIVE, target: 'B1.b9' }, {}, 'bad-input'],
    ['a needle that does not exist', { ...DRIVE, what: 'cycle', target: 'boost' }, {}, 'bad-input'],
  ])('refuses with %s, and nothing reaches the cluster', async (_why, args, status, refused) => {
    const { bench, reached } = standIn(status);
    expect(await callTool('migration_drive', args, bench, BOTH)).toMatchObject({ ok: false, refused });
    expect(reached).toEqual([]);
  });

  it('refuses a control tool to a read-only grant, by name too', async () => {
    const { bench, reached } = standIn();
    for (const t of TOOLS.filter((x) => x.scope === 'control')) {
      expect(await callTool(t.name, DRIVE, bench, READ), t.name).toMatchObject({ ok: false, refused: 'scope' });
    }
    expect(reached).toEqual([]);
  });

  it('cycles a needle the asked number of times', async () => {
    const { bench, reached } = standIn();
    await callTool('migration_drive', { what: 'cycle', target: 'rpm', times: 2, owner_said: 'yes, sweep it' }, bench, BOTH);
    expect(reached).toEqual(['cycle:rpmx2']);
  });
});

describe('migration_stop', () => {
  it('is refused to nobody: any grant, any state', async () => {
    for (const status of [{}, { sessionOpen: false }, { benchConfirmed: false }]) {
      const { bench, reached } = standIn(status);
      expect(await callTool('migration_stop', {}, bench, READ)).toEqual({ ok: true, stopped: true });
      expect(reached).toEqual(['stop']);
    }
  });
});

describe('what a person said', () => {
  it('records a sighting only with their words', async () => {
    const { bench, theCase } = standIn();
    await callTool('migration_case_open', { symptom: 'warning-lamp', words: 'flickers' }, bench, BOTH);
    const seen = { item: 'B1.b0', subject: 'lamp', appearance: 'flicker' };
    expect(await callTool('migration_observe', seen, bench, BOTH)).toMatchObject({ ok: false, refused: 'no-word' });
    expect(await callTool('migration_observe', { ...seen, owner_said: 'ちらついてる' }, bench, BOTH)).toMatchObject({ ok: true });
    expect(theCase()!.entries.at(-1)).toMatchObject({ kind: 'sighting', appearance: 'flicker', said: 'ちらついてる', by: 'chat' });
  });

  it("passes the case's own refusals through: a finding with nothing unchecked is not kept", async () => {
    const { bench } = standIn();
    await callTool('migration_case_open', { symptom: 'warning-lamp', words: 'flickers' }, bench, BOTH);
    const sighting = await callTool('migration_observe', { item: 'B1.b0', subject: 'lamp', appearance: 'flicker', owner_said: 'it flickers' }, bench, BOTH);
    const evidence = [(sighting as unknown as { entry: string }).entry];
    const finding = { block: 'lamp:B1.b0', confidence: 'low', text: 'that lamp', evidence };
    expect(await callTool('migration_finding', { ...finding, unverified: [] }, bench, BOTH)).toMatchObject({ ok: false, refused: 'case-refused', why: 'no-unverified' });
    expect(await callTool('migration_finding', { ...finding, evidence: ['e99'], unverified: ['x'] }, bench, BOTH)).toMatchObject({ ok: false, refused: 'case-refused' });
    expect(await callTool('migration_finding', { ...finding, unverified: ['no-neighbour-checked'] }, bench, BOTH)).toMatchObject({ ok: true });
  });
});

describe('the VIN never leaves the tab', () => {
  it('is taken out of an answer wherever it sits', () => {
    expect(scrub({ a: `vin ${VIN7}`, b: [VIN7, 3], c: { d: `${VIN7}${VIN7}` } }, [VIN7])).toEqual({ a: 'vin [VIN]', b: ['[VIN]', 3], c: { d: '[VIN][VIN]' } });
    /* Too short to be a VIN field: not treated as one, or every "12" in an answer would go. */
    expect(scrub({ a: 'B1.b0 12' }, ['12'])).toEqual({ a: 'B1.b0 12' });
  });

  it('is not in any answer, even when a person typed it into the case', async () => {
    const { bench } = standIn();
    await callTool('migration_case_open', { symptom: 'restart', words: `car ${VIN7} resets` }, bench, BOTH);
    await callTool('migration_note', { text: `the VIN is ${VIN7}` }, bench, BOTH);
    const answers = [
      await callTool('migration_status', {}, bench, BOTH),
      await callTool('migration_case', {}, bench, BOTH),
      await callTool('migration_case', { id: 'list' }, bench, BOTH),
      await callTool('migration_read', { what: 'compare' }, bench, BOTH),
      await callTool('migration_read', { what: 'ident' }, bench, BOTH),
    ];
    for (const a of answers) {
      expect(a.ok).toBe(true);
      expect(JSON.stringify(a)).not.toContain(VIN7);
    }
  });

  it('offers no read of the VIN, the odometer or the EEPROM', async () => {
    const { bench, reached } = standIn();
    for (const what of ['vin', 'odometer', 'eeprom']) {
      expect(await callTool('migration_read', { what }, bench, BOTH)).toMatchObject({ ok: false, refused: 'bad-input' });
    }
    expect(reached).toEqual([]);
  });
});

describe('the hello, as the relay takes it (matrix-tsunagi bridge/src/catalog.ts)', () => {
  const hello = helloOf('123.abcdef0');
  const bytes = (v: unknown) => new TextEncoder().encode(JSON.stringify(v)).length;

  it('is proto 2, for the app the tool names start with', () => {
    expect(hello).toMatchObject({ type: 'hello', proto: 2, app: 'migration' });
    for (const t of hello.tools) expect(t.name.startsWith(`${HELLO_APP}_`), t.name).toBe(true);
  });

  it('lists every tool with a scope, and none named like the guide tool the relay answers itself', () => {
    expect(hello.tools.map((t) => t.name)).toEqual(TOOLS.map((t) => t.name));
    for (const t of hello.tools) expect(['read', 'control'], t.name).toContain(t.scope);
    expect(hello.tools.map((t) => t.name)).not.toContain(RELAY_GUIDE_TOOL);
  });

  it('carries the capabilities together with the tool that answers them', async () => {
    expect(hello.tools.map((t) => t.name)).toContain('migration_capabilities');
    const { bench } = standIn();
    expect(await callTool('migration_capabilities', {}, bench, READ)).toEqual({ ok: true, ...hello.capabilities });
  });

  it("stays inside the relay's sizes: tools 192 KB, the guide's index 16 KB, capabilities 48 KB", () => {
    expect(bytes(hello.tools)).toBeLessThan(192 * 1024);
    expect(bytes(hello.guide.index)).toBeLessThan(16 * 1024);
    expect(bytes(hello.capabilities)).toBeLessThan(48 * 1024);
    expect(hello.guide.version.length).toBeLessThanOrEqual(64);
  });
});

describe('an unknown tool', () => {
  it('is refused', async () => {
    const { bench } = standIn();
    expect(await callTool('migration_write_chip', {}, bench, BOTH)).toMatchObject({ ok: false, refused: 'unknown-tool' });
  });
});
