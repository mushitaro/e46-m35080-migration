import { describe, it, expect, vi, afterEach } from 'vitest';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { PreviewNotice, usePreviewNoticeOpen } from '@/components/PreviewNotice';
import { ACW_COPY } from '@/lib/copy/acwCopy';
import { NOTICE_TITLE, acwSentences, meshUrl, syncCopy } from '@/lib/copy/sync';
import { readVariant } from '@/lib/domain/variant';
import { getLang, setLangForTest } from '@/lib/i18n';
import { gunzipB64 } from '@/lib/sync/owner-sync';
import { onRequest } from '../functions/_middleware';
import type { GateContext, GateEnv } from '../functions/_owner-gate/gate';
import type { DeviceRecord } from '@/lib/domain/records';
import type { LinkFailure } from '@/lib/sync/errorRecords';

/**
 * The ACW build's first-run dialog - the disclaimer and the notice - and the gate behind it, from the
 * side that decides whether anything leaves the device.
 *
 * Nothing is sent before the dialog is answered, and nothing without a sign-in: the build is open to
 * everyone. A build that is not the preview shows nothing new. Same pattern as test/sync.test.ts: Node has no `document`,
 * which is a build with no app-variant tag, and a stubbed one carrying `preview` is the preview.
 *
 * A confirmation holds in memory for the page load, so each case loads the sync modules afresh -
 * a fresh load is also how "the next page load" is asked.
 */

const ID = '11111111-2222-4333-8444-555555555555';

function record(): DeviceRecord {
  const bytes = new Uint8Array(1024);
  for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 7 + 3) & 0xff;
  return {
    id: ID,
    createdAt: 1_790_000_000_000,
    kind: 'backup',
    bytes,
    hash: createHash('sha256').update(bytes).digest('hex'),
    vin: 'AB12345',
    km: 155_940,
    practice: false,
  };
}

const failure = (): LinkFailure => ({
  phase: 'reading',
  error: 'no answer',
  errorKind: 'transport',
  practice: false,
  image: null,
  status: null,
  firmware: null,
  progress: null,
});

async function fresh() {
  vi.resetModules();
  return {
    notice: await import('@/lib/sync/previewNotice'),
    cloud: await import('@/lib/sync/cloud'),
    errors: await import('@/lib/sync/errorRecords'),
    refdata: await import('@/lib/refdata/load'),
  };
}

/** The preview build: the tag brand-preview stamps, and nothing else. */
function asPreview(): void {
  vi.stubGlobal('document', {
    querySelector: (sel: string) => (sel === 'meta[name="app-variant"]' ? { getAttribute: () => 'preview' } : null),
  });
}

function memoryStorage(initial: Record<string, string> = {}) {
  const m = new Map<string, string>(Object.entries(initial));
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, String(v)),
    removeItem: (k: string) => void m.delete(k),
  };
}

/** This device was signed in once: the account the canonical outbox stamps a waiting record with. */
const SIGNED_IN_BEFORE = { 'owner-sync:account': 'acct-1' };
/** The dialog answered on this browser, for good. */
const ANSWERED = { 'preview-notice:v3': '2026-12-02T00:00:00.000Z', 'disclaimer:v1': '2026-12-02T00:00:00.000Z' };

const refuse = () => {
  throw new Error('storage denied');
};

/**
 * The network and the outbox, both watched. The outbox cannot open here, as in a locked-down browser.
 * `state` is what the gate answers; `active` is an owner signed in.
 */
function watch(state: 'active' | 'expired' | 'unknown' = 'active') {
  const fetchSpy = vi.fn(async (url: string) => {
    const gate = state === 'active' ? { state, account_label: 'acct-1' } : { state };
    const body = url.startsWith('/_gate/status') ? gate : { id: ID, storedBytes: 1024 };
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  });
  vi.stubGlobal('fetch', fetchSpy);
  const open = vi.fn(() => {
    const req: { onerror?: () => void; error: Error } = { error: new Error('no IndexedDB here') };
    queueMicrotask(() => req.onerror?.());
    return req;
  });
  vi.stubGlobal('indexedDB', { open });
  /** Every request but the question to the gate. */
  const sent = () => fetchSpy.mock.calls.map((c) => String(c[0])).filter((u) => !u.startsWith('/_gate/status'));
  return { fetchSpy, open, sent };
}

