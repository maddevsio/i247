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

/** All external execution is bounded here; callers may replace the process boundary. */
export function runtimeCommand(command: string, args: string[], cwd: string, env: NodeJS.ProcessEnv): string {
  const npm = command === 'npm';
  const resolved = cliCommand([command, ...args]);
  const executable = npm ? process.execPath : resolved[0];
  const parameters = npm ? ['--experimental-strip-types', '--disable-warning=ExperimentalWarning', progressEntry(), command, ...args] : resolved.slice(1);
  const result = spawnSync(executable, parameters, { cwd, env: { ...nodeEnvironment(env), I247_QUIET_PROGRESS: progressQuiet() ? '1' : '0' }, ...(npm ? { stdio: ['ignore', 'pipe', 'inherit'] as const } : {}), encoding: 'utf8', timeout: 1200000, maxBuffer: 16 * 1024 * 1024 });
  if (result.error || result.status !== 0) throw new Error(`Runtime command failed: ${command} ${args[0]}`);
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

/** Fresh releases never share dependencies with the development checkout or each other. */
export function updateRuntime(action: string, root: string, configPath: string, ref: string, run = runtimeCommand, log = (line: string) => { process.stdout.write(`${line}\n`); }): void {
  if (!['harness-install', 'harness-update', 'harness-rollback'].includes(action)) throw new Error('Unknown runtime action');
  mkdirSync(root, { recursive: true });
  // Exclusive directory lock survives a crash: an operator must inspect before removing it.
  const lock = join(root, '.update-lock');
  mkdirSync(lock);
  try {
    mkdirSync(join(root, 'bin'), { recursive: true });
    const entry = join(root, 'bin/i247');
    rmSync(entry, { force: true });
    symlinkSync('../current/bin/i247', entry);
    const journal = join(root, 'activation.json');
    const finishActivation = () => {
      if (!existsSync(journal)) return;
      const saved = JSON.parse(readFileSync(journal, 'utf8')) as { from: string | null; to: string };
      if (target(join(root, 'current')) === saved.to && saved.from) switchLink(root, 'previous', saved.from);
      rmSync(journal);
    };
    // Complete an interrupted pointer update before accepting another operation.
    finishActivation();
    const current = target(join(root, 'current'));
    if (action === 'harness-rollback') {
      const previous = target(join(root, 'previous'));
      if (!previous) throw new Error('No previous runtime; install a verified release first');
      writeFileSync(journal, JSON.stringify({ from: current, to: previous }));
      switchLink(root, 'current', previous);
      finishActivation();
      log(`Runtime restored: ${previous}`);
      return;
    }
    const config = loadConfig(configPath);
    const smoke = config.harnessSmoke;
    if (!smoke?.length) throw new Error('Configure harnessSmoke entries with project, config, issue and pr before updating');
    const manifest = smoke.map(entry => ({ ...entry, config: resolve(dirname(configPath), entry.config) }));
    const release = mkdtempSync(join(root, 'release-'));
    const env = { ...process.env, MAKEFLAGS: '', MFLAGS: '', MAKELEVEL: '', npm_config_cache: join(release, '.npm-cache') };
    try {
      commandPhase('resolve revision');
      const sha = run('git', ['rev-parse', '--verify', `${ref}^{commit}`], process.cwd(), env).trim();
      if (!/^[a-f0-9]{40}$/.test(sha)) throw new Error('Runtime ref did not resolve to a full commit SHA');
      commandPhase('clone');
      run('git', ['clone', '--no-hardlinks', '--no-checkout', '--', process.cwd(), release], process.cwd(), env);
      run('git', ['checkout', '--detach', sha], release, env);
      commandPhase('npm install');
      commandWaiting({ what: 'npm ci' });
      run('npm', ['ci'], release, env);
      runtimeConformance(release, env, run);
      commandPhase('smoke verification');
      runtimeSmoke(manifest, release, action === 'harness-update' && current ? resolve(root, current) : null, env, run, log);
      commandPhase('activate');
      writeFileSync(join(release, '.verified-runtime.json'), JSON.stringify({ sha }));
      writeFileSync(journal, JSON.stringify({ from: current, to: release }));
      switchLink(root, 'current', release);
      finishActivation();
      log(`Runtime verified: ${sha} at ${release}`);
    } catch (error) {
      // Activation is committed once current points at this release, even if reporting fails.
      if (target(join(root, 'current')) !== release && target(join(root, 'previous')) !== release) rmSync(release, { recursive: true, force: true });
      throw error;
    }
  } finally { rmSync(lock, { recursive: true }); }
}
