import { afterEach, describe, expect, it, vi } from 'vitest';
import { benchOf, verdictOf, type BenchSources } from '@/lib/assist/bench';
import { BridgeClient, BRIDGE_PROTOCOL, HELD_CLOSE_CODE, REPLACED_CLOSE_CODE, toSocketUrl, type BridgeStatus, type TicketAnswer } from '@/lib/assist/bridgeClient';
import { HELLO_APP, helloOf } from '@/lib/assist/hello';
import { callTool } from '@/lib/assist/tools';
import { assistCopyFor } from '@/lib/copy/assist';
import { TOOLS } from '@/lib/assist/tools';
import { readVins } from '@/lib/domain/vin';
import type { UseCases } from '@/lib/hooks/useCases';
import type { UseKombiLink } from '@/lib/hooks/useKombiLink';
import { presetImage } from '@/lib/link/mockLink';
import type { Reference } from '@/lib/kombi/checks';
import type { TestSession } from '@/lib/kombi/report';
import { TICKET_APP, mintTicket, onRequestPost, SOCKET_PATH } from '../functions/api/bridge/ticket';
import { onRequestGet } from '../functions/api/bridge/socket';

/**
 * The link between the assistant's tools and the outside: the glue to the screen's functions, the
 * socket, the ticket. What these hold:
 *
 *   - a tool reaches the cluster only through the functions the buttons call;
 *   - neither the VIN nor the odometer is in an answer, even where the tab has just read both;
 *   - no ticket, no socket - and someone who is not signed in asks for neither;
 *   - the socket is this origin's, whatever the answer names;
 *   - the server gives a ticket and a socket to an owner only.
 */

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

/* ------------------------------- the glue ------------------------------- */

const image = presetImage('late');
const chipVins = (() => {
  const v = readVins(image);
  return [v.coded?.text, v.ascii?.text].filter((x): x is string => !!x);
})();

function reference(): Reference {
  return { image, source: 'file', label: 'synthetic.bin', at: null };
}

function session(over: Partial<TestSession> = {}): TestSession {
  return {
    practice: true,
    startedAt: 1,
    endedAt: null,
    end: { kind: 'in-progress' },
    ident: { ok: true, value: { partNumber: '0000000', hardware: 1, codingIndex: 2, diagIndex: 3, busIndex: null, week: null, year: null, supplier: null, software: null, canIndex: null, changeIndex: null } },
    identReply: 'AA',
    variant: 'KOMBI46',
    benchConfirmed: false,
    reference: reference(),
    vin: null,
    odometer: null,
    faults: null,
    inputs: null,
    eeprom: null,
    items: [],
    probes: [],
    released: null,
    telegrams: [],
    ...over,
  };
}

/** A stand-in for the hooks that records what was asked of the cluster, by its screen name. */
function page(over: { session?: TestSession | null; running?: string | null; phase?: string } = {}) {
  const asked: string[] = [];
  let s: TestSession | null = over.session === undefined ? session() : over.session;
  const runs: Record<string, unknown> = {};
  const shown: string[] = [];
  const kombi = {
    phase: over.phase ?? 'connected',
    practice: true,
    driving: null,
    watching: null,
    peek: () => ({ session: s, running: over.running ?? null, runs, open: s !== null }),
    run: async (id: string) => {
      asked.push(`run:${id}`);
      if (!s) return;
      // What the screen's button does: reads the cluster, keeps the value in the session.
      if (id === 'vin') s = { ...s, vin: { ok: true, value: chipVins[0] } };
      if (id === 'odometer') s = { ...s, odometer: { ok: true, value: 123_456 } };
      if (id === 'faults') s = { ...s, faults: { bytes: '00FF' } };
      if (id === 'inputs') s = { ...s, inputs: [{ port: 2, value: 0x10 }] };
      runs[id] = { status: 'done' };
    },
    readAnalog: async () => (asked.push('readAnalog'), { id: 'p1', at: 1, kind: 'analog', ok: true, bytes: '0102' }),
    watch: async () => (asked.push('watch'), null),
    hold: async () => (asked.push('hold'), null),
    cycle: async () => (asked.push('cycle'), null),
    endWatch: () => void asked.push('endWatch'),
    endDrive: () => void asked.push('endDrive'),
    stop: async () => void asked.push('stop'),
  } as unknown as UseKombiLink;
  const opened: unknown[] = [];
  const cases = {
    list: [],
    peek: () => null,
    open: (m: unknown, ctx: unknown, by: unknown) => (opened.push({ m, ctx, by }), { ok: false, reason: 'closed' }),
    add: () => ({ ok: false, reason: 'closed' }),
    addProbe: () => ({ ok: false, reason: 'closed' }),
  } as unknown as UseCases;
  const now = (): BenchSources => ({
    mode: 'test',
    step: 'checks',
    kombi,
    cases,
    practiceIntent: true,
    images: [image],
    show: (tab) => (shown.push(tab), true),
  });
  return { bench: benchOf(now), asked, opened, shown };
}

