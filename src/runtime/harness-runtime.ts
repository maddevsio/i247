import { z } from 'zod';
import { bytesPerMebibyte } from '../model/byte-units.js';
import { cliCommand, nodeEnvironment } from './cli-command.js';
import { commandPhase, commandWaiting, progressQuiet } from '../platform/command-progress.js';
import { fileURLToPath } from 'node:url';
import { storagePath } from '../platform/storage-path.js';
import { mkdirSync, mkdtempSync, readFileSync, readlinkSync, renameSync, rmSync, symlinkSync, existsSync, writeFileSync } from 'node:fs';
import { resolve, join, dirname } from 'node:path';
import { homedir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { loadConfig } from '../config/config-file.js';
import { runtimeSmoke } from './harness-runtime-smoke.js';
import { prepareRuntimeState, workflowDecisionPolicyMarker } from './prepare-runtime-state.js';

const runtimeCommandTimeoutMs = 1_200_000;
const runtimeOutputMebibytes = 16;
const runtimeCommandByteLimit = runtimeOutputMebibytes * bytesPerMebibyte;

/** All external execution is bounded here; callers may replace the process boundary. */
export function runtimeCommand(command: string, args: string[], cwd: string, env: NodeJS.ProcessEnv): string {
  const npm = command === 'npm';
  const resolved = cliCommand([command, ...args]);
  const executable = npm ? process.execPath : resolved[0];
  const parameters = npm ? ['--experimental-strip-types', '--disable-warning=ExperimentalWarning', progressEntry(), command, ...args] : resolved.slice(1);
  const result = spawnSync(executable, parameters, { cwd, env: { ...nodeEnvironment(env), I247_QUIET_PROGRESS: progressQuiet() ? '1' : '0' }, ...(npm ? { stdio: ['ignore', 'pipe', 'inherit'] as const } : {}), encoding: 'utf8', timeout: runtimeCommandTimeoutMs, maxBuffer: runtimeCommandByteLimit });
  if (result.error || result.status !== 0) throw new Error(`Runtime command failed: ${command} ${args[0]}`, { cause: result.stdout });
  return result.stdout;
}

function progressEntry(): string {
  const built = new URL('./progress-process-main.js', import.meta.url);
  return fileURLToPath(existsSync(built) ? built : new URL('./progress-process-main.ts', import.meta.url));
}

function runtimeConformance(release: string, env: NodeJS.ProcessEnv, run: typeof runtimeCommand): void {
  commandPhase('conformance verification');
  commandWaiting({ what: 'npm run conformance' });
  run('npm', ['run', 'conformance'], release, { ...env, I247_CONFORMANCE_BINARY: join(release, 'tests/fixtures/conformance/i247-built') });
}

export function runtimeRoot(): string {
  if (process.env.HARNESS_RUNTIME) return resolve(process.env.HARNESS_RUNTIME);
  const launcher = process.env.I247_INVOKED_LAUNCHER;
  if (launcher) {
    const parent = dirname(dirname(resolve(launcher)));
    if (existsSync(join(parent, 'current'))) return parent;
    if (existsSync(join(parent, '.verified-runtime.json'))) return dirname(parent);
  }
  return resolve(join(storagePath(join(homedir(), '.local/share')), 'runtime'));
}

function target(path: string): string | null {
  return existsSync(path) ? readlinkSync(path) : null;
}

function switchLink(root: string, name: string, destination: string): void {
  const pending = join(root, `${name}.pending`);
  rmSync(pending, { force: true });
  symlinkSync(destination, pending);
  renameSync(pending, join(root, name));
}

const recoveryJournal = 'decision-recovery.json';
const previousRecord = z.object({ previous: z.string().nullable() });

function restorePrevious(root: string) {
  const path = join(root, recoveryJournal);
  if (!existsSync(path)) return;
  const { previous } = previousRecord.parse(JSON.parse(readFileSync(path, 'utf8')));
  if (previous) switchLink(root, 'previous', previous);
  else rmSync(join(root, 'previous'), { force: true });
  rmSync(path);
}

/** Lend the existing previous-release admission slot to one confirmed legacy checkpoint. */
export async function withRecoveredWriter<T>(root: string, prepare: () => Promise<{ source: string; resume: () => Promise<T> }>) {
  const lock = join(root, '.update-lock');
  mkdirSync(lock);
  try {
    restorePrevious(root);
    const { source, resume } = await prepare();
    const journal = join(root, recoveryJournal);
    const pending = journal + '.pending';
    writeFileSync(pending, JSON.stringify({ previous: target(join(root, 'previous')) }));
    renameSync(pending, journal);
    try {
      switchLink(root, 'previous', source);
      return await resume();
    } finally { restorePrevious(root); }
  } finally { rmSync(lock, { recursive: true }); }
}

/** Source and package releases share the same journal and pointer transaction. */
export function activateRuntime(root: string, stage: ((release: string, current: string | null) => string | null) | null, log: (line: string) => void): boolean {
  root = resolve(root);
  mkdirSync(root, { recursive: true });
  // Exclusive directory lock survives a crash: an operator must inspect before removing it.
  const lock = join(root, '.update-lock');
  mkdirSync(lock);
  try {
    const journal = join(root, 'activation.json');
    const finishActivation = () => {
      if (!existsSync(journal)) return;
      const saved = JSON.parse(readFileSync(journal, 'utf8')) as { from: string | null; to: string };
      if (target(join(root, 'current')) === saved.to && saved.from) switchLink(root, 'previous', saved.from);
      rmSync(journal);
    };
    // Complete an interrupted pointer update before accepting another operation.
    restorePrevious(root);
    finishActivation();
    const current = target(join(root, 'current'));
    const activate = (release: string) => {
      requireActivationPolicy(root, current, release);
      const bin = join(root, 'bin');
      mkdirSync(bin, { recursive: true });
      switchLink(bin, 'i247', '../current/bin/i247');
      writeFileSync(journal, JSON.stringify({ from: current, to: release }));
      switchLink(root, 'current', release);
      finishActivation();
    };
    if (!stage) {
      const previous = target(join(root, 'previous'));
      if (!previous) throw new Error('No previous runtime; install a verified release first');
      activate(previous);
      log(`Runtime restored: ${previous}`);
      return current !== null;
    }
    const release = mkdtempSync(join(root, 'release-'));
    try {
      const message = stage(release, current && resolve(root, current));
      if (message === null) {
        rmSync(release, { recursive: true, force: true });
        return false;
      }
      commandPhase('activate');
      activate(release);
      log(message);
      return current !== null;
    } catch (error) {
      // Activation is committed once current points at this release, even if reporting fails.
      if (target(join(root, 'current')) !== release && target(join(root, 'previous')) !== release) rmSync(release, { recursive: true, force: true });
      throw error;
    }
  } finally { rmSync(lock, { recursive: true }); }
}

function requireActivationPolicy(root: string, current: string | null, proposed: string) {
  const usesExactDecisions = (release: string) => existsSync(resolve(root, release, workflowDecisionPolicyMarker));
  if (current && usesExactDecisions(current) && !usesExactDecisions(proposed)) {
    throw new Error('Target runtime predates the active exact-CI decision policy. The current runtime remains active.');
  }
}

function fetchSourceRevision(release: string, repository: string, ref: string, env: NodeJS.ProcessEnv, run: typeof runtimeCommand) {
  commandPhase('fetch revision');
  run('git', ['init', '--quiet', release], process.cwd(), env);
  run('git', ['check-ref-format', '--allow-onelevel', ref], release, env);
  run('git', ['fetch', '--no-tags', '--depth=1', '--', repository, ref], release, env);
  return run('git', ['rev-parse', '--verify', 'FETCH_HEAD^{commit}'], release, env).trim();
}

export function prepareSourceRelease(release: string, ref: string, env: NodeJS.ProcessEnv, run = runtimeCommand, repository?: string): string {
  commandPhase('resolve revision');
  const sha = repository === undefined
    ? run('git', ['rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`], process.cwd(), env).trim()
    : fetchSourceRevision(release, repository, ref, env, run);
  if (!/^[a-f0-9]{40}$/.test(sha)) throw new Error('Runtime ref did not resolve to a full commit SHA');
  if (repository === undefined) {
    commandPhase('clone');
    run('git', ['clone', '--no-hardlinks', '--no-checkout', '--', process.cwd(), release], process.cwd(), env);
  }
  run('git', ['checkout', '--detach', sha], release, env);
  commandPhase('npm install');
  commandWaiting({ what: 'npm ci' });
  run('npm', ['ci'], release, env);
  return sha;
}

/** Fresh releases never share dependencies with the development checkout or each other. */
export function updateRuntime(action: string, root: string, configPath: string, ref: string, run = runtimeCommand, log = (line: string) => { process.stdout.write(`${line}\n`); }): boolean {
  if (!['harness-install', 'harness-update', 'harness-rollback'].includes(action)) throw new Error('Unknown runtime action');
  const stage = action === 'harness-rollback' ? null : (release: string, current: string | null) => {
    const config = loadConfig(configPath);
    const smoke = config.harnessSmoke;
    if (!smoke?.length) throw new Error('Configure harnessSmoke entries with project, config, issue and pr before updating');
    const manifest = smoke.map(entry => ({ ...entry, config: resolve(dirname(configPath), entry.config) }));
    const env = { ...process.env, MAKEFLAGS: '', MFLAGS: '', MAKELEVEL: '', npm_config_cache: join(release, '.npm-cache') };
    const sha = prepareSourceRelease(release, ref, env, run);
    runtimeConformance(release, env, run);
    commandPhase('smoke verification');
    runtimeSmoke(manifest, release, action === 'harness-install' ? null : current, env, run, log);
    prepareRuntimeState(release, configPath, run);
    writeFileSync(join(release, '.verified-runtime.json'), JSON.stringify({ sha }));
    return `Runtime verified: ${sha} at ${release}`;
  };
  return activateRuntime(root, stage, log);
}
