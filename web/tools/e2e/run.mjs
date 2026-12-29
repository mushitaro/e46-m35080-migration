#!/usr/bin/env node
/**
 * TEST, worked the way a person works it: buttons pressed in a browser, a simulated cluster at the other
 * end of the cable (bench.ts), and what the screen says afterwards. It follows a value all the way: the
 * click, the telegram the cluster hears, its answer, and the number on the screen.
 *
 *   npm run build:preview && npm run e2e
 *   E2E_OUT=<folder> node tools/e2e/run.mjs     another build, for a comparison
 *
 * Pictures and report.json go to e2e-report/. Nothing here talks to hardware.
 */
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { rolldown } from 'rolldown';

const WEB = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const REPORT = process.env.E2E_REPORT ?? join(WEB, 'e2e-report');
const PORT = Number(process.env.E2E_PORT ?? 5063);
let chromium;
try {
  // Not a dependency: the cloud sessions have it; on a desk, `npm i -g playwright`.
  ({ chromium } = createRequire(import.meta.url)('playwright'));
} catch {
  console.error('Playwright is not installed: npm i -g playwright && npx playwright install chromium');
  process.exit(2);
}
mkdirSync(REPORT, { recursive: true });

const bundle = await rolldown({
  input: join(WEB, 'tools/e2e/bench.ts'),
  resolve: { alias: { '@tsunagi/ds2-core': join(WEB, 'packages/ds2-core/src/index.ts'), '@': WEB } },
});
const { output } = await bundle.generate({ format: 'iife' });
const bench = output[0].code;

const server = spawn(process.execPath, [join(process.env.E2E_OUT ?? WEB, 'scripts/serve-out.mjs')], {
  env: { ...process.env, PORT: String(PORT), REFDATA_OUT: '/nonexistent' },
  stdio: ['ignore', 'pipe', 'inherit'],
});
process.on('exit', () => server.kill());
await new Promise((resolve, reject) => {
  server.stdout.once('data', resolve);
  server.once('exit', () => reject(new Error('serve-out did not start')));
});
const browser = await chromium.launch();

function screen(page) {
  // The work surface is a section too: the last one that has the heading is the check itself.
  const section = (name) => page.locator('section').filter({ has: page.getByRole('heading', { name, exact: true }) }).last();
  const press = (where, name) => where.getByRole('button', { name, exact: true }).click();
  return {
    section,
    text: (name) => section(name).innerText(),
    run: (name) => press(section(name), 'RUN'),
    press: (name) => press(page, name),
    pressIn: (check, name) => press(section(check), name),
    /** Until the check's section shows it. */
    shows: (name, want, timeout = 20_000) => section(name).getByText(want).first().waitFor({ timeout }),
    says: (want, timeout = 20_000) => page.getByText(want).first().waitFor({ timeout }),
    ready: () => page.getByRole('button', { name: 'STOP', exact: true }).waitFor(),
    heard: () => page.evaluate(() => window.bench.heard.map((h) => h.hex)),
    set: (what) => page.evaluate((w) => void Object.assign(window.bench, w), what),
    cluster: () => page.evaluate(() => ({ needles: window.bench.kombi.needles, lamps: window.bench.kombi.lamps, events: window.bench.kombi.events.map((e) => e.kind) })),
  };
}

const control = (hex) => hex.split(' ')[2];
const check = (ok, what) => {
  if (!ok) throw new Error(what);
};
const connect = async (s) => {
  await s.press('CONNECT');
  await s.ready();
};

/** How many of the EEPROM's words on the screen are not the ones in the cluster's chip. */
const wrongWords = async (s, page) => {
  await s.section('EEPROM').getByRole('button', { name: 'SHOW' }).click();
  // Each line: its first word's number (three digits), then up to eight words.
  const shown = (await s.text('EEPROM')).match(/\b[0-9A-F]{4}\b/g);
  const held = await page.evaluate(() => Array.from(window.bench.kombi.chip, (b) => b.toString(16).padStart(2, '0').toUpperCase()).join('').match(/.{4}/g));
  check(shown.length === 256, `the screen shows ${shown.length} words`);
  return shown.filter((word, i) => word !== held[i]).length;
};

