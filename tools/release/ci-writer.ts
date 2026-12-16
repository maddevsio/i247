import { readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../../scripts/build/launcher-state.mjs';

const entries = ['tools/release/ci-main.ts', 'src/release/ci-main.ts'];

/** Select a smoke-verified source runtime, independently of the installed client. */
export function releaseCiWriter(runtime: string) {
  for (const pointer of ['current', 'previous']) {
    try {
      const root = realpathSync(join(runtime, pointer));
      const marker = JSON.parse(readFileSync(join(root, '.verified-runtime.json'), 'utf8')) as { sha: string };
      const git = (...args: string[]) => run(root, 'git', ['--no-optional-locks', ...args]).trim();
      const sha = git('rev-parse', 'HEAD');
      if (!/^[a-f0-9]{40}$/u.test(sha) || marker.sha !== sha || git('status', '--porcelain', '--untracked-files=no')) continue;
      const tracked = git('ls-tree', '--name-only', 'HEAD', '--', ...entries).split('\n');
      const entry = entries.find(path => tracked.includes(path));
      if (entry) return { root, sha, entry: join(root, entry) };
    } catch { /* Missing pointers, client packages and invalid source evidence cannot dispatch. */ }
  }
  throw new Error(`No verified source writer supports release CI under ${runtime}`);
}
