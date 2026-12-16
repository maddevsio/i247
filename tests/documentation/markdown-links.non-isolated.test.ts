import { expect, it } from 'vitest';
import { markdownLinks } from '../../tools/documentation/markdown-links.ts';
it('resolves full, collapsed, shortcut and image references with normalized labels', () => {
  const source = '[Text][ SOME   ID ] [Some Id][] [some id] ![image][Some Id]\n[Some Id]: <file name.md> "title"\n[some id]: ignored.md';
  const links = markdownLinks(source);
  expect(links).toHaveLength(6);
  expect(links.filter(link => 'target' in link && link.target === 'file name.md')).toHaveLength(5);
  expect(links.some(link => 'target' in link && link.target === 'ignored.md')).toBe(true);
});
it('reports explicit undefined references and ignores code and non-link brackets', () => {
  const source = '[Text][missing]\n[collapsed][]\n[plain] [ ]\n`[code][missing]`\n```md\n[fenced][missing]\n```\n[ ]: not-a-link.md';
  expect(markdownLinks(source + '\n[standalone]')).toEqual([
    { offset: 0, error: 'Undefined link reference: missing' },
    { offset: 16, error: 'Undefined link reference: collapsed' },
  ]);
});
it('preserves offsets for inline links, angle destinations, titles and multiline definitions', () => {
  const source = '[inline](README.md) [angle](<file name.md> \'title\')\n[id]:\n  target.md\n[id]';
  const links = markdownLinks(source);
  expect(links).toContainEqual({ offset: 0, target: 'README.md' });
  expect(links).toContainEqual({ offset: 20, target: 'file name.md' });
  expect(links).toContainEqual({ offset: source.lastIndexOf('[id]'), target: 'target.md' });
});
