#!/usr/bin/env node
/**
 * `packages/mate` is a copy of TSUNAGI///Mate: the USB cable and the link (time, order, repeats). This
 * fails `npm run test` when the copy was edited here, because the edit would be lost at the next update
 * and missing in the other apps. It is also the one place where a newer version is taken in:
 *
 *   node scripts/verify-mate-sync.mjs                     compare with packages/mate.vendor.json
 *   node scripts/verify-mate-sync.mjs --update <clone>    copy again from a clean checkout
 *
 * The comparison needs no checkout of the other repository, so CI can make it.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const packages = fileURLToPath(new URL('../packages/', import.meta.url));
const manifestPath = join(packages, 'mate.vendor.json');
const copy = join(packages, 'mate');
const TAKEN = ['LICENSE', 'PROVENANCE.md', 'package.json', 'src'];

function hashes() {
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

const [flag, clone] = process.argv.slice(2);
if (flag === '--update') {
  if (!clone) throw new Error('--update takes the folder of a mate-tsunagi checkout');
  const git = (...args) => execFileSync('git', ['-C', clone, ...args], { encoding: 'utf8' }).trim();
  if (git('status', '--porcelain')) throw new Error(`${clone} has uncommitted changes, so no commit describes the copy`);
  rmSync(copy, { recursive: true, force: true });
  mkdirSync(copy, { recursive: true });
  for (const path of TAKEN) cpSync(join(clone, path), join(copy, path), { recursive: true });
  const manifest = {
    '//': 'Written by scripts/verify-mate-sync.mjs --update. Change the other repository, not the copy.',
    repository: 'https://github.com/mushitaro/mate-tsunagi',
    commit: git('rev-parse', 'HEAD'),
    files: hashes(),
  };
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
} else if (flag !== undefined) {
  throw new Error(`unknown argument ${flag}`);
}

const { commit, files: expected } = JSON.parse(readFileSync(manifestPath, 'utf8'));
const actual = hashes();
const wrong = [...new Set([...Object.keys(expected), ...Object.keys(actual)])].filter((f) => expected[f] !== actual[f]);
if (wrong.length > 0) {
  console.error(`mate: the copy differs from packages/mate.vendor.json:\n  ${wrong.join('\n  ')}`);
  process.exit(1);
}
console.log(`mate: ${Object.keys(actual).length} files match packages/mate.vendor.json (${commit.slice(0, 8)}).`);