describe('the glue: a tool does what a button does', () => {
  it('reports the tab as the hooks have it, and ON THE BENCH only as the session holds it', () => {
    const { bench } = page({ session: session({ benchConfirmed: false }) });
    expect(bench.status()).toMatchObject({ mode: 'test', tab: 'checks', sessionOpen: true, variant: 'KOMBI46', benchConfirmed: false, practice: true });
    expect(page({ session: session({ benchConfirmed: true }) }).bench.status().benchConfirmed).toBe(true);
    // No session: nothing is open and nothing is confirmed, whatever was confirmed before.
    expect(page({ session: null, phase: 'disconnected' }).bench.status()).toMatchObject({ sessionOpen: false, benchConfirmed: false, variant: null });
  });

  it('reads through the checks the screen runs', async () => {
    const { bench, asked } = page();
    expect(await bench.read('ident')).toMatchObject({ variant: 'KOMBI46', ident: { diagIndex: 3 } });
    expect(asked).toEqual([]); // read at CONNECT; nothing is sent
    expect(await bench.read('faults')).toMatchObject({ faults: { bytes: '00FF' }, run: { status: 'done' } });
    expect(await bench.read('inputs')).toMatchObject({ inputs: [{ port: 2, value: 0x10 }] });
    expect(await bench.read('analog')).toMatchObject({ probe: { kind: 'analog', bytes: '0102' } });
    expect(asked).toEqual(['run:faults', 'run:inputs', 'readAnalog']);
  });

  it('says the line is held rather than answer with what was read before', async () => {
    const { bench, asked } = page({ running: 'hold' });
    expect(await bench.read('faults')).toMatchObject({ busy: true });
    expect(await bench.read('compare')).toMatchObject({ busy: true });
    expect(asked).toEqual([]);
  });

  it('compares with EQUAL or DIFFERENT, and puts neither value in the answer', async () => {
    const { bench, asked } = page();
    const answer = await bench.read('compare');
    expect(asked).toEqual(['run:vin', 'run:odometer']);
    // The cluster reported the chip's coded VIN; the ASCII field is its own comparison.
    expect(answer).toMatchObject({ compared: { vin: { coded: 'EQUAL' }, odometer: 'DIFFERENT' }, against: 'file' });
    expect(['EQUAL', 'DIFFERENT', 'NOT-COMPARED']).toContain((answer as { compared: { vin: { ascii: string } } }).compared.vin.ascii);
    const text = JSON.stringify(answer);
    for (const vin of chipVins) expect(text).not.toContain(vin);
    expect(text).not.toContain('123456');
    expect(text).not.toMatch(/"(cluster|chip)"/);
  });

  it('has nothing to compare without a chip image, and asks the cluster nothing', async () => {
    const { bench, asked } = page({ session: session({ reference: null }) });
    expect(await bench.read('compare')).toMatchObject({ compared: null });
    expect(asked).toEqual([]);
  });

  it('knows every VIN the tab holds, so a note cannot carry one out', async () => {
    const { bench } = page();
    expect(chipVins.length).toBeGreaterThan(0);
    for (const vin of chipVins) expect(bench.secrets()).toContain(vin);
    await bench.read('compare');
    // Through the one entry: a tool that echoed the VIN would have it taken out.
    const echoed = await callTool('migration_status', {}, { ...bench, status: () => ({ ...bench.status(), tab: `seen ${chipVins[0]}` }) }, ['read']);
    expect(JSON.stringify(echoed)).not.toContain(chipVins[0]);
    expect(JSON.stringify(echoed)).toContain('[VIN]');
  });

  it('stops by the screen\u2019s STOP, and opens a case as the screen does', async () => {
    const { bench, asked, opened, shown } = page();
    await bench.stop();
    expect(asked).toEqual(['endWatch', 'endDrive', 'stop']);
    bench.cases.open({ symptom: 'warning-lamp', where: 'bench', words: 'it flickers', subject: null }, 'chat');
    expect(opened).toEqual([{ m: { symptom: 'warning-lamp', where: 'bench', words: 'it flickers', subject: null }, ctx: { practice: true, variant: 'KOMBI46' }, by: 'chat' }]);
    expect(bench.show('case')).toBe(true);
    expect(shown).toEqual(['case']);
    // The screen that did not move says so, rather than answer ok.
    expect(await callTool('migration_display', { tab: 'case' }, { ...bench, show: () => false }, ['read', 'control'])).toMatchObject({ ok: false, refused: 'not-shown' });
  });

  it('reads a comparison as one word', () => {
    const f = (result: 'equal' | 'different' | 'not-compared') => ({ field: 'vin-coded' as const, cluster: 'x', chip: 'y', at: null, result, why: null });
    expect(verdictOf(null)).toBe('NOT-COMPARED');
    expect(verdictOf(undefined)).toBe('NOT-COMPARED');
    expect(verdictOf(f('equal'))).toBe('EQUAL');
    expect(verdictOf(f('different'))).toBe('DIFFERENT');
    expect(verdictOf(f('not-compared'))).toBe('NOT-COMPARED');
  });
});

