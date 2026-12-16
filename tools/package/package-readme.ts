import { posix } from 'node:path';
import { repository } from '../../src/release/version.ts';

const localLink = /\]\(((?![a-z][a-z\d+.-]*:|\/|#)[^\s)#]+)(#[^\s)]*)?\)/giu;

export function packageReadme(readme: string, paths: Set<string>, sha: string) {
  return readme.replace(localLink, (link, target: string, fragment = '') => {
    const path = posix.normalize(target);
    return paths.has(path) ? link : `](https://github.com/${repository}/blob/${sha}/${path}${fragment})`;
  });
}
