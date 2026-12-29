#!/usr/bin/env node
/**
 * What TEST talks to a cluster with comes from two other repositories: packages/mate (the cable and
 * the link) and packages/ds2-next (the DS2 telegrams and what a cluster is like to talk to). Both
 * are copies. This fails `npm run test` when a copy was edited here, because the edit would be lost
 * at the next update and missing in the other apps.
 *
 *   node scripts/verify-line-sync.mjs
 *       compare both with packages/VENDOR.json
 *   node scripts/verify-line-sync.mjs --update mate=<clone> ds2-next=<clone>
 *       copy again from clean checkouts, one or both
 *
 * COPIES below is the one place that says what is taken, and VENDOR.json the one that says at which
 * commit. The comparison needs no checkout of the other repositories, so CI can make it.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const packages = fileURLToPath(new URL('../packages/', import.meta.url));
const manifestPath = join(packages, 'VENDOR.json');

/** `from` is the folder inside the other repository. `takes` are files or folders in it. */
const COPIES = {
  mate: {
    repository: 'https://github.com/mushitaro/mate-tsunagi',
    from: '.',
    takes: ['LICENSE', 'PROVENANCE.md', 'package.json', 'src'],
  },
  'ds2-next': {
    repository: 'https://github.com/mushitaro/E46M3-Monitoring-data',
    from: 'ds2-next',
    // Only what a cluster's peer needs. src/kombi46/read.ts stays out: lib/kombi/decode.ts reads the
    // answers here. Take nothing from outside src/: BMW's names of jobs and values are there, and
    // those are not committed in this repository (THIRD-PARTY-NOTICES.md 3.3).
    takes: [
      'src/failure.ts',
      'src/peer.ts',
      'src/ds2/framing.ts',
      'src/ds2/login.ts',
      'src/ds2/peer.ts',
      'src/ds2/requests.ts',
      'src/kombi46/peer.ts',
    ],
  },
};

function hashes(name) {
  const copy = join(packages, name);
  if (!existsSync(copy)) return {};
  const files = readdirSync(copy, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(copy.length + 1).replaceAll('\\', '/'))
    .sort();
  // Line endings are evened out: Git may check the same file out with CRLF on Windows.
  return Object.fromEntries(
    files.map((file) => [
      file,
      createHash('sha256').update(readFileSync(join(copy, file), 'utf8').replaceAll('\r\n', '\n')).digest('hex'),
    ]),
  );
}

function update(name, clone) {
  const { repository, from, takes } = COPIES[name];
  const git = (...args) => execFileSync('git', ['-C', clone, ...args], { encoding: 'utf8' }).trim();
  if (git('status', '--porcelain')) throw new Error(`${clone} has uncommitted changes, so no commit describes the copy`);
  const copy = join(packages, name);
  rmSync(copy, { recursive: true, force: true });
  for (const path of takes) {
    mkdirSync(dirname(join(copy, path)), { recursive: true });
    cpSync(join(clone, from, path), join(copy, path), { recursive: true });
  }
  return { repository, commit: git('rev-parse', 'HEAD'), files: hashes(name) };
}

const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
const [flag, ...sources] = process.argv.slice(2);
if (flag === '--update') {
  const wanted = sources.map((source) => {
    const at = source.indexOf('=');
    return [source.slice(0, at), source.slice(at + 1)];
  });
  if (wanted.length === 0 || wanted.some(([name, clone]) => !Object.hasOwn(COPIES, name) || !clone)) {
    throw new Error(`usage: --update ${Object.keys(COPIES).map((name) => `${name}=<clone>`).join(' ')}`);
  }
  for (const [name, clone] of wanted) manifest[name] = update(name, clone);
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
} else if (flag !== undefined) {
  throw new Error(`unknown argument ${flag}`);
}

let differs = false;
for (const name of Object.keys(COPIES)) {
  const expected = manifest[name]?.files ?? {};
  const actual = hashes(name);
  const wrong = [...new Set([...Object.keys(expected), ...Object.keys(actual)])].filter((f) => expected[f] !== actual[f]);
  if (wrong.length > 0 || Object.keys(actual).length === 0) {
    differs = true;
    console.error(`${name}: the copy differs from packages/VENDOR.json:\n  ${wrong.join('\n  ') || 'there is no copy'}`);
  } else {
    console.log(`${name}: ${Object.keys(actual).length} files match packages/VENDOR.json (${manifest[name].commit.slice(0, 8)}).`);
  }
}
process.exit(differs ? 1 : 0);
