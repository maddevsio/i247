import { expect, it } from 'vitest';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { docLinkError } from '../../tools/documentation/links.ts';
it('checks file paths, encoded names and heading anchors including duplicate headings', () => {
  const root = mkdtempSync(join(tmpdir(), 'i247-links-'));
  const doc = join(root, 'a.md');
  try {
    writeFileSync(doc, '# Heading\n# Heading\n```sh\n# Ignored\n```');
    writeFileSync(join(root, 'file name.ts'), '');
    for (const link of ['#heading', '#heading-1', 'file%20name.ts', 'file%20name.ts#L1', 'https://example.org', 'a.md']) expect(docLinkError(doc, link)).toEqual([]);
    expect(docLinkError(doc, '#missing')).toEqual(['Broken anchor: #missing']);
    expect(docLinkError(doc, '#ignored')).toEqual(['Broken anchor: #ignored']);
    expect(docLinkError(doc, 'missing.ts')).toEqual(['Broken link: missing.ts']);
    expect(docLinkError(doc, '%invalid')[0]).toContain('Invalid link');
    expect(docLinkError(join(root, 'missing.md'), '')[0]).toContain('Broken link');
  } finally { rmSync(root, { recursive: true, force: true }); }
});
it('resolves the implementer comparison from effective candidate advice', () => {
  const guide = 'docs/capacity.md';
  const target = 'implementer-profile-comparison.md';
  expect(readFileSync(guide, 'utf8')).toContain(`](${target})`);
  expect(docLinkError(guide, target)).toEqual([]);
});
