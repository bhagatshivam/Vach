import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error - plain ES module script shared with CI, no type declarations
import { ALLOWED, buildNotices, evaluateLicense } from './gen-notices.mjs';

const root = join(__dirname, '../..');
const evaluate = evaluateLicense as (e: unknown) => { ok: boolean; chosen: string | null; reason?: string };

describe('evaluateLicense (what CI accepts)', () => {
  it.each(['MIT', 'ISC', 'BSD-2-Clause', 'BSD-3-Clause', 'Apache-2.0', 'OFL-1.1', '0BSD', 'Zlib'])('accepts %s', (id) => {
    expect(evaluate(id).ok).toBe(true);
  });

  it('takes the permissive side of an OR', () => {
    expect(evaluate('(MIT OR GPL-3.0-or-later)')).toMatchObject({ ok: true, chosen: 'MIT' });
    expect(evaluate('(MPL-2.0 OR Apache-2.0)')).toMatchObject({ ok: true, chosen: 'Apache-2.0' });
  });

  it('needs every part of an AND to be permissive', () => {
    expect(evaluate('(MIT AND Zlib)').ok).toBe(true);
    expect(evaluate('(MIT AND GPL-3.0-only)').ok).toBe(false);
  });

  it.each(['GPL-3.0-only', 'GPL-2.0', 'LGPL-3.0', 'AGPL-3.0', 'MPL-2.0', 'SSPL-1.0', 'CC-BY-NC-4.0', 'UNLICENSED', 'SEE LICENSE IN LICENSE', 'BSD', '(GPL-3.0 OR AGPL-3.0)'])('rejects %s', (id) => {
    expect(evaluate(id).ok).toBe(false);
  });

  it('rejects a missing or empty licence', () => {
    expect(evaluate(undefined).ok).toBe(false);
    expect(evaluate(null).ok).toBe(false);
    expect(evaluate('').ok).toBe(false);
    expect(evaluate('   ').ok).toBe(false);
  });

  it('accepts only the documented permissive set', () => {
    expect([...(ALLOWED as Set<string>)].some((id) => /GPL|MPL|SSPL|NC/.test(id))).toBe(false);
  });
});

describe('the generated notices', () => {
  const generated = buildNotices() as { notices: string; json: string; problems: string[]; count: number };
  const list = JSON.parse(generated.json) as { name: string; version: string; license: string; group: string }[];

  it('has no licence problems (every production dependency has a known permissive licence)', () => {
    expect(generated.problems).toEqual([]);
  });

  it('is what is committed (run `npm run notices` after changing dependencies)', () => {
    expect(readFileSync(join(root, 'THIRD_PARTY_NOTICES.txt'), 'utf8')).toBe(generated.notices);
    expect(readFileSync(join(root, 'src/generated/thirdPartyLicenses.json'), 'utf8')).toBe(generated.json);
  });

  it('names the libraries that need a notice, under the right licence', () => {
    const by = (name: string) => list.find((e) => e.name === name);
    expect(by('pdfjs-dist')?.license).toBe('Apache-2.0');
    expect(by('mammoth')?.license).toBe('BSD-2-Clause');
    expect(by('jszip')).toBeTruthy();
    expect(by('dompurify')).toBeTruthy();
    expect(by('@capacitor/core')?.license).toBe('MIT');
    expect(by('react')?.license).toBe('MIT');
    for (const font of ['atkinson-hyperlegible', 'literata', 'merriweather']) expect(by(`@fontsource/${font}`)).toMatchObject({ license: 'OFL-1.1', group: 'font' });
    expect(list.some((e) => e.group === 'android' && e.name.startsWith('androidx.'))).toBe(true);
    expect(list.some((e) => e.name.startsWith('org.jetbrains.kotlin:'))).toBe(true);
  });

  it('contains the Apache-2.0 text (with its notice) and the OFL text', () => {
    expect(generated.notices).toContain('Apache License');
    expect(generated.notices).toContain('Version 2.0, January 2004');
    expect(generated.notices).toContain('SIL OPEN FONT LICENSE Version 1.1');
    expect(generated.notices).toContain('pdfjs-dist');
  });

  it('lists every production package of the lockfile that is part of the app, and no development tool', () => {
    const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8')) as { packages: Record<string, { dev?: boolean; devOptional?: boolean; optional?: boolean }> };
    const expected = Object.entries(lock.packages)
      .filter(([path, meta]) => path && !meta.dev && !meta.devOptional && !meta.optional)
      .map(([path]) => path.replace(/^.*node_modules\//, ''));
    const names = new Set(list.map((e) => e.name));
    for (const name of expected) expect(names.has(name), name).toBe(true);
    for (const dev of ['vitest', 'typescript', 'vite', 'oxlint', 'jsdom', 'pdf-lib']) expect(names.has(dev), dev).toBe(false);
  });

  it('has no copyleft licence anywhere in the list', () => {
    expect(list.filter((e) => /GPL|MPL|SSPL/.test(e.license))).toEqual([]);
  });
});
