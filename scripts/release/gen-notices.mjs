#!/usr/bin/env node
// Generates the third-party licence notices the app ships and shows (About -> Third-party licences) from what is really
// installed, and fails when a dependency has no known licence or one that is not permissive.
//
//   node scripts/release/gen-notices.mjs           (re)writes THIRD_PARTY_NOTICES.txt and src/generated/thirdPartyLicenses.json
//   node scripts/release/gen-notices.mjs --check   writes nothing; exits 1 if a licence is unknown or not allowed, or
//                                                  if the committed files are out of date (CI runs this)
//
// Sources: package-lock.json (production packages only - dev tools are not in the app), each package's own LICENSE
// text from node_modules, the bundled reading fonts (@fontsource/*, SIL OFL 1.1) and the Android libraries named
// in android/variables.gradle and android/build.gradle (all Apache-2.0).
//
// Run `npm ci` (or `npm install`) first: the licence TEXT is read from node_modules.

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

/** Licences we accept: permissive, no obligation beyond keeping the notice. */
export const ALLOWED = new Set(['MIT', 'ISC', 'BSD-2-Clause', 'BSD-3-Clause', '0BSD', 'Apache-2.0', 'Zlib', 'OFL-1.1', 'Unlicense', 'CC0-1.0', 'BlueOak-1.0.0', 'Python-2.0']);

/**
 * Packages whose package.json says something unhelpful ("BSD"). Each entry was settled by reading the package's own
 * LICENSE file, and is dropped from the check when the package's declared licence stops matching `declared`.
 */
const OVERRIDES = {
  duck: { declared: 'BSD', license: 'BSD-2-Clause', why: 'LICENSE has the two BSD clauses (no "neither the name" clause)' },
};

/**
 * Which licence to apply for an SPDX expression: "A OR B" -> the first allowed alternative; "A AND B" -> all parts must be
 * allowed. Returns { ok, chosen } where chosen is what we publish it under.
 */
export function evaluateLicense(expression) {
  if (typeof expression !== 'string' || !expression.trim()) return { ok: false, chosen: null, reason: 'no licence declared' };
  const cleaned = expression.replace(/[()]/g, ' ').replace(/\s+/g, ' ').trim();
  for (const alternative of cleaned.split(/ OR /i)) {
    const parts = alternative.split(/ AND /i).map((p) => p.trim());
    if (parts.every((p) => ALLOWED.has(p))) return { ok: true, chosen: parts.join(' AND ') };
  }
  return { ok: false, chosen: null, reason: `"${expression}" is not a licence we accept` };
}

const readText = (p) => readFileSync(p, 'utf8').replace(/\r\n/g, '\n').trim();

function findLicenseFiles(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((n) => /^(licen[cs]e|copying|notice)(\.|$|-)/i.test(n) && !/\.(js|mjs|d\.ts)$/.test(n))
    .sort()
    .map((n) => join(dir, n));
}

