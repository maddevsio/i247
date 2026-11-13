import { repositoryDefaultBranch } from './repository-default.js';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runtimeRoot } from '../runtime/harness-runtime.js';
import { VerbRefusal } from '../cli/verb-refusal.js';

/** Check the executing source, not the target checkout or caller supplied identity. */
export function requireReleasedWriter(testFixture: boolean, config: string, project: string): void {
  if (testFixture) return;
  const source = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
  const git = (...args: string[]) => {
    const result = spawnSync('git', args, { cwd: source, encoding: 'utf8' });
    if (result.error || result.status !== 0) throw new Error('Writer revision unavailable');
    return result.stdout.trim();
  };
  try {
    const head = git('rev-parse', 'HEAD');
    if (git('status', '--porcelain', '--untracked-files=no') === '') {
      const marker = join(source, '.verified-runtime.json');
      if (existsSync(marker) && ['current', 'previous'].some(name => {
        const link = join(runtimeRoot(), name);
        return existsSync(link) && realpathSync(link) === source;
      }) && (JSON.parse(readFileSync(marker, 'utf8')) as { sha: string }).sha === head) return;
      const branch = repositoryDefaultBranch(source);
      if (git('symbolic-ref', '--short', 'HEAD') === branch && git('rev-parse', `origin/${branch}`) === head
        && resolve(source, git('rev-parse', '--git-common-dir')) === join(source, '.git')) return;
    }
  } catch { /* Missing or invalid release evidence fails closed. */ }
  throw new VerbRefusal(`Live writes require a verified release; use ${runtimeRoot()}/bin/i247 --config ${resolve(config)} --project ${project} <command>`);
}
