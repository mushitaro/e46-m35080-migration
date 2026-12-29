#!/usr/bin/env node
/**
 * packages/vehicle-link is a copy of another repository. This fails `npm run test` when the copy was
 * edited here, because the edit would be lost at the next update and missing in the other apps.
 *
 *   node scripts/verify-vehicle-link-sync.mjs                    compare with packages/VENDOR.json
 *   node scripts/verify-vehicle-link-sync.mjs --update <clone>   copy again from a clean checkout
 *
 * The comparison needs no checkout of the other repository, so CI can make it.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const packages = fileURLToPath(new URL('../packages/', import.meta.url));
const copy = join(packages, 'vehicle-link');
const manifestPath = join(packages, 'VENDOR.json');
/** Everything an app needs, and the record of where it comes from. */
const TAKEN = ['LICENSE', 'PROVENANCE.md', 'package.json', 'src'];

function hashes() {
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

const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
const [flag, clone] = process.argv.slice(2);
if (flag === '--update') {
  const git = (...args) => execFileSync('git', ['-C', clone, ...args], { encoding: 'utf8' }).trim();
  if (git('status', '--porcelain')) throw new Error(`${clone} has uncommitted changes, so no commit describes the copy`);
  rmSync(copy, { recursive: true, force: true });
  for (const name of TAKEN) cpSync(join(clone, name), join(copy, name), { recursive: true });
  manifest['vehicle-link'] = {
    repository: 'https://github.com/mushitaro/tsunagi-vehicle-link',
    commit: git('rev-parse', 'HEAD'),
    files: hashes(),
  };
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
}

const expected = manifest['vehicle-link'].files;
const actual = hashes();
const wrong = [...new Set([...Object.keys(expected), ...Object.keys(actual)])].filter((f) => expected[f] !== actual[f]);
if (wrong.length > 0) {
  console.error(`vehicle-link: the copy differs from packages/VENDOR.json:\n  ${wrong.join('\n  ')}`);
  process.exit(1);
}
console.log(`vehicle-link: ${Object.keys(actual).length} files match packages/VENDOR.json.`);