const SCENARIOS = {
  'every read reaches the screen with the value the cluster holds': async (s, page) => {
    await connect(s);
    await s.run('VIN');
    await s.shows('VIN', 'CD67890');
    await s.run('ODOMETER');
    await s.shows('ODOMETER', '123,456 km');
    await s.run('FAULT MEMORY');
    await s.shows('FAULT MEMORY', 'NO BYTES');
    await s.run('INPUTS');
    await s.shows('INPUTS', 'P6');
    await s.run('EEPROM');
    check((await wrongWords(s, page)) === 0, 'the EEPROM on the screen is not what the cluster holds');
    const kinds = (await s.heard()).map(control).filter((c) => c !== '9e');
    return { telegrams: kinds.length, order: [...new Set(kinds)].join(' ') };
  },
  'a needle and a lamp move only after ON THE BENCH, and STOP gives them back': async (s, page) => {
    await connect(s);
    check(await s.section('GONG').getByRole('button', { name: 'RUN' }).isDisabled(), 'the gong could be sent before ON THE BENCH');
    await page.getByRole('checkbox', { name: 'ON THE BENCH' }).check();
    const row = s.section('NEEDLES').getByRole('listitem').filter({ hasText: 'RPM' });
    await row.getByRole('button', { name: 'RUN' }).click();
    await row.getByRole('button', { name: 'SEEN', exact: true }).click({ timeout: 60_000 });
    await s.pressIn('LAMPS', 'START');
    for (const at of ['1/', '2/', '3/']) {
      await s.shows('LAMPS', new RegExp(`^${at}`));
      if (at !== '3/') await s.pressIn('LAMPS', 'SEEN');
    }
    await page.waitForTimeout(300);
    const during = await s.cluster();
    check(during.lamps?.some((b) => b > 0), 'no lamp was lit');
    await s.press('STOP');
    await s.shows('AFTER STOP', 'RETURNED');
    await page.waitForTimeout(2500);
    const after = await s.cluster();
    check(after.lamps === null && Object.values(after.needles).every((n) => n === null), 'the cluster did not get its lamps and needles back');
    const heard = (await s.heard()).map(control);
    check(heard.at(-1) === '9f', `after STOP the cluster heard ${heard.at(-1)}`);
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'SAVE REPORT', exact: true }).last().click()]);
    const saved = readFileSync(await download.path(), 'utf8');
    check(/RPM/i.test(saved) && saved.includes('KOMBI46'), 'the report does not say what was done');
    return { telegrams: heard.length };
  },
  'an answer that comes too late is an error, and the next value is right': async (s) => {
    await connect(s);
    await s.set({ lateMs: 7300 });
    await s.run('VIN');
    await s.shows('VIN', 'FAILED', 12_000);
    const t = Date.now();
    await s.run('ODOMETER');
    await s.shows('ODOMETER', /CLUSTER|FAILED/, 12_000);
    const said = await s.text('ODOMETER');
    await s.run('VIN');
    await s.shows('VIN', 'CD67890', 12_000);
    check(said.includes('123,456 km'), `ODOMETER shows ${said.replaceAll('\n', ' | ')}`);
    return { odometerMs: Date.now() - t };
  },
  'one late answer in the middle of the EEPROM does not shift what the screen shows': async (s, page) => {
    await connect(s);
    await s.set({ lateMs: 2500 });
    await s.run('EEPROM');
    await s.shows('EEPROM', /SHOW|FAILED/, 40_000);
    const wrong = await wrongWords(s, page);
    check(wrong === 0, `${wrong} of 256 words on the screen are wrong`);
  },
  'STOP pressed while a read hangs ends the session': async (s, page) => {
    await connect(s);
    await s.set({ silent: true });
    await s.run('VIN');
    await page.waitForTimeout(500);
    const t = Date.now();
    await s.press('STOP');
    while (!(await s.heard()).some((h) => control(h) === '9f')) {
      check(Date.now() - t < 8000, 'the cluster heard no 9F');
      await page.waitForTimeout(20);
    }
    const ms = Date.now() - t;
    await s.shows('AFTER STOP', 'RETURNED');
    await page.waitForTimeout(2500);
    const heard = (await s.heard()).map(control);
    check(heard.slice(heard.indexOf('9f')).every((c) => c === '9f'), `after the 9F: ${heard.join(' ')}`);
    return { until9fMs: ms };
  },
  'a cable pulled out during a read is said on the screen': async (s, page) => {
    await connect(s);
    await s.set({ silent: true });
    await s.run('VIN');
    await page.waitForTimeout(300);
    const t = Date.now();
    await page.evaluate(() => window.bench.pull());
    await s.shows('VIN', 'FAILED');
    return { untilSaidMs: Date.now() - t };
  },
  'a cluster that says nothing to CONNECT is told apart from a dead cable': async (s) => {
    await s.set({ silent: true });
    await s.press('CONNECT');
    await s.says('IDENT · READ_TIMEOUT');
  },
  PRACTICE: async (s, page) => {
    await page.getByRole('checkbox', { name: 'PRACTICE' }).check();
    await connect(s);
    await s.run('VIN');
    await s.shows('VIN', 'CLUSTER');
    await s.run('EEPROM');
    await s.shows('EEPROM', 'CLUSTER');
    check((await s.heard()).length === 0, 'PRACTICE reached the cable');
    await s.press('STOP');
    await s.shows('AFTER STOP', 'RETURNED');
  },
};

const report = [];
for (const [name, work] of Object.entries(SCENARIOS)) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'ja-JP', acceptDownloads: true });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(bench);
  const row = { name, ok: false };
  try {
    await page.goto(`http://localhost:${PORT}/`);
    await page.getByRole('button', { name: '同意して続ける' }).click();
    await page.getByRole('button', { name: /^MODE/ }).click();
    await page.getByRole('button', { name: /^TEST/ }).click();
    await page.getByRole('button', { name: 'CHECKS', exact: true }).click();
    page.setDefaultTimeout(15_000);
    Object.assign(row, await work(screen(page), page));
    check(errors.length === 0, `the page threw: ${errors.join('; ')}`);
    row.ok = true;
  } catch (e) {
    row.error = String(e.message).split('\n').slice(0, 4).join(' ').slice(0, 300);
  }
  await page.screenshot({ path: join(REPORT, `${report.length + 1}.png`) });
  console.log(`${row.ok ? 'ok  ' : 'FAIL'}  ${name}  ${JSON.stringify({ ...row, name: undefined, ok: undefined })}`);
  report.push(row);
  await context.close();
}
await browser.close();
writeFileSync(join(REPORT, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
process.exit(report.every((r) => r.ok) ? 0 : 1);
