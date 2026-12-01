import { workflowTaskParent } from '../runtime/management-queue-scope.js';
import { configCommandFlag } from '../config/config-source.js';
import { repositoryDefaultBranch } from '../github/repository-default.js';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runtimeRoot } from '../runtime/harness-runtime.js';
import type { FactoryConfig } from '../config/config.js';
import { managementStopped, readManagement } from '../runtime/management-state.js';
import { activeDispatchTask, verifyActiveManagementRun, verifyActiveTaskRun } from '../runtime/workflow-receipts.js';
import { readRuntimePin } from '../runtime/workflow-runtime-pin.js';
import { VerbRefusal } from '../model/verb-refusal.js';

const releaseBudgetMs = 60_000;
const releaseRetryDelayMs = 250;

const sourceRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

function git(source: string, ...args: string[]): string {
  const result = spawnSync('git', args, { cwd: source, encoding: 'utf8', timeout: 30000 });
  if (result.error || result.status !== 0) throw new Error('Writer revision unavailable');
  return result.stdout.trim();
}

function releasedWriter(source: string, wait = false, desiredConfig?: string): boolean {
  try {
    const head = git(source, 'rev-parse', 'HEAD');
    if (cleanWriterSource(source, desiredConfig)) {
      if (verifiedRevision(source, head) && activatedRuntime(source)) return true;
      const branch = repositoryDefaultBranch(source);
      if (cleanPrimary(source, branch, desiredConfig)) {
        if (git(source, 'rev-parse', `origin/${branch}`) === head) return true;
        if (wait) return waitForPrimary(source, branch);
      }
    }
  } catch { /* Missing or invalid release evidence fails closed. */ }
  return false;
}

function activatedRuntime(source: string) {
  return ['current', 'previous'].some(name => {
    const link = join(runtimeRoot(), name);
    return existsSync(link) && realpathSync(link) === source;
  });
}

function verifiedRevision(source: string, head: string) {
  const marker = join(source, '.verified-runtime.json');
  return existsSync(marker) && (JSON.parse(readFileSync(marker, 'utf8')) as { sha: string }).sha === head;
}

/** Only a clean verified release in an activation slot can reserve a launch pin. */
export function workflowLaunchPin() {
  return cleanVerifiedPin(true);
}

function cleanVerifiedPin(forLaunch = false) {
  try {
    if (forLaunch && !activatedRuntime(sourceRoot)) return;
    const sha = git(sourceRoot, 'rev-parse', 'HEAD');
    if (verifiedRevision(sourceRoot, sha) && cleanWriterSource(sourceRoot)) return { source: sourceRoot, sha };
  } catch { /* Missing or invalid release evidence grants no pin. */ }
}

/** Inspect a retained release using the same marker, tracked source and commit evidence as the writer. */
export function requireVerifiedRelease(source: string): string {
  const sha = git(source, 'rev-parse', 'HEAD');
  if (!verifiedRevision(source, sha) || !cleanWriterSource(source)) {
    throw new VerbRefusal('The recorded workflow release fails retained source verification.');
  }
  return sha;
}

export function requireCurrentWorkflowWriter(testFixture: boolean, root: string): void {
  if (testFixture) return;
  if (realpathSync(join(root, 'current')) !== sourceRoot) throw new VerbRefusal('Decision recovery requires the current verified runtime.');
  requireVerifiedRelease(sourceRoot);
}

/** Check the exact T3 run before allowing an activated or pinned release to write. */
export async function requireWorkflowWriter(config: FactoryConfig, path: string, run: string, workflow: 'task' | 'i247-management' | 'i247-retry-acceptance' | 'i247-recover-implementation', recheck?: number) {
  if (config.githubReadiness!.testFixture) return;
  const { parent } = workflowTaskParent(run);
  if (workflow === 'task') await verifyActiveTaskRun(run, recheck);
  else await verifyActiveManagementRun(parent, workflow);
  requireRunPin(config, path, parent, workflow === 'task' ? 'i247-management' : workflow);
}

export function bindWorkflowDispatchWriter(config: FactoryConfig, path: string, task: string): () => void {
  if (config.githubReadiness!.testFixture) return () => {};
  const { parent } = workflowTaskParent(task);
  const child = activeDispatchTask(task);
  requireRunPin(config, path, parent, 'i247-management');
  return () => {
    requireRunPin(config, path, parent, 'i247-management');
    if (activeDispatchTask(task) !== child) throw new VerbRefusal('The active T3 task changed during CI dispatch.');
  };
}

function requireRunPin(config: FactoryConfig, path: string, parent: string, workflow: string) {
  const recorded = readManagement(config, path, database => {
    if (managementStopped(database)) throw new VerbRefusal('STOP is active for this installation.');
    return readRuntimePin(database, parent, workflow);
  });
  const admitted = recorded && (recorded.source === null && recorded.sha === null
    ? releasedWriter(sourceRoot, true)
    : matchesVerifiedPin(recorded));

  if (!admitted) {
    throw new VerbRefusal('Live workflow writes require a verified release pinned to the confirmed run.');
  }
}

function matchesVerifiedPin(recorded: { source?: unknown; sha?: unknown }) {
  const actual = cleanVerifiedPin();
  return actual && actual.source === recorded.source && actual.sha === recorded.sha;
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

function waitForPrimary(source: string, branch: string): boolean {
  // Only an ancestor can be repaired by the delivery's fast-forward pull.
  git(source, 'merge-base', '--is-ancestor', 'HEAD', `origin/${branch}`);
  process.stderr.write('writer: waiting up to 60s for delivery to fast-forward the primary checkout\n');
  const deadline = performance.now() + releaseBudgetMs;
  while (performance.now() < deadline) {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT)), 0, 0, releaseRetryDelayMs);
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
export function requireReleasedWriter(testFixture: boolean, config: string, scope?: 'desired-config'): void {
  if (testFixture || releasedWriter(sourceRoot, true, scope === 'desired-config' ? config : undefined)) return;
  throw new VerbRefusal(`Live writes require a verified release; use ${trustedLauncher()}${configCommandFlag(config)} <command>; checked runtime root ${runtimeRoot()} (override with HARNESS_RUNTIME)`);
}
