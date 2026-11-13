import { readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { validateAdrCatalog } from '../../src/adr/adr-catalog.ts';
import { parseAdr } from '../../src/adr/adr-document.ts';
import { adrDirectory, adrRecord, adrSource, saveAdr } from '../fixtures/adr-fixtures.ts';

const catalog = adrDirectory;

it('validates real seeds, an empty catalog and archival with and without replacement', () => {
  const seedCount = ['active', 'archived'].reduce((count, section) => count + readdirSync(join('docs/adr', section)).filter(name => name.endsWith('.md')).length, 0);
  expect(validateAdrCatalog('docs/adr')).toBe(seedCount);
  const root = catalog();
  expect(validateAdrCatalog(root, true)).toBe(0);
  saveAdr(root, adrRecord({ supersedes: ['0041'] }));
  saveAdr(root, adrRecord({ id: '0041', status: 'superseded', superseded_by: '0042' }), 'archived');
  saveAdr(root, adrRecord({ id: '0040', status: 'deprecated' }), 'archived');
  expect(validateAdrCatalog(root, true)).toBe(3);
});

it.each([
  ['no front matter', 'text'],
  ['bad YAML', '---\nx: [\n---\ntext'],
  ['non-object', adrSource([])],
  ['missing field', adrSource({})],
  ['unknown field', adrSource({ ...adrRecord(), extra: true })],
  ['bad date', adrSource(adrRecord({ date: '2026-02-30' }))],
  ['bad issue', adrSource(adrRecord({ issues: ['https://example.com'] }))],
  ['bad id', adrSource(adrRecord({ id: '42' }))],
  ['empty tags', adrSource(adrRecord({ tags: [] }))],
  ['blank title', adrSource(adrRecord({ title: ' ' }))],
  ['unknown status', adrSource({ ...adrRecord(), status: 'draft' })],
  ...['Context', 'Decision', 'Why', 'Consequences'].flatMap(h => [
    [`missing ${h}`, adrSource(adrRecord()).replace(`## ${h}`, `## Other`)],
    [`empty ${h}`, adrSource(adrRecord()).replace(`- Evidence — ${h}.`, '')],
  ]),
])('rejects malformed document: %s', (_name, source) => {
  expect(() => parseAdr(source)).toThrow();
});

it('accepts CRLF documents', () => {
  expect(parseAdr(adrSource(adrRecord()).replaceAll('\n', '\r\n')).id).toBe('0042');
});

const failures: [string, Partial<ReturnType<typeof adrRecord>>, string, string?][] = [
  ['status/catalog', { status: 'deprecated' }, 'active'],
  ['status/catalog', {}, 'archived'],
  ['unknown tag', { tags: ['unlisted'] }, 'active'],
  ['invalid superseded_by', { superseded_by: '0041' }, 'active'],
  ['invalid superseded_by', { status: 'superseded' }, 'archived'],
  ['invalid superseded_by', { status: 'deprecated', superseded_by: '0041' }, 'archived'],
  ['broken supersedes', { supersedes: ['0041'] }, 'active'],
  ['broken supersedes', { supersedes: ['0042'] }, 'active'],
  ['broken superseded_by', { status: 'superseded', superseded_by: '0041' }, 'archived'],
  ['invalid ADR filename', {}, 'active', 'wrong.md'],
];
it.each(failures)('rejects catalog error %s (%j)', (message, overrides, directory, name) => {
  const root = catalog();
  saveAdr(root, adrRecord(overrides), directory, name);
  expect(() => validateAdrCatalog(root)).toThrow(message);
});

it('rejects duplicate IDs across catalogs and one-way links to existing records', () => {
  const root = catalog();
  saveAdr(root, adrRecord());
  saveAdr(root, adrRecord({ status: 'deprecated' }), 'archived');
  expect(() => validateAdrCatalog(root)).toThrow('duplicate ADR id');
  rmSync(join(root, 'archived', '0042-fixture.md'));
  saveAdr(root, adrRecord({ id: '0041', status: 'superseded', superseded_by: '0042' }), 'archived');
  expect(() => validateAdrCatalog(root)).toThrow('broken superseded_by');
  saveAdr(root, adrRecord({ supersedes: ['0041'] }));
  saveAdr(root, adrRecord({ id: '0041', status: 'deprecated' }), 'archived');
  expect(() => validateAdrCatalog(root)).toThrow('broken supersedes');
});

it('refuses malformed vocabulary and unreadable catalogs, and includes file context', () => {
  const root = catalog();
  writeFileSync(join(root, 'tags.json'), '{}');
  expect(() => validateAdrCatalog(root)).toThrow();
  writeFileSync(join(root, 'tags.json'), '["cli"]');
  writeFileSync(join(root, 'active', '0042-invalid.md'), 'bad');
  expect(() => validateAdrCatalog(root)).toThrow('0042-invalid.md');
  rmSync(join(root, 'active'), { recursive: true });
  expect(() => validateAdrCatalog(root)).toThrow();
});

it('checks section order, checklist grammar, bullet-only evidence and line lengths', () => {
  const source = adrSource(adrRecord());
  for (const invalid of [
    source.replace('## Context', '## Why'),
    source.replace('- Evidence — Decision.', 'Paragraph.'),
    source.replace('- Evidence — Consequences.', '- No separator'),
    source.replace('- Evidence — Context.', 'Paragraph'),
    source.replace('- Evidence — Why.', '- ' + 'x'.repeat(160)),
    source.replace('## Context', '- Before heading\n## Context'),
    source.replace('## Consequences', '## Consequences\n- Item — done\n## Extra'),
  ]) expect(() => parseAdr(invalid)).toThrow(/\d+: /);
  expect(parseAdr(source.replace('- Evidence — Why.', '- Why — not recorded')).id).toBe('0042');
});

it('detects a stale generated index and regenerates it deterministically', () => {
  const root = catalog();
  saveAdr(root, adrRecord());
  validateAdrCatalog(root, true);
  writeFileSync(join(root, 'README.md'), 'stale');
  expect(() => validateAdrCatalog(root)).toThrow(/README.md:1: stale index/);
  expect(validateAdrCatalog(root, true)).toBe(1);
});

it.each(['Decision', 'Consequences'])('rejects a whitespace-only checklist item in %s', section => {
  const source = adrSource(adrRecord());
  for (const item of ['  ', '\t', ' \t ']) {
    const invalid = source.replace(`- Evidence — ${section}.`, `- ${item} — state`);
    expect(() => parseAdr(invalid)).toThrow(/\d+: expected Item — state checklist/);
  }
});