/* ------------------------------ the socket ------------------------------ */

class FakeSocket {
  static made: FakeSocket[] = [];
  sent: string[] = [];
  closed: { code?: number; reason?: string } | null = null;
  onopen: (() => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onclose: ((ev: { code: number; reason: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(
    readonly url: string,
    readonly protocols: string[],
  ) {
    FakeSocket.made.push(this);
  }
  send(data: string) {
    this.sent.push(data);
  }
  close(code?: number, reason?: string) {
    this.closed = { code, reason };
  }
}

const TICKET: TicketAnswer = { ok: true, ticket: 'v1.payload.sig', url: '/api/bridge/socket' };
const flush = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

function client(over: { ticket?: () => Promise<TicketAnswer>; answer?: (tool: string, args: unknown) => Promise<unknown> } = {}) {
  FakeSocket.made = [];
  const seen: BridgeStatus[] = [];
  const ticket = vi.fn(over.ticket ?? (async () => TICKET));
  const c = new BridgeClient({
    ticket,
    answer: over.answer ?? (async () => ({ ok: true })),
    hello: () => ({ ...helloOf('1.abc'), variant: 'preview', device: 'PC' }),
    deviceId: () => 'device-id-0123456789ab',
    onStatus: (s) => seen.push(s),
    base: 'https://app.example/',
    WebSocket: FakeSocket as unknown as typeof WebSocket,
    net: { online: () => true, subscribe: () => () => {} },
    now: () => 42,
  });
  return { c, seen, ticket, last: () => seen[seen.length - 1] };
}

describe('the socket: opened only with a ticket, only on this origin', () => {
  it('opens the socket the ticket names, with the ticket as a subprotocol and never in the address', async () => {
    const { c, last } = client();
    c.start();
    await flush();
    expect(FakeSocket.made).toHaveLength(1);
    const ws = FakeSocket.made[0];
    expect(ws.url).toBe('wss://app.example/api/bridge/socket?did=device-id-0123456789ab');
    expect(ws.protocols).toEqual([BRIDGE_PROTOCOL, 't.v1.payload.sig']);
    expect(ws.url).not.toContain('v1.payload');
    ws.onopen?.();
    expect(last().state).toBe('live');
    const hello = JSON.parse(ws.sent[0]);
    expect(hello).toMatchObject({ type: 'hello', proto: 2, app: HELLO_APP, build: '1.abc', variant: 'preview', device: 'PC' });
    expect(hello.tools.map((t: { name: string }) => t.name)).toEqual(TOOLS.map((t) => t.name));
    c.stop();
    expect(ws.closed?.code).toBe(1000);
    expect(last().state).toBe('off');
  });

  it('opens nothing without a ticket: signed out, the notice unanswered, or no relay', async () => {
    vi.useFakeTimers();
    for (const why of ['signed-out', 'notice', 'gate-unknown', 'ticket-refused'] as const) {
      const { c, last } = client({ ticket: async () => ({ ok: false, why }) });
      c.start();
      await flush();
      expect(FakeSocket.made, why).toHaveLength(0);
      expect(last(), why).toMatchObject({ state: 'retrying', why });
      c.stop();
    }
    const { c, last, ticket } = client({ ticket: async () => ({ ok: false, why: 'no-relay' }) });
    c.start();
    await flush();
    expect(FakeSocket.made).toHaveLength(0);
    expect(last()).toMatchObject({ state: 'stopped', why: 'no-relay' });
    // Stopped is stopped: it does not ask again on its own.
    await vi.advanceTimersByTimeAsync(120_000);
    expect(ticket).toHaveBeenCalledTimes(1);
  });

  it('does not follow an answer that names another host', async () => {
    expect(() => toSocketUrl('wss://elsewhere.example/tab', 'https://app.example/')).toThrow();
    expect(() => toSocketUrl('//elsewhere.example/tab', 'https://app.example/')).toThrow();
    expect(toSocketUrl('/api/bridge/socket', 'http://localhost:5050/x')).toBe('ws://localhost:5050/api/bridge/socket');
    vi.useFakeTimers();
    const { c, last } = client({ ticket: async () => ({ ok: true, ticket: 't', url: 'wss://elsewhere.example/tab' }) });
    c.start();
    await flush();
    expect(FakeSocket.made).toHaveLength(0);
    expect(last()).toMatchObject({ state: 'retrying', why: 'socket' });
    c.stop();
  });

  it('answers each call through the one entry, and says what it did', async () => {
    const calls: [string, unknown][] = [];
    const { c, last } = client({
      answer: async (tool, args) => {
        calls.push([tool, args]);
        if (tool === 'migration_drive') return { ok: false, refused: 'bench-not-confirmed', why: 'x' };
        if (tool === 'boom') throw new Error('it broke');
        return { ok: true, n: 1 };
      },
    });
    c.start();
    await flush();
    const ws = FakeSocket.made[0];
    ws.onopen?.();
    ws.onmessage?.({ data: JSON.stringify({ type: 'call', id: 'a', tool: 'migration_status', args: { x: 1 } }) });
    await flush();
    expect(calls).toEqual([['migration_status', { x: 1 }]]);
    expect(JSON.parse(ws.sent[1])).toEqual({ type: 'result', id: 'a', ok: true, result: { ok: true, n: 1 } });
    expect(last()).toMatchObject({ calls: 1, last: { tool: 'migration_status', ok: true, at: 42 } });

    // A refusal by the tab's rules is an answer the assistant reads - and the screen says it refused.
    ws.onmessage?.({ data: JSON.stringify({ type: 'call', id: 'b', tool: 'migration_drive', args: {} }) });
    await flush();
    expect(JSON.parse(ws.sent[2])).toMatchObject({ id: 'b', ok: true, result: { ok: false, refused: 'bench-not-confirmed' } });
    expect(last().last).toMatchObject({ tool: 'migration_drive', ok: false });

    ws.onmessage?.({ data: JSON.stringify({ type: 'call', id: 'c', tool: 'boom' }) });
    await flush();
    expect(JSON.parse(ws.sent[3])).toEqual({ type: 'result', id: 'c', ok: false, error: 'it broke' });

    // Not a call: ignored, not answered.
    ws.onmessage?.({ data: JSON.stringify({ type: 'call', tool: 'migration_status' }) });
    ws.onmessage?.({ data: 'not json' });
    await flush();
    expect(ws.sent).toHaveLength(4);
    c.stop();
  });

  it('waits when another device has the assistant, and takes it only when the owner says', async () => {
    vi.useFakeTimers();
    const { c, last, ticket } = client();
    c.start();
    await flush();
    FakeSocket.made[0].onclose?.({ code: HELD_CLOSE_CODE, reason: 'held:laptop' });
    expect(last()).toMatchObject({ state: 'held', why: 'held', holder: 'laptop' });
    c.takeover();
    await flush();
    expect(FakeSocket.made).toHaveLength(2);
    expect(FakeSocket.made[1].url).toContain('takeover=1');
    // Another tab of this device: it does not ask again on its own, or the two would trade it.
    FakeSocket.made[1].onclose?.({ code: REPLACED_CLOSE_CODE, reason: '' });
    expect(last()).toMatchObject({ state: 'held', why: 'held-same-device' });
    await vi.advanceTimersByTimeAsync(300_000);
    expect(ticket).toHaveBeenCalledTimes(2);
    c.stop();
  });

  it('keeps what the relay said about the hello', async () => {
    const { c, last } = client();
    c.start();
    await flush();
    const ws = FakeSocket.made[0];
    ws.onopen?.();
    ws.onmessage?.({ data: JSON.stringify({ type: 'hello_refused', reason: 'too large' }) });
    expect(last().catalog).toEqual({ accepted: false, reason: 'too large' });
    ws.onmessage?.({ data: JSON.stringify({ type: 'hello_accepted', hash: 'h1' }) });
    expect(last().catalog).toEqual({ accepted: true, hash: 'h1' });
    c.stop();
  });
});

/* ------------------------------ the ticket ------------------------------ */

function asPreview(): void {
  vi.stubGlobal('document', {
    querySelector: (sel: string) => (sel === 'meta[name="app-variant"]' ? { getAttribute: () => 'preview' } : null),
  });
}

function memoryStorage(initial: Record<string, string> = {}) {
  const m = new Map<string, string>(Object.entries(initial));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, String(v)), removeItem: (k: string) => void m.delete(k) };
}

const ANSWERED = { 'preview-notice:v3': '2026-12-21T00:00:00.000Z', 'disclaimer:v1': '2026-12-21T00:00:00.000Z' };

async function ask(gate: 'active' | 'expired' | 'unknown', storage: Record<string, string>, api: () => Response) {
  asPreview();
  vi.stubGlobal('localStorage', memoryStorage(storage));
  const fetchSpy = vi.fn(async (url: string) =>
    String(url).startsWith('/_gate/status') ? Response.json(gate === 'active' ? { state: gate, account_label: 'a' } : { state: gate }) : api(),
  );
  vi.stubGlobal('fetch', fetchSpy);
  vi.resetModules();
  const { askTicket } = await import('@/lib/assist/ticket');
  const answer = await askTicket();
  return { answer, asked: fetchSpy.mock.calls.map((c) => String(c[0])).filter((u) => !u.startsWith('/_gate/status')) };
}

describe('the ticket: asked for by a signed-in owner and nobody else', () => {
  const ok = () => Response.json({ ticket: 'v1.a.b', url: '/api/bridge/socket', ttl: 60 });

  it('makes no request before the notice is answered, or without a sign-in', async () => {
    expect(await ask('active', {}, ok)).toEqual({ answer: { ok: false, why: 'notice' }, asked: [] });
    expect(await ask('expired', ANSWERED, ok)).toEqual({ answer: { ok: false, why: 'signed-out' }, asked: [] });
    expect(await ask('unknown', ANSWERED, ok)).toEqual({ answer: { ok: false, why: 'gate-unknown' }, asked: [] });
  });

  it('asks once signed in, and reads the answer', async () => {
    expect(await ask('active', ANSWERED, ok)).toEqual({ answer: { ok: true, ticket: 'v1.a.b', url: '/api/bridge/socket' }, asked: ['/api/bridge/ticket'] });
    expect((await ask('active', ANSWERED, () => Response.json({ error: 'bridge_unavailable' }, { status: 503 }))).answer).toEqual({ ok: false, why: 'no-relay' });
    expect((await ask('active', ANSWERED, () => Response.json({ error: 'unauthorized' }, { status: 401 }))).answer).toEqual({ ok: false, why: 'signed-out' });
    expect((await ask('active', ANSWERED, () => Response.json({}, { status: 500 }))).answer).toEqual({ ok: false, why: 'ticket-refused' });
    expect((await ask('active', ANSWERED, () => Response.json({ ticket: 'x' }))).answer).toEqual({ ok: false, why: 'ticket-refused' });
  });
});

describe('the server: a ticket and a socket for an owner only', () => {
  const SECRET = 'k'.repeat(40);
  const OWNER = { owner: { id: 'acct-0001', label: 'a' } };
  const env = { BRIDGE_TICKET_SECRET: SECRET, BRIDGE_TAB_URL: 'wss://relay.example/tab', M_MAINSTAY: 'm3' };
  const b64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

  it('mints the relay\u2019s format, for this app, signed with this app\u2019s key', async () => {
    const ticket = await mintTicket(SECRET, 'acct-0001', 1_000, 'm3');
    const [v, payload, sig] = ticket.split('.');
    expect(v).toBe('v1');
    const body = JSON.parse(new TextDecoder().decode(b64(payload)));
    expect(body).toMatchObject({ o: 'acct-0001', a: TICKET_APP, s: 'm3', e: 1_060 });
    expect(TICKET_APP).toBe(HELLO_APP);
    expect(typeof body.n).toBe('string');
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
    expect(await crypto.subtle.verify('HMAC', key, b64(sig), new TextEncoder().encode(`v1.${payload}`))).toBe(true);
    // A Mainstay that is not a slug is left out rather than signed.
    const odd = JSON.parse(new TextDecoder().decode(b64((await mintTicket(SECRET, 'acct-0001', 1_000, 'Not A Slug')).split('.')[1])));
    expect('s' in odd).toBe(false);
  });

  it('gives nobody a ticket without an owner, and says when no relay is configured', async () => {
    expect((await onRequestPost({ env, data: {} })).status).toBe(401);
    const res = await onRequestPost({ env, data: OWNER });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ticket: string; url: string };
    expect(body.url).toBe(SOCKET_PATH);
    expect(body.ticket.startsWith('v1.')).toBe(true);
    for (const broken of [{ ...env, BRIDGE_TICKET_SECRET: undefined }, { ...env, BRIDGE_TICKET_SECRET: 'short' }, { ...env, BRIDGE_TAB_URL: undefined }]) {
      const r = await onRequestPost({ env: broken, data: OWNER });
      expect(r.status).toBe(503);
      expect(await r.json()).toEqual({ error: 'bridge_unavailable' });
    }
  });

  it('passes the socket on for an owner only, without the owner\u2019s cookie', async () => {
    const upgrade = (headers: Record<string, string> = {}) =>
      new Request('https://app.example/api/bridge/socket?did=abc&takeover=1', { headers: { upgrade: 'websocket', cookie: '__Host-owner=secret', 'sec-websocket-protocol': 'works-bridge.v1, t.v1.a.b', origin: 'https://app.example', ...headers } });
    const fetchSpy = vi.fn(async (_url: string, _init?: { headers: Headers }) => new Response('relay'));
    vi.stubGlobal('fetch', fetchSpy);

    expect((await onRequestGet({ request: upgrade(), env, data: {} })).status).toBe(401);
    expect((await onRequestGet({ request: new Request('https://app.example/api/bridge/socket'), env, data: OWNER })).status).toBe(426);
    expect((await onRequestGet({ request: upgrade(), env: {}, data: OWNER })).status).toBe(503);
    expect(fetchSpy).not.toHaveBeenCalled();

    await onRequestGet({ request: upgrade(), env, data: OWNER });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0];
    expect(url).toBe('https://relay.example/tab?did=abc&takeover=1');
    expect(init?.headers.get('cookie')).toBeNull();
    expect(init?.headers.get('sec-websocket-protocol')).toBe('works-bridge.v1, t.v1.a.b');
    expect(init?.headers.get('origin')).toBe('https://app.example');
  });
});

/* ------------------------------- the words ------------------------------- */

describe('the words: every tool has a line, in both languages', () => {
  it('says what the assistant did for each tool, and the five items of the notice', () => {
    for (const lang of ['ja', 'en'] as const) {
      const c = assistCopyFor(lang);
      expect(Object.keys(c.what).sort(), lang).toEqual(TOOLS.map((t) => t.name).sort());
      expect(c.consent.items, lang).toHaveLength(5);
      const said = c.consent.items.map((i) => i.body).join(' ');
      // What the notice promises is what tools.ts holds: no VIN, and the three things only a person does.
      expect(said).toContain('VIN');
      expect(said).toContain('ON THE BENCH');
      expect(said).toContain('EEPROM');
    }
  });
});
