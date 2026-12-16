import { loadConfig } from '../config/file.js';
import { commandPhase, commandWaiting } from '../platform/command-progress.js';
import { dirname, join, resolve } from 'node:path';
import { writeFileSync } from 'node:fs';
import { activateRuntime, runtimeCommand } from './activation.js';
import { runtimeSmoke } from './smoke.js';

export { activateRuntime, runtimeCommand, runtimeRoot } from './activation.js';

function runtimeConformance(release: string, env: NodeJS.ProcessEnv, run: typeof runtimeCommand): void {
  commandPhase('conformance verification');
  commandWaiting({ what: 'npm run conformance' });
  run('npm', ['run', 'conformance'], release, { ...env, I247_CONFORMANCE_BINARY: join(release, 'tests/fixtures/conformance/i247-built') });
}

/** Fresh releases never share dependencies with the development checkout or each other. */
export function installFromSource(root: string, configPath: string, ref: string, run = runtimeCommand, log = (line: string) => { process.stdout.write(`${line}\n`); }): void {
  const stage = (release: string, current: string | null) => {
    const config = loadConfig(configPath);
    const smoke = config.runtimeSmoke;
    if (!smoke?.length) throw new Error('Configure runtimeSmoke entries with project, config, issue and pr before updating');
    const manifest = smoke.map(entry => ({ ...entry, config: resolve(dirname(configPath), entry.config) }));
    const env = { ...process.env, MAKEFLAGS: '', MFLAGS: '', MAKELEVEL: '', npm_config_cache: join(release, '.npm-cache') };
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
    runtimeSmoke(manifest, release, current, env, run, log);
    writeFileSync(join(release, '.verified-runtime.json'), JSON.stringify({ sha }));
    return `Runtime verified: ${sha} at ${release}`;
  };
  activateRuntime(root, stage, log);
}