function decode(html: string): string {
  return html
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, '&');
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('first-run dialog - a build that is not the preview shows nothing new', () => {
  it('is never required outside the preview, whatever the browser has stored', async () => {
    const { notice } = await fresh();
    for (const acknowledged of [false, true]) {
      expect(notice.noticeRequired('production', acknowledged)).toBe(false);
      expect(notice.noticeRequired('staging', acknowledged)).toBe(false);
    }
    // No document: a build with no tag. No localStorage: nothing ever confirmed. Still nothing.
    expect(readVariant()).toBe('production');
    expect(notice.noticeRequired(readVariant(), notice.noticeAcknowledged())).toBe(false);
  });

  it('puts no notice in the exported page', () => {
    /* The static export is the prerender, and the prerender answers from the server snapshots:
       'production', nothing to ask. What a release ships has no dialog in it. */
    const Page = () => createElement(PreviewNotice, { open: usePreviewNoticeOpen() });
    expect(renderToStaticMarkup(createElement(Page))).toBe('');
    expect(renderToStaticMarkup(createElement(PreviewNotice, { open: false }))).toBe('');
  });
});

describe('first-run dialog - nothing is sent before it is answered', () => {
  it('is asked for, and until then no call makes a request; a signed-in device keeps its error record', async () => {
    asPreview();
    vi.stubGlobal('localStorage', memoryStorage(SIGNED_IN_BEFORE));
    const { fetchSpy, open } = watch();
    const { notice, cloud, errors, refdata } = await fresh();

    expect(cloud.canSync()).toBe(true); // this is the preview
    expect(notice.noticeAcknowledged()).toBe(false);
    expect(notice.noticeRequired('preview', notice.noticeAcknowledged())).toBe(true);
    expect(notice.syncAllowed()).toBe(false);

    const results = await Promise.all([
      cloud.sendRecord(record()),
      cloud.listCloudRecords(),
      cloud.fetchCloudRecord(ID),
      cloud.deleteCloudRecord(ID),
      cloud.listDiagnostics(),
      cloud.deleteDiagnostic(ID),
    ]);
    expect(await errors.flushErrorRecords()).toBe(0);
    expect(await refdata.loadRefData('kombi-coding')).toMatchObject({ ok: false });
    errors.reportLinkFailure(failure());
    // Into the outbox, as without a connection...
    await vi.waitFor(() => expect(open).toHaveBeenCalledWith('m35080-outbox', 1));

    // ...and nothing anywhere else: not SYNC, not the lists, not /_gate/status, not the record.
    expect(fetchSpy).not.toHaveBeenCalled();
    for (const r of results) expect('result' in r ? r.result.status : r.status).toBe(0);
  });

  it('sends once answered and signed in, and the next page load remembers both halves', async () => {
    asPreview();
    const storage = memoryStorage();
    vi.stubGlobal('localStorage', storage);
    const { fetchSpy } = watch();
    const { notice, cloud, errors } = await fresh();

    notice.acknowledgeNotice(true, Date.UTC(2026, 11, 2));
    expect(storage.getItem('preview-notice:v3')).toBe('2026-12-02T00:00:00.000Z');
    expect(storage.getItem('disclaimer:v1')).toBe('2026-12-02T00:00:00.000Z');
    expect(notice.noticeRequired('preview', notice.noticeAcknowledged())).toBe(false);
    expect(notice.syncAllowed()).toBe(true);

    const sent = await cloud.sendRecord(record());
    expect(sent.ok).toBe(true);
    expect(fetchSpy).toHaveBeenCalledWith('/api/sessions', expect.objectContaining({ method: 'POST' }));

    errors.reportLinkFailure(failure());
    await vi.waitFor(() =>
      expect(fetchSpy).toHaveBeenCalledWith('/api/diagnostics', expect.objectContaining({ method: 'POST' })),
    );

    const next = await fresh();
    expect(next.notice.noticeAcknowledged()).toBe(true);
  });

  it('keeps the disclaimer only when asked to, so without the box the dialog comes back', async () => {
    asPreview();
    const storage = memoryStorage();
    vi.stubGlobal('localStorage', storage);
    const { notice } = await fresh();
    notice.acknowledgeNotice(false);
    expect(notice.noticeAcknowledged()).toBe(true);
    expect(storage.getItem('preview-notice:v3')).not.toBeNull();
    expect(storage.getItem('disclaimer:v1')).toBeNull();
    expect((await fresh()).notice.noticeAcknowledged()).toBe(false);
  });

  it('asks again whoever confirmed the notice before the build opened, or before ASSISTANT', async () => {
    asPreview();
    for (const old of ['preview-notice:v1', 'preview-notice:v2']) {
      vi.stubGlobal('localStorage', memoryStorage({ [old]: '2026-09-24T00:00:00.000Z', 'disclaimer:v1': 'x' }));
      expect((await fresh()).notice.noticeAcknowledged(), old).toBe(false);
    }
    vi.stubGlobal('localStorage', memoryStorage(ANSWERED));
    expect((await fresh()).notice.noticeAcknowledged()).toBe(true);
  });

  it('is asked for when the storage cannot be read, and an answer still opens this page', async () => {
    asPreview();
    vi.stubGlobal('localStorage', { getItem: refuse, setItem: refuse, removeItem: refuse });
    const { fetchSpy, sent } = watch();
    const { notice, cloud } = await fresh();

    expect(notice.noticeAcknowledged()).toBe(false);
    expect(notice.noticeRequired('preview', notice.noticeAcknowledged())).toBe(true);
    await cloud.sendRecord(record());
    expect(fetchSpy).not.toHaveBeenCalled();

    expect(() => notice.acknowledgeNotice(true)).not.toThrow();
    expect(notice.noticeAcknowledged()).toBe(true);
    await cloud.sendRecord(record());
    expect(sent()).toEqual(['/api/sessions']);

    // Not kept, so the next page load asks again.
    const next = await fresh();
    expect(next.notice.noticeAcknowledged()).toBe(false);
  });
});

