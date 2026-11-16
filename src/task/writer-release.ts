import { repositoryDefaultBranch } from '../github/repository-default.js';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runtimeRoot } from '../runtime/harness-runtime.js';
import { VerbRefusal } from '../model/verb-refusal.js';

const sourceRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

function git(source: string, ...args: string[]): string {
  const result = spawnSync('git', args, { cwd: source, encoding: 'utf8', timeout: 30000 });
  if (result.error || result.status !== 0) throw new Error('Writer revision unavailable');
  return result.stdout.trim();
}

function releasedWriter(source: string, wait = false): boolean {
  try {
    const head = git(source, 'rev-parse', 'HEAD');
    if (git(source, 'status', '--porcelain', '--untracked-files=no') === '') {
      const marker = join(source, '.verified-runtime.json');
      if (existsSync(marker) && ['current', 'previous'].some(name => {
        const link = join(runtimeRoot(), name);
        return existsSync(link) && realpathSync(link) === source;
      }) && (JSON.parse(readFileSync(marker, 'utf8')) as { sha: string }).sha === head) return true;
      const branch = repositoryDefaultBranch(source);
      if (cleanPrimary(source, branch)) {
        if (git(source, 'rev-parse', `origin/${branch}`) === head) return true;
        if (wait) return waitForPrimary(source, branch);
      }
    }
  } catch { /* Missing or invalid release evidence fails closed. */ }
  return false;
}

function cleanPrimary(source: string, branch: string): boolean {
  return git(source, 'status', '--porcelain', '--untracked-files=no') === ''
    && git(source, 'symbolic-ref', '--short', 'HEAD') === branch
    && resolve(source, git(source, 'rev-parse', '--git-common-dir')) === join(source, '.git');
}

function waitForPrimary(source: string, branch: string): boolean {
  // Only an ancestor can be repaired by the delivery's fast-forward pull.
  git(source, 'merge-base', '--is-ancestor', 'HEAD', `origin/${branch}`);
  process.stderr.write('writer: waiting up to 60s for delivery to fast-forward the primary checkout\n');
  const deadline = performance.now() + 60000;
  while (performance.now() < deadline) {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250);
    if (!cleanPrimary(source, branch)) return false;
    if (git(source, 'rev-parse', 'HEAD') === git(source, 'rev-parse', `origin/${branch}`)) return true;
    git(source, 'merge-base', '--is-ancestor', 'HEAD', `origin/${branch}`);
  }
  return false;
}

/** Delivery updates only a clean primary on the repository default branch. */
export function fastForwardPrimary(testFixture: boolean): void {
  if (testFixture || existsSync(join(sourceRoot, '.verified-runtime.json'))) return;
  try {
    const primary = dirname(resolve(sourceRoot, git(sourceRoot, 'rev-parse', '--git-common-dir')));
    const branch = repositoryDefaultBranch(primary);
    if (!cleanPrimary(primary, branch)) throw new Error('Primary is not clean on its default branch');
    git(primary, 'pull', '--ff-only', 'origin', branch);
  } catch {
    process.stderr.write('WARNING: primary checkout fast-forward failed; inspect the primary checkout and retry git pull --ff-only.\n');
  }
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
  if (testFixture || releasedWriter(sourceRoot, true)) return;
  throw new VerbRefusal(`Live writes require a verified release; use ${trustedLauncher()} --config ${resolve(config)} --project ${project} <command>; checked runtime root ${runtimeRoot()} (override with HARNESS_RUNTIME)`);
}
