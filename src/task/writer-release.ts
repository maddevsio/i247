import { configCommandFlag } from '../config/source.js';
import { repositoryDefaultBranch } from '../github/repository-default.js';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { installedPackage } from '../runtime/package-provenance.js';
import { runtimeRoot } from '../runtime/harness-runtime.js';
import { VerbRefusal } from '../model/verb-refusal.js';

const sourceRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

function git(source: string, ...args: string[]): string {
  const result = spawnSync('git', args, { cwd: source, encoding: 'utf8', timeout: 30000 });
  if (result.error || result.status !== 0) throw new Error('Writer revision unavailable');
  return result.stdout.trim();
}

function releasedWriter(source: string, desiredConfig?: string): boolean {
  try {
    const activated = ['current', 'previous'].some(name => {
      const link = join(runtimeRoot(), name);
      return existsSync(link) && realpathSync(link) === source;
    });
    if (activated && installedPackage(source)) return true;
    const head = git(source, 'rev-parse', 'HEAD');
    if (cleanWriterSource(source, desiredConfig)) {
      const marker = join(source, '.verified-runtime.json');
      if (activated && existsSync(marker) && (JSON.parse(readFileSync(marker, 'utf8')) as { sha: string }).sha === head) return true;
      const branch = repositoryDefaultBranch(source);
      return cleanPrimary(source, branch, desiredConfig) && git(source, 'rev-parse', `origin/${branch}`) === head;
    }
  } catch { /* Missing or invalid release evidence fails closed. */ }
  return false;
}

/** Only a desired-config operation may separate its exact tracked target from executing code. */
function cleanWriterSource(source: string, desiredConfig?: string): boolean {
  if (git(source, 'status', '--porcelain', '--untracked-files=no') === '') return true;
  if (!desiredConfig) return false;
  const target = relative(source, realpathSync(desiredConfig));
  if (target.startsWith('..')) return false;
  if (git(source, 'diff', '--name-only', '--diff-filter=M', 'HEAD', '--', target) !== target) return false;
  return git(source, 'status', '--porcelain', '--untracked-files=no', '--', '.', `:(top,literal,exclude)${target}`) === '';
}

function cleanPrimary(source: string, branch: string, desiredConfig?: string): boolean {
  return cleanWriterSource(source, desiredConfig)
    && git(source, 'symbolic-ref', '--short', 'HEAD') === branch
    && resolve(source, git(source, 'rev-parse', '--git-common-dir')) === join(source, '.git');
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
export function requireReleasedWriter(testFixture: boolean, config: string, scope?: 'desired-config'): void {
  if (testFixture || releasedWriter(sourceRoot, scope === 'desired-config' ? config : undefined)) return;
  throw new VerbRefusal(`Live writes require a verified release; use ${trustedLauncher()}${configCommandFlag(config)} <command>; checked runtime root ${runtimeRoot()} (override with HARNESS_RUNTIME)`);
}
