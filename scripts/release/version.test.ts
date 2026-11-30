import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error - plain ES module script shared with CI, no type declarations
import { MAX_VERSION_CODE, devVersion, versionFromTag } from './version.mjs';

const v = versionFromTag as (tag: string) => { name: string; code: number };

describe('versionFromTag', () => {
  it('takes the versionName from the tag without the v', () => {
    expect(v('v1.9.0').name).toBe('1.9.0');
    expect(v('v1.4.2-rc1').name).toBe('1.4.2-rc1');
  });

  it('derives a versionCode that is known and stable', () => {
    expect(v('v1.9.0').code).toBe(1090099);
    expect(v('v1.4.2').code).toBe(1040299);
    expect(v('v1.4.2-rc1').code).toBe(1040261);
    expect(v('v0.0.1').code).toBe(199);
    expect(v('v2000.99.99').code).toBeLessThanOrEqual(MAX_VERSION_CODE);
  });

  it('is strictly increasing across a realistic sequence of releases', () => {
    const tags = ['v0.9.0', 'v1.0.0-alpha1', 'v1.0.0-alpha2', 'v1.0.0-beta1', 'v1.0.0-rc1', 'v1.0.0-rc2', 'v1.0.0', 'v1.0.1', 'v1.0.10', 'v1.1.0', 'v1.9.0', 'v1.10.0', 'v2.0.0'];
    const codes = tags.map((t) => v(t).code);
    for (let i = 1; i < codes.length; i++) expect(codes[i], `${tags[i]} after ${tags[i - 1]}`).toBeGreaterThan(codes[i - 1]);
  });

  it('is above the versionCode (20) the sideloaded 1.9.0 release already carries, so it installs as an update', () => {
    expect(v('v1.9.0').code).toBeGreaterThan(20);
  });

  it.each(['1.2.3', 'v1.2', 'v1.2.3.4', 'v1.2.3-', 'v1.2.3-rc', 'v1.2.3-rc0', 'v1.2.3-rc30', 'v1.2.3-snapshot1', 'v01.2.3x', 'v-1.2.3', 'v1.100.0', 'v1.0.100', 'v2001.0.0', ''])('rejects %j', (tag) => {
    expect(() => v(tag)).toThrow();
  });
});

describe('devVersion', () => {
  it('marks an untagged build as -dev with the code of the latest tag', () => {
    expect(devVersion('v1.9.0')).toEqual({ name: '1.9.0-dev', code: 1090099 });
  });
  it('has a fallback when no tag exists', () => {
    expect(devVersion(null)).toEqual({ name: '0.0.0-dev', code: 1 });
  });
});

describe('the command line CI uses', () => {
  const run = (...args: string[]) => spawnSync('node', [join(__dirname, 'version.mjs'), ...args], { encoding: 'utf8' });

  it('prints the two variables for a tag', () => {
    const r = run('v1.4.2');
    expect(r.status).toBe(0);
    expect(r.stdout).toBe('VACH_VERSION_NAME=1.4.2\nVACH_VERSION_CODE=1040299\n');
  });
  it('refuses a malformed tag with a message', () => {
    const r = run('v1.2');
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('is not a release tag');
  });
  it('--check passes for a higher version and fails for a lower or equal one', () => {
    expect(run('--check', 'v1.10.0', 'v1.9.0').status).toBe(0);
    expect(run('--check', 'v1.9.0', 'v1.10.0').status).toBe(1);
    expect(run('--check', 'v1.9.0', 'v1.9.0').status).toBe(1);
    expect(run('--check', 'v1.9.1-rc1', 'v1.9.1').status).toBe(1);
  });
  it('--check does not block on an older tag outside the scheme', () => {
    const r = run('--check', 'v1.10.0', 'v1.9.0-experiment');
    expect(r.status).toBe(0);
    expect(r.stderr).toContain('not compared');
  });
});
