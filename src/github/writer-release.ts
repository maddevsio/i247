import { repositoryDefaultBranch } from './repository-default.js';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runtimeRoot } from '../runtime/harness-runtime.js';
import { VerbRefusal } from '../cli/verb-refusal.js';

const sourceRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

function git(source: string, ...args: string[]): string {
  const result = spawnSync('git', args, { cwd: source, encoding: 'utf8' });
  if (result.error || result.status !== 0) throw new Error('Writer revision unavailable');
  return result.stdout.trim();
}

function releasedWriter(source: string): boolean {
  try {
    const head = git(source, 'rev-parse', 'HEAD');
    if (git(source, 'status', '--porcelain', '--untracked-files=no') === '') {
      const marker = join(source, '.verified-runtime.json');
      if (existsSync(marker) && ['current', 'previous'].some(name => {
        const link = join(runtimeRoot(), name);
        return existsSync(link) && realpathSync(link) === source;
      }) && (JSON.parse(readFileSync(marker, 'utf8')) as { sha: string }).sha === head) return true;
      const branch = repositoryDefaultBranch(source);
      if (git(source, 'symbolic-ref', '--short', 'HEAD') === branch && git(source, 'rev-parse', `origin/${branch}`) === head
        && resolve(source, git(source, 'rev-parse', '--git-common-dir')) === join(source, '.git')) return true;
    }
  } catch { /* Missing or invalid release evidence fails closed. */ }
  return false;
}

/** Prefer the activated writer only when its launcher and release evidence are usable. */
export function trustedLauncher(): string {
  const launcher = join(runtimeRoot(), 'bin/i247');
  if (existsSync(launcher) && releasedWriter(resolve(dirname(realpathSync(launcher)), '..'))) return launcher;
  let primary = sourceRoot;
  try { primary = dirname(resolve(sourceRoot, git(sourceRoot, 'rev-parse', '--git-common-dir'))); }
  catch { /* Packaged reads can still name their own launcher without Git. */ }
  return join(primary, 'bin/i247');
}

/** Check the executing source, not the target checkout or caller supplied identity. */
export function requireReleasedWriter(testFixture: boolean, config: string, project: string): void {
  if (testFixture || releasedWriter(sourceRoot)) return;
  throw new VerbRefusal(`Live writes require a verified release; use ${trustedLauncher()} --config ${resolve(config)} --project ${project} <command>`);
}
