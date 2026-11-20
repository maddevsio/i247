import { expect, it } from 'vitest';
import { prReference } from '../../src/pr/pr-reference.js';

it('labels PR links by URL kind and retains exact evidence targets', () => {
  const sha = 'a'.repeat(40);
  for (const [path, label] of [
    ['actions/runs/123', 'run 123'], ['actions/runs/123/job/456', 'job 456'],
    [`commit/${sha}`, 'aaaaaaa'], [`tree/${sha}`, 'aaaaaaa'],
    [`blob/${sha}/src/a.ts`, 'src/a.ts@aaaaaaa'], [`tree/${sha}/src`, 'src@aaaaaaa'],
    ['tree/main', 'main'], ['issues/12', '#12'], ['pull/13', '#13'],
    ['issues/12#issuecomment-1', '#12 comment'], ['pull/13#discussion_r1', '#13 comment'],
    ['pull/13#pullrequestreview-1', '#13 comment'], ['releases/tag/v1', 'o/r/releases/tag/v1'],
  ]) {
    const url = `https://github.com/o/r/${path}`;
    expect(prReference(url)).toBe(`[${label}](${url})`);
  }
  expect(prReference('https://github.com/')).toBe('[github.com](https://github.com/)');
  expect(prReference('https://github.com/o/r/blob/abc/a|[b](c)<d>&')).toBe('[a&#124;&#91;b&#93;(c)%3Cd%3E&amp;@abc](https://github.com/o/r/blob/abc/a%7C[b]%28c%29%3Cd%3E&)');
});
