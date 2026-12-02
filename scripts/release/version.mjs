#!/usr/bin/env node
// Derives the Android versionName and versionCode from a git tag, so the tag is the single source of truth
// (nothing to bump in build.gradle, nothing to forget).
//
//   versionName = the tag without its leading "v":     v1.4.2      -> 1.4.2
//                                                      v1.4.2-rc1  -> 1.4.2-rc1
//   versionCode = MAJOR*1_000_000 + MINOR*10_000 + PATCH*100 + STAGE
//     STAGE: 99 for a normal release; for a pre-release alphaN = N (1-29), betaN = 30+N, rcN = 60+N
//     (N 1-29), so alpha < beta < rc < the release itself, and every later tag has a larger code:
//                                                      v1.4.2-rc1  -> 1040261
//                                                      v1.4.2      -> 1040299
//                                                      v1.5.0-beta2-> 1050032
//   Limits: MAJOR 0-2000, MINOR 0-99, PATCH 0-99 (Google Play's ceiling for a versionCode is 2,100,000,000).
//
// CLI (used by CI):
//   node scripts/release/version.mjs v1.4.2                 prints VACH_VERSION_NAME=... and VACH_VERSION_CODE=...
//   node scripts/release/version.mjs --check v1.4.2 [prev]  also exits 1 unless the code is greater than prev's
//   node scripts/release/version.mjs --dev                  version of an untagged build: "<latest tag>-dev",
//                                                           with that tag's code (so it installs over it)

import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const TAG = /^v(\d+)\.(\d+)\.(\d+)(?:-(alpha|beta|rc)(\d+))?$/;
const STAGE_BASE = { alpha: 0, beta: 30, rc: 60 };
export const MAX_VERSION_CODE = 2_100_000_000;

/** @returns {{ name: string, code: number }} */
export function versionFromTag(tag) {
  const m = TAG.exec(tag);
  if (!m) {
    throw new Error(`"${tag}" is not a release tag: use v<major>.<minor>.<patch>, optionally followed by -alphaN, -betaN or -rcN (for example v1.4.2 or v1.4.2-rc1)`);
  }
  const major = Number(m[1]);
  const minor = Number(m[2]);
  const patch = Number(m[3]);
  if (major > 2000 || minor > 99 || patch > 99) {
    throw new Error(`"${tag}" is out of range: major must be 0-2000, minor and patch 0-99`);
  }
  let stage = 99;
  if (m[4]) {
    const n = Number(m[5]);
    if (n < 1 || n > 29) throw new Error(`"${tag}": the pre-release number must be 1-29`);
    stage = STAGE_BASE[m[4]] + n;
  }
  const code = major * 1_000_000 + minor * 10_000 + patch * 100 + stage;
  if (code > MAX_VERSION_CODE) throw new Error(`"${tag}" gives versionCode ${code}, above Google Play's limit of ${MAX_VERSION_CODE}`);
  return { name: tag.slice(1), code };
}

/** Version of an untagged build, from the latest release tag reachable from HEAD (or null if there is none). */
export function devVersion(latestTag) {
  if (!latestTag) return { name: '0.0.0-dev', code: 1 };
  const { name, code } = versionFromTag(latestTag);
  return { name: `${name}-dev`, code };
}

function main(argv) {
  const args = argv.slice(2);
  if (args[0] === '--dev') {
    let latest = null;
    try {
      latest = execFileSync('git', ['describe', '--tags', '--abbrev=0', '--match', 'v[0-9]*'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    } catch {
      // No tag in this clone's history: fall back to the plain dev version.
    }
    // A tag that is not in the strict scheme (an old experiment) must not break an ordinary build.
    let v;
    try {
      v = devVersion(latest);
    } catch {
      v = devVersion(null);
    }
    console.log(`VACH_VERSION_NAME=${v.name}`);
    console.log(`VACH_VERSION_CODE=${v.code}`);
    return;
  }
  const check = args[0] === '--check';
  const [tag, prev] = check ? args.slice(1) : args;
  if (!tag) {
    console.error('usage: version.mjs [--check] <tag> [previous-tag] | --dev');
    process.exit(2);
  }
  const v = versionFromTag(tag);
  if (check && prev) {
    let p = null;
    try {
      p = versionFromTag(prev);
    } catch {
      // An older tag that is not in this scheme (an experiment): there is nothing meaningful to compare against.
      console.error(`note: previous tag "${prev}" is not in the release scheme; not compared`);
    }
    if (p && v.code <= p.code) {
      console.error(`versionCode ${v.code} (${tag}) is not greater than ${p.code} (${prev}): Google Play and Android reject a version that does not go up`);
      process.exit(1);
    }
  }
  console.log(`VACH_VERSION_NAME=${v.name}`);
  console.log(`VACH_VERSION_CODE=${v.code}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv);
  } catch (err) {
    console.error(`error: ${err.message}`);
    process.exit(1);
  }
}