function productionPackages(problems) {
  const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8'));
  const found = [];
  for (const [path, meta] of Object.entries(lock.packages)) {
    // Optional packages (pdf.js's Node-only @napi-rs/canvas and its per-platform binaries) are never part of the Android app,
    // and skipping them keeps the output identical on every OS.
    if (!path || meta.dev || meta.devOptional || meta.optional) continue;
    const dir = join(root, path);
    if (!existsSync(join(dir, 'package.json'))) {
      problems.push(`${path}: listed in package-lock.json but not installed - run npm ci`);
      continue;
    }
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
    const name = pkg.name ?? path.replace(/^.*node_modules\//, '');
    let declared = meta.license ?? (typeof pkg.license === 'string' ? pkg.license : pkg.license?.type) ?? null;
    const override = OVERRIDES[name];
    let note = null;
    if (override && declared === override.declared) {
      declared = override.license;
      note = override.why;
    }
    const verdict = evaluateLicense(declared);
    if (!verdict.ok) problems.push(`${name}@${pkg.version}: ${verdict.reason}`);
    found.push({
      name,
      version: pkg.version,
      license: verdict.chosen ?? String(declared),
      group: name.startsWith('@fontsource/') ? 'font' : 'app',
      files: findLicenseFiles(dir),
      homepage: pkg.homepage ?? (typeof pkg.repository === 'string' ? pkg.repository : pkg.repository?.url) ?? null,
      note,
    });
  }
  return found;
}

function androidLibraries() {
  const vars = readFileSync(join(root, 'android/variables.gradle'), 'utf8');
  const v = (key) => new RegExp(`${key}\\s*=\\s*'([^']+)'`).exec(vars)?.[1] ?? 'unknown';
  const kotlin = /kotlin-gradle-plugin:([\d.]+)/.exec(readFileSync(join(root, 'android/build.gradle'), 'utf8'))?.[1] ?? 'unknown';
  const gradle = readFileSync(join(root, 'android/app/build.gradle'), 'utf8');
  const documentFile = /androidx\.documentfile:documentfile:([\d.]+)/.exec(gradle)?.[1] ?? 'unknown';
  return [
    ['androidx.appcompat:appcompat', v('androidxAppCompatVersion')],
    ['androidx.coordinatorlayout:coordinatorlayout', v('androidxCoordinatorLayoutVersion')],
    ['androidx.core:core-splashscreen', v('coreSplashScreenVersion')],
    ['androidx.documentfile:documentfile', documentFile],
    ['androidx.webkit:webkit', v('androidxWebkitVersion')],
    ['androidx.activity:activity', v('androidxActivityVersion')],
    ['androidx.fragment:fragment', v('androidxFragmentVersion')],
    ['androidx.core:core', v('androidxCoreVersion')],
    ['org.jetbrains.kotlin:kotlin-stdlib', kotlin],
    ['org.apache.cordova:framework (bundled in Capacitor)', v('cordovaAndroidVersion')],
  ].map(([name, version]) => ({ name, version, license: 'Apache-2.0', group: 'android', files: [], homepage: null, note: null }));
}

const rule = (s) => `${s}\n${'='.repeat(Math.min(s.length, 78))}`;

export function buildNotices() {
  const problems = [];
  const packages = productionPackages(problems);
  const apache = packages.find((p) => p.name === 'pdfjs-dist')?.files.find((f) => /licen[cs]e/i.test(f));
  if (!apache) problems.push('pdfjs-dist has no LICENSE file to take the Apache-2.0 text from');
  const apacheText = apache ? readText(apache) : '';
  const all = [...packages, ...androidLibraries()].sort((a, b) => a.group.localeCompare(b.group) || a.name.localeCompare(b.name));

  // Group components that share exactly the same licence text.
  const groups = new Map();
  const missingText = [];
  for (const p of all) {
    let text;
    if (p.group === 'android') text = apacheText;
    else if (p.files.length) text = p.files.map(readText).join('\n\n---\n\n');
    else {
      missingText.push(`${p.name}@${p.version}`);
      text = `(This package ships no licence file. Licence: ${p.license}${p.homepage ? `. See ${p.homepage}` : ''}.)`;
    }
    const key = createHash('sha256').update(text).digest('hex');
    if (!groups.has(key)) groups.set(key, { text, members: [] });
    groups.get(key).members.push(p);
  }

  const lines = [];
  lines.push('THIRD-PARTY NOTICES FOR VACH');
  lines.push('');
  lines.push('Vach itself is proprietary (see its LICENSE file: all rights reserved). It includes the third-party components below,');
  lines.push('each of which keeps its own licence. Vach works fully offline: none of these components is used to contact any server.');
  lines.push('This file is generated by scripts/release/gen-notices.mjs from the lockfile and the installed packages.');
  lines.push('');
  lines.push(rule('Components'));
  for (const p of all) lines.push(`- ${p.name} ${p.version} - ${p.license}${p.group === 'font' ? ' (bundled font)' : ''}`);
  lines.push('');
  lines.push(rule('Licence texts'));
  lines.push('');
  const ordered = [...groups.values()].sort((a, b) => a.members[0].name.localeCompare(b.members[0].name));
  for (const g of ordered) {
    lines.push(`The following components are licensed under the terms below: ${g.members.map((m) => `${m.name} ${m.version}`).join(', ')}.`);
    lines.push('');
    lines.push(g.text);
    lines.push('');
    lines.push('-'.repeat(78));
    lines.push('');
  }
  const notices = `${lines.join('\n').trimEnd()}\n`;
  const list = all.map((p) => ({ name: p.name, version: p.version, license: p.license, group: p.group }));
  const json = `${JSON.stringify(list, null, 2)}\n`;
  return { notices, json, problems, missingText, count: all.length };
}

function main() {
  const check = process.argv.includes('--check');
  const { notices, json, problems, missingText, count } = buildNotices();
  const files = [
    [join(root, 'THIRD_PARTY_NOTICES.txt'), notices],
    [join(root, 'src/generated/thirdPartyLicenses.json'), json],
  ];
  if (problems.length) {
    for (const p of problems) console.error(`::error::${p}`);
    console.error(`${problems.length} licence problem(s): every production dependency needs a known permissive licence (${[...ALLOWED].join(', ')}).`);
    process.exit(1);
  }
  if (missingText.length) console.warn(`note: no licence file shipped by: ${missingText.join(', ')} (listed with their SPDX id and homepage)`);
  if (check) {
    const stale = files.filter(([p, content]) => !existsSync(p) || readFileSync(p, 'utf8') !== content).map(([p]) => p.replace(`${root}/`, ''));
    if (stale.length) {
      console.error(`::error::${stale.join(', ')} out of date - run: npm run notices`);
      process.exit(1);
    }
    console.log(`Notices are up to date: ${count} components, all permissive.`);
    return;
  }
  for (const [p, content] of files) writeFileSync(p, content);
  console.log(`Wrote THIRD_PARTY_NOTICES.txt and src/generated/thirdPartyLicenses.json (${count} components).`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