describe('nothing is sent without a sign-in', () => {
  /** Everything the page asks for, in the order a run through PRACTICE and RECORDS reaches it. */
  async function everything() {
    const m = await fresh();
    const coding = await m.refdata.loadRefData('kombi-coding', { local: false });
    const names = await m.refdata.loadRefData('kombi-names', { local: false });
    m.errors.reportLinkFailure(failure());
    await new Promise((r) => setTimeout(r, 20)); // it is fire-and-forget
    return {
      coding,
      names,
      list: await m.cloud.listCloudRecords(),
      diagnostics: await m.cloud.listDiagnostics(),
      sent: await m.cloud.sendRecord(record()),
      fetched: await m.cloud.fetchCloudRecord(ID),
      deleted: await m.cloud.deleteCloudRecord(ID),
      deletedDiagnostic: await m.cloud.deleteDiagnostic(ID),
      flushed: await m.errors.flushErrorRecords(),
    };
  }

  it('makes no /api/ request at all, asks only the gate, keeps nothing, and says a sign-in is what it takes', async () => {
    asPreview();
    vi.stubGlobal('localStorage', memoryStorage(ANSWERED));
    const { fetchSpy, open, sent } = watch('expired');
    const r = await everything();
    expect(sent()).toEqual([]);
    expect(fetchSpy).toHaveBeenCalled(); // the question to the gate
    expect(r.sent).toMatchObject({ ok: false, expired: true, refused: 'signed-out' });
    expect(r.list).toMatchObject({ ok: false, expired: true });
    expect(r.coding).toEqual({ ok: false, reason: 'unauthorized' });
    expect(r.names).toEqual({ ok: false, reason: 'unauthorized' });
    // Nobody ever signed in here: nothing is left waiting for whoever signs in first.
    expect(open).not.toHaveBeenCalled();
  });

  it('keeps a lapsed owner\u2019s error record for them, still sending nothing', async () => {
    asPreview();
    vi.stubGlobal('localStorage', memoryStorage({ ...ANSWERED, ...SIGNED_IN_BEFORE }));
    const { open, sent } = watch('expired');
    await everything();
    expect(sent()).toEqual([]);
    expect(open).toHaveBeenCalledWith('m35080-outbox', 1);
  });

  it('sends nothing while the gate cannot say who is asking, and tells nobody they are signed out', async () => {
    asPreview();
    vi.stubGlobal('localStorage', memoryStorage({ ...ANSWERED, ...SIGNED_IN_BEFORE }));
    const { sent } = watch('unknown');
    const r = await everything();
    expect(sent()).toEqual([]);
    expect(r.sent).toMatchObject({ ok: false, expired: false, refused: 'unknown' });
    expect(r.coding).toEqual({ ok: false, reason: 'unreachable' });
  });

  it('signed in, the same run sends', async () => {
    asPreview();
    vi.stubGlobal('localStorage', memoryStorage({ ...ANSWERED, ...SIGNED_IN_BEFORE }));
    const { sent } = watch('active');
    const r = await everything();
    expect(r.sent.ok).toBe(true);
    expect(sent()).toEqual(expect.arrayContaining(['/api/ref/kombi-coding', '/api/ref/kombi-names', '/api/diagnostics', '/api/sessions']));
  });

  it('has one way out: only ownerApi.ts calls the API, and the reference data asks the same gate', () => {
    const web = join(__dirname, '..');
    const files = ['app', 'components', 'lib'].flatMap((dir) =>
      readdirSync(join(web, dir), { recursive: true, encoding: 'utf8' })
        .filter((f) => /\.tsx?$/.test(f))
        .map((f) => ({ name: `${dir}/${f.replaceAll('\\', '/')}`, text: readFileSync(join(web, dir, f), 'utf8') })),
    );
    const importsApi = files.filter((f) => /import\s*\{[^}]*\bapi\b[^}]*\}\s*from\s*'[^']*owner-sync'/.test(f.text));
    expect(importsApi.map((f) => f.name)).toEqual(['lib/sync/ownerApi.ts']);
    // A path to the API written in code is handed to ownerApi, or it is a second way out.
    const calls: string[] = [];
    for (const f of files.filter((x) => x.name !== 'lib/sync/owner-sync.ts')) {
      for (const line of f.text.split('\n')) {
        if (/^\s*(\*|\/\/|\/\*)/.test(line) || !/['"`]\/api\//.test(line)) continue;
        calls.push(f.name);
        if (f.name !== 'lib/refdata/load.ts') expect(line, f.name).toMatch(/\bownerApi(<[^(]*>)?\(/);
      }
      // Nor does anything else reach the network: the gate's question is owner-sync's.
      if (!['lib/refdata/load.ts', 'lib/sync/owner-sync.ts'].includes(f.name)) {
        expect(f.text, f.name).not.toMatch(/\bfetch\(|sendBeacon|XMLHttpRequest|EventSource/);
      }
    }
    expect(new Set(calls)).toEqual(new Set(['lib/refdata/load.ts', 'lib/sync/cloud.ts', 'lib/sync/errorRecords.ts', 'lib/assist/ticket.ts']));
    /* One socket, in one file: ASSISTANT's (lib/assist/bridgeClient.ts). It is opened only with a
       ticket, the ticket is asked for through ownerApi (above), and the address is the one the
       ticket's answer names, on this origin - the file writes no address of its own. */
    const sockets = files.filter((f) => /\bWebSocket\b/.test(f.text.replace(/^\s*(\*|\/\/|\/\*).*$/gm, '')));
    expect(sockets.map((f) => f.name)).toEqual(['lib/assist/bridgeClient.ts']);
    const client = sockets[0].text.replace(/^\s*(\*|\/\/|\/\*).*$/gm, '');
    expect(client).not.toMatch(/['"`](\/api\/|wss?:\/\/|https?:\/\/(?!localhost\/))/);
    expect(client).toContain('u.origin !== here.origin');
    expect(client.indexOf('await this.o.ticket()')).toBeGreaterThan(0);
    expect(client.indexOf('await this.o.ticket()')).toBeLessThan(client.indexOf('new WS('));
    const load = files.find((f) => f.name === 'lib/refdata/load.ts')!.text;
    expect(load.indexOf('sendGate)()')).toBeGreaterThan(0);
    expect(load.indexOf('sendGate)()')).toBeLessThan(load.indexOf('`/api/ref/'));
  });

  it('is deployed open, and the dialog does not depend on a sign-in', () => {
    const config = readFileSync(join(__dirname, '..', 'wrangler.jsonc'), 'utf8');
    expect(config).toMatch(/^\s*"GATE_MODE"\s*:\s*"open"/m);
    for (const f of ['lib/sync/previewNotice.ts', 'components/PreviewNotice.tsx']) {
      expect(readFileSync(join(__dirname, '..', f), 'utf8'), f).not.toMatch(/gateStatus|sendGate/);
    }
  });
});

describe('the gate, as this app builds it', () => {
  /** One request through every handler in functions/_middleware.ts; the last `next` is the answer behind it. */
  async function through(path: string, env: GateEnv, cookie?: string): Promise<number> {
    vi.stubGlobal('caches', { default: { match: async () => undefined, put: async () => {} } });
    const request = new Request(`http://localhost:5050${path}`, cookie ? { headers: { cookie } } : {});
    const data: Record<string, unknown> = {};
    const run = async (i: number): Promise<Response> =>
      i === onRequest.length
        ? new Response('what is behind it', { status: 200 })
        : onRequest[i]({ request, data, env: { M3_CLIENT_SECRET: 'x'.repeat(40), ...env }, next: () => run(i + 1) } as GateContext);
    return (await run(0)).status;
  }
  const OPEN = { GATE_MODE: 'open' };
  const OWNER = { GATE_DEV_ACCOUNT: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' };

  it('opens the app to everyone, and only with the setting', async () => {
    for (const path of ['/', '/sw.js', '/_next/static/chunks/a.js', '/version.json']) {
      expect(await through(path, OPEN), path).toBe(200);
      expect(await through(path, {}), path).toBeGreaterThanOrEqual(300);
    }
    expect(await through('/sw.js', {})).toBe(401);
    expect(await through('/sw.js', { GATE_MODE: 'Open' })).toBe(401);
  });

  const NOT_OURS = [
    '/api/ref/kombi-coding',
    '/api/ref/kombi-names',
    '/api/ref/anything-added-later',
    // The same, spelled other ways.
    '/API/REF/kombi-coding',
    '//api/ref/kombi-coding',
    '/api//ref/kombi-coding',
    '/%61pi/ref/kombi-names',
    '/api%2Fref%2Fkombi-coding',
    '/./api/ref/kombi-coding',
    '/api/x/../ref/kombi-coding',
    '/api/ref/kombi-coding?x=1',
  ];

  it('gives the reference data to a signed-in owner, and to nobody who opens its address', async () => {
    for (const path of NOT_OURS) {
      expect(await through(path, OPEN), path).toBe(401);
      expect(await through(path, { ...OPEN, ...OWNER }), path).toBe(200);
    }
  });

  it('nor to a sign-in without the right, one m3 ended, or while m3 cannot be asked', async () => {
    const answers: [string, () => Response | Promise<Response>, number][] = [
      ['the right', () => Response.json({ active: true, account_id: OWNER.GATE_DEV_ACCOUNT, scopes: ['owner_preview'] }), 200],
      ['no right', () => Response.json({ active: true, account_id: OWNER.GATE_DEV_ACCOUNT, scopes: ['account'] }), 401],
      ['ended', () => Response.json({ active: false }), 401],
      ['m3 down', () => Promise.reject(new Error('down')), 401],
    ];
    let n = 0;
    for (const [what, answer, status] of answers) {
      vi.stubGlobal('fetch', vi.fn(async () => answer()));
      // A token of its own each time: the gate remembers the ones it let in for a minute.
      const cookie = `__Host-owner=${'abcd'[n++].repeat(43)}`;
      expect(await through('/api/ref/kombi-coding', OPEN, cookie), what).toBe(status);
      expect(await through('/', OPEN, cookie), `${what}: the app itself`).toBe(200);
    }
  });

  it('puts nothing of somebody else\u2019s in what is served to everyone', () => {
    // public/ is copied into the build whole, and the build is open. Icons, the manifest and the
    // host's own configuration; a file added here is thought about first (OWNER_ONLY).
    const web = join(__dirname, '..');
    const served = readdirSync(join(web, 'public'), { recursive: true, encoding: 'utf8' })
      .map((f) => f.replaceAll('\\', '/'))
      .filter((f) => f !== 'icons' && !/^icons\/migration(-dev)?(-maskable)?-\d+\.png$/.test(f));
    expect(served.sort()).toEqual(['.nojekyll', '_headers', '_routes.json', 'manifest.webmanifest']);
    // And the gate is in front of every path of it.
    expect(JSON.parse(readFileSync(join(web, 'public', '_routes.json'), 'utf8'))).toEqual({ version: 1, include: ['/*'], exclude: [] });
  });
});

describe('the one line about MOROMI', () => {
  it('is in the SYNC panel, with the link to MESH, and nowhere else on screen', () => {
    const web = join(__dirname, '..');
    const users = ['app', 'components'].flatMap((dir) =>
      readdirSync(join(web, dir), { recursive: true, encoding: 'utf8' })
        .filter((f) => /\.tsx$/.test(f) && /acwSentences\(|acw\.work/.test(readFileSync(join(web, dir, f), 'utf8')))
        .map((f) => `${dir}/${f.replaceAll('\\', '/')}`),
    );
    expect(users).toEqual(['components/SyncPanel.tsx']);
    // Prose that names it: the family's sentences, which only the notice and that panel use.
    for (const f of ['lib/i18n.ts', 'lib/copy/chrome.ts', 'lib/copy/coding.ts', 'lib/copy/test.ts', 'lib/copy/job.ts', 'lib/copy/guide.ts', 'lib/copy/bench.ts', 'components/CreditsDialog.tsx']) {
      expect(readFileSync(join(web, f), 'utf8'), f).not.toMatch(/MOROMI/);
    }
    const orig = getLang();
    try {
      for (const lang of ['ja', 'en'] as const) {
        setLangForTest(lang);
        expect(acwSentences().work).toContain('MOROMI');
        expect(acwSentences().signInToUse).toContain('SYNC');
        expect(meshUrl()).toBe(lang === 'ja' ? 'https://m3.tsunagi.app/mesh' : 'https://m3.tsunagi.app/en/mesh');
      }
    } finally {
      setLangForTest(orig);
    }
  });
});

describe('first-run dialog - what it says', () => {
  const policy = {
    ja: 'https://m3.tsunagi.app/privacy-policy#preview',
    en: 'https://m3.tsunagi.app/en/privacy-policy#preview',
  } as const;

  for (const lang of ['ja', 'en'] as const) {
    it(`says all of it in ${lang}, with one way past it and the policy in a new tab`, () => {
      const orig = getLang();
      setLangForTest(lang);
      try {
        const html = renderToStaticMarkup(createElement(PreviewNotice, { open: true }));
        const text = decode(html);
        const { disclaimer: d, notice: c } = syncCopy();

        expect(text).toContain(NOTICE_TITLE);
        for (const [key, words] of Object.entries(c)) expect(text, key).toContain(words);
        // Open to everyone, nothing without a sign-in, who the AI features are for: the family's words.
        expect(c.open).toBe(ACW_COPY[lang].open);
        expect(c.lead).toBe(ACW_COPY[lang].sentWhenSignedIn);
        expect(text).toContain(d.title);
        expect(text).toContain(d.intro);
        expect(d.lines).toHaveLength(5);
        for (const line of d.lines) for (const part of line) expect(text).toContain(typeof part === 'string' ? part : part.b);
        // "The above" is the five lines: the notice is under the agree note, never over it.
        expect(text.indexOf(d.agreeNote)).toBeGreaterThan(0);
        expect(text.indexOf(c.open)).toBeGreaterThan(text.indexOf(d.agreeNote));
        expect(text).toContain(d.dontShow);
        expect(html).toContain('role="dialog"');
        expect(html).toContain('aria-modal="true"');

        // One button, and it is the way on: no close, no cancel.
        const buttons = [...html.matchAll(/<button\b[^>]*>([\s\S]*?)<\/button>/g)];
        expect(buttons).toHaveLength(1);
        expect(decode(buttons[0][1])).toBe(d.agree);

        const links = [...html.matchAll(/<a\b[^>]*>/g)].map((m) => m[0]);
        expect(links).toHaveLength(1);
        expect(links[0]).toContain(`href="${policy[lang]}"`);
        expect(links[0]).toContain('target="_blank"');
        expect(links[0]).toContain('rel="noopener noreferrer"');
      } finally {
        setLangForTest(orig);
      }
    });
  }

  it('says only what is sent: the app version in both, the browser type in error records alone', async () => {
    /* alsoSent. If either record changes what it carries, the notice (lib/copy/sync.ts) and the
       privacy policy change with it - that is what this test is here to make someone do. */
    vi.stubGlobal('document', {
      querySelector: (sel: string) => (sel === 'meta[name="build-id"]' ? { getAttribute: () => '39.abcdef0' } : null),
    });
    const { cloud, errors } = await fresh();

    const session = cloud.toWire(record());
    expect(session.appBuild).toBe('39.abcdef0');
    expect(JSON.stringify(session)).not.toContain(navigator.userAgent);

    const error = await errors.diagnosticBody(failure());
    expect(error.appBuild).toBe('39.abcdef0');
    const payload = JSON.parse(new TextDecoder().decode(await gunzipB64(error.payloadGz)));
    expect(payload.userAgent).toBe(navigator.userAgent);
  });

  it('names its button as the family does', () => {
    const orig = getLang();
    try {
      setLangForTest('ja');
      expect(syncCopy().disclaimer.agree).toBe('同意して続ける');
      setLangForTest('en');
      expect(syncCopy().disclaimer.agree).toBe('Agree & Continue');
    } finally {
      setLangForTest(orig);
    }
  });
});
