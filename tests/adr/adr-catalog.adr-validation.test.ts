import { readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { validateAdrCatalog } from '../../src/adr/adr-catalog.ts';
import { parseAdr } from '../../src/adr/adr-document.ts';
import { adrDirectory, adrRecord, adrSource, saveAdr } from '../fixtures/adr-fixtures.ts';

const catalog = adrDirectory;

it('validates real seeds, an empty catalog and archival with and without replacement', () => {
  const seedCount = ['active', 'archived'].reduce((count, section) => count + readdirSync(join('docs/adr', section)).filter(name => name.endsWith('.md')).length, 0);
  expect(validateAdrCatalog('docs/adr', '.')).toBe(seedCount);
  const root = catalog();
  expect(validateAdrCatalog(root)).toBe(0);
  saveAdr(root, adrRecord({ supersedes: ['earlier'] }));
  saveAdr(root, adrRecord({ id: 'earlier', status: 'superseded', superseded_by: 'fixture' }), 'archived');
  saveAdr(root, adrRecord({ id: 'deprecated', status: 'deprecated' }), 'archived');
  expect(validateAdrCatalog(root)).toBe(3);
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
  expect(parseAdr(adrSource(adrRecord()).replaceAll('\n', '\r\n')).id).toBe('fixture');
});

const failures: [string, Partial<ReturnType<typeof adrRecord>>, string, string?][] = [
  ['status/catalog', { status: 'deprecated' }, 'active'],
  ['status/catalog', {}, 'archived'],
  ['unknown tag', { tags: ['unlisted'] }, 'active'],
  ['invalid superseded_by', { superseded_by: 'earlier' }, 'active'],
  ['invalid superseded_by', { status: 'superseded' }, 'archived'],
  ['invalid superseded_by', { status: 'deprecated', superseded_by: 'earlier' }, 'archived'],
  ['broken supersedes', { supersedes: ['earlier'] }, 'active'],
  ['broken supersedes', { supersedes: ['fixture'] }, 'active'],
  ['broken superseded_by', { status: 'superseded', superseded_by: 'earlier' }, 'archived'],
  ['invalid decision filename', {}, 'active', 'wrong.md'],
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
  expect(() => validateAdrCatalog(root)).toThrow('duplicate decision id');
  rmSync(join(root, 'archived', 'fixture.md'));
  saveAdr(root, adrRecord({ id: 'earlier', status: 'superseded', superseded_by: 'fixture' }), 'archived');
  expect(() => validateAdrCatalog(root)).toThrow('broken superseded_by');
  saveAdr(root, adrRecord({ supersedes: ['earlier'] }));
  saveAdr(root, adrRecord({ id: 'earlier', status: 'deprecated' }), 'archived');
  expect(() => validateAdrCatalog(root)).toThrow('broken supersedes');
});

it('refuses malformed vocabulary and unreadable catalogs, and includes file context', () => {
  const root = catalog();
  writeFileSync(join(root, 'tags.json'), '{}');
  expect(() => validateAdrCatalog(root)).toThrow();
  writeFileSync(join(root, 'tags.json'), '["cli"]');
  writeFileSync(join(root, 'active', 'fixture-invalid.md'), 'bad');
  expect(() => validateAdrCatalog(root)).toThrow('fixture-invalid.md');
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
  expect(parseAdr(source.replace('- Evidence — Why.', '- Why — not recorded')).id).toBe('fixture');
});

it.each(['Decision', 'Consequences'])('rejects a whitespace-only checklist item in %s', section => {
  const source = adrSource(adrRecord());
  for (const item of ['  ', '\t', ' \t ']) {
    const invalid = source.replace(`- Evidence — ${section}.`, `- ${item} — state`);
    expect(() => parseAdr(invalid)).toThrow(/\d+: expected Item — state checklist/);
  }
});

it.each(['ADR missing-slug', 'ADR missing', 'ADR `missing`', '[missing](missing-slug.md)', '[missing](./missing-slug.md)', '[missing](<./missing.md> "Title")', '[missing](./missing.md#context)', '[missing](./nested/missing.md)', '[missing](../archived/missing-slug.md)'])('rejects an unknown reference: %s', reference => {
  const root = catalog();
  saveAdr(root, adrRecord());
  const path = join(root, 'active', 'fixture.md');
  writeFileSync(path, adrSource(adrRecord()).replace('Evidence — Context.', reference));
  expect(() => validateAdrCatalog(root)).toThrow('unknown ADR: missing');
});

it('validates a known filename reference', () => {
  const root = catalog();
  saveAdr(root, adrRecord());
  writeFileSync(join(root, 'active', 'fixture.md'), adrSource(adrRecord()).replace('Evidence — Context.', 'ADR fixture and ADR `fixture` and [self](fixture.md)'));
  expect(validateAdrCatalog(root)).toBe(1);
});

it('checks project references outside the catalog as well', () => {
  const root = catalog();
  saveAdr(root, adrRecord());
  writeFileSync(join(root, 'README.md'), '[decision](docs/adr/active/fixture.md)');
  expect(validateAdrCatalog(root, root)).toBe(1);
  writeFileSync(join(root, 'README.md'), '[decision](docs/adr/active/missing.md)');
  expect(() => validateAdrCatalog(root, root)).toThrow('unknown ADR: missing');
});

it('validates catalog-relative links against archived decision identities', () => {
  const root = catalog();
  saveAdr(root, adrRecord({ id: 'retired', status: 'deprecated' }), 'archived');
  writeFileSync(join(root, 'active', 'fixture.md'), adrSource(adrRecord()).replace('Evidence — Context.', '[retired](../archived/retired.md)'));
  expect(validateAdrCatalog(root)).toBe(2);
  rmSync(join(root, 'archived', 'retired.md'));
  expect(() => validateAdrCatalog(root)).toThrow('unknown ADR: retired');
});
