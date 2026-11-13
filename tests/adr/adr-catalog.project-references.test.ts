import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { validateAdrCatalog } from '../../src/adr/adr-catalog.ts';
import { adrDirectory, adrRecord, saveAdr } from '../fixtures/adr-fixtures.ts';

function projectCatalog() {
  const project = adrDirectory();
  const root = join(project, 'docs', 'adr');
  mkdirSync(root, { recursive: true });
  for (const name of ['active', 'archived', 'tags.json']) renameSync(join(project, name), join(root, name));
  saveAdr(root, adrRecord());
  saveAdr(root, adrRecord({ id: 'retired', status: 'deprecated' }), 'archived');
  return { project, root };
}

const cases = {
  nonexistent: {
    'README.md': ['See ADR nonexistent.', 'See ADR nonexistent-slug.'],
    'docs/adr/README.md': ['[Missing](active/nonexistent.md)', '[Missing](archived/nonexistent.md)', 'archived/nonexistent.md'],
    'policy.ts': ['// See ADR nonexistent.'],
    'policy.yaml': ['# See ADR nonexistent.'],
    'policy.json': ['{"reference":"See ADR nonexistent."}'],
  },
  fixture: { 'docs/adr/README.md': ['[Wrong catalog](archived/fixture.md)'] },
  known: {
    'README.md': ['See ADR fixture. See ADR `retired`.', '[Known](./docs/adr/active/fixture.md#context)'],
    'docs/adr/README.md': [
      '[Known](active/fixture.md) and [Archived](archived/retired.md)',
      '[Normalized](./active/../archived/retired.md)',
      '[Encoded](<active/%66ixture.md#context> "Title")',
    ],
  },
};

it.each(Object.entries(cases).flatMap(([kind, files]) => Object.entries(files)
  .flatMap(([file, sources]) => sources.map(source => ({ kind, file, source })))))('validates $file: $source', ({ kind, file, source }) => {
  const { project, root } = projectCatalog();
  writeFileSync(join(project, file), source);
  if (kind === 'known') expect(validateAdrCatalog(root, project)).toBe(2);
  else expect(() => validateAdrCatalog(root, project)).toThrow(`unknown ADR: ${kind}`);
});
