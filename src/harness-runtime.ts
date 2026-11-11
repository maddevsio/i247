import { mkdirSync, mkdtempSync, readFileSync, readlinkSync, renameSync, rmSync, symlinkSync, existsSync, writeFileSync } from 'node:fs';
import { resolve, join, dirname } from 'node:path';
import { homedir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { loadConfig } from './config-file.js';

/** All external execution is bounded here; callers may replace the process boundary. */
export function runtimeCommand(command: string, args: string[], cwd: string, env: NodeJS.ProcessEnv): string {
  const result = spawnSync(command, args, { cwd, env, encoding: 'utf8', timeout: 1200000, maxBuffer: 16 * 1024 * 1024 });
  if (result.error || result.status !== 0) throw new Error(`Runtime command failed: ${command} ${args[0]}`);
  return result.stdout;
}

export function runtimeRoot(): string {
  return resolve(process.env.HARNESS_RUNTIME ?? join(homedir(), '.local/share/project-24-7/runtime'));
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
      const sha = run('git', ['rev-parse', '--verify', `${ref}^{commit}`], process.cwd(), env).trim();
      if (!/^[a-f0-9]{40}$/.test(sha)) throw new Error('Runtime ref did not resolve to a full commit SHA');
      run('git', ['clone', '--no-hardlinks', '--no-checkout', '--', process.cwd(), release], process.cwd(), env);
      run('git', ['checkout', '--detach', sha], release, env);
      run('npm', ['ci'], release, env);
      const catalog = JSON.parse(readFileSync(join(release, 'src/commands.json'), 'utf8')) as { name: string }[];
      const sandbox = join(release, '.smoke');
      mkdirSync(sandbox);
      const smokeEnv: NodeJS.ProcessEnv = { ...env, HOME: sandbox, CODEX_HOME: join(sandbox, 'codex'), CLAUDE_CONFIG_DIR: join(sandbox, 'claude'), XDG_CONFIG_HOME: sandbox, XDG_CACHE_HOME: sandbox, XDG_STATE_HOME: sandbox, TMPDIR: sandbox };
      // gh retains read-only access through its existing authenticated configuration.
      smokeEnv.GH_CONFIG_DIR = process.env.GH_CONFIG_DIR ?? join(homedir(), '.config/gh');
      for (const entry of manifest) {
        const selected = loadConfig(entry.config);
        if (!selected.projects[entry.project] || selected.capacitySource) throw new Error('Smoke requires a configured project and built-in read-only capacity source');
        const args = ['--import', 'tsx', 'src/main.ts', '--config', entry.config];
        const projectArgs = ['--project', entry.project];
        const selectors: Record<string, string[]> = {
          briefing: [...projectArgs, '--role', selected.topology.coordinator],
          'task-status': [...projectArgs, '--issue', String(entry.issue)],
          'pr-status': [...projectArgs, '--pr', String(entry.pr), '--issue', String(entry.issue)],
          capacity: ['--role', selected.topology.coordinator, '--session', 'runtime-smoke'],
          board: projectArgs,
        };
        for (const name of ['briefing', 'task-status', 'pr-status', 'capacity', 'board']) {
          if (!catalog.some(command => command.name === name)) {
            if (name !== 'board') throw new Error(`Smoke command unavailable: ${name}`);
            log('board: not provided by this revision');
            continue;
          }
          run('node', [...args, ...selectors[name], name], release, smokeEnv);
        }
      }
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
