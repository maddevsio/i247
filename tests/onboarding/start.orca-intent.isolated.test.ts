import { asymmetric } from '../fixtures/assertions/asymmetric.js';
import '../fixtures/onboarding/startup-mocks.js';
import { afterEach, expect, it, vi } from 'vitest';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runCli } from '../../src/cli/cli.js';
import { setOwnerStop } from '../../src/state/resume.js';
import { coreStore } from '../../src/config/state/core-store.js';
import { probe } from '../../src/onboarding/process.js';
import { withStartupFixture } from '../fixtures/onboarding/startup.js';

const read = vi.mocked(probe);
const ready = JSON.stringify({ ok: true, result: { runtime: { state: 'ready', reachable: true } } });
const configFlag = (path: string) => ['--config', path];

afterEach(() => { vi.resetAllMocks(); vi.unstubAllEnvs(); });

async function invoke(...args: string[]) {
  let output = '';
  await runCli(args, text => { output += text; });
  return output;
}

function advertiseOrca(root: string, session = 'chat') {
  const exe = join(root, 'orca-ide');
  writeFileSync(exe, '', { mode: 0o700 });
  vi.stubEnv('ORCA_CLI_COMMAND', exe);
  vi.stubEnv('ORCA_AGENT_SESSION_ID', session);
  vi.stubEnv('ORCA_TERMINAL_HANDLE', undefined);
  vi.stubEnv('T3CODE_THREAD_ID', undefined);
  return exe;
}

it('offers explicit Orca planning without trusting the chat marker or probing another host operation', async () => {
  await withStartupFixture(async fixture => {
    const exe = advertiseOrca(fixture.root);
    const path = join(fixture.root, 'selected config.yaml');
    renameSync(fixture.path, path);
    const before = readFileSync(path, 'utf8');
    read.mockReturnValue(ready);
    const hello = JSON.parse(await invoke('hello', ...configFlag(path), '--format', 'json')) as unknown;
    expect(hello).toMatchObject({
      route: 'startup', ade: null, adeObservation: 'Local Orca runtime is ready. Caller identity is unverified.',
      next: `i247 startup --ade orca --config '${path}'`,
    });
    const explicit = ['startup', '--ade', 'orca', ...configFlag(path)];
    expect(await invoke(...explicit)).toContain('caller: unverified');
    const result = JSON.parse(await invoke(...explicit, '--format', 'json')) as unknown;
    expect(result).toMatchObject({
      step: 'ade', checked: asymmetric.stringContaining('Orca role launch guidance is unavailable'),
      orca: { caller: 'unverified', runtime: 'ready', config: path },
      next: `i247 state status --config '${path}'`,
    });
    expect(result).not.toHaveProperty('hostAction');
    expect(read.mock.calls.map(([command, args]) => [command, args])).toEqual(
      Array.from({ length: 3 }, () => [exe, ['status', '--environment', 'local', '--json']]),
    );
    expect(readFileSync(path, 'utf8')).toBe(before);
    const cwd = process.cwd();
    try {
      process.chdir(fixture.root);
      expect(await invoke('startup', '--ade', 'orca')).toContain(`next: i247 setup --config '${fixture.path}'`);
    } finally { process.chdir(cwd); }
  });
});

it('keeps unavailable runtime evidence unknown and preserves STOP for explicit inspection', async () => {
  await withStartupFixture(async fixture => {
    advertiseOrca(fixture.root);
    const explicit = ['startup', '--ade', 'orca', ...configFlag(fixture.path), '--format', 'json'];
    const offline = JSON.parse(await invoke(...explicit)) as unknown;
    expect(offline).toMatchObject({ step: 'ade-runtime', orca: { caller: 'unverified', runtime: 'unknown' } });
    expect(offline).not.toHaveProperty('hostAction');
    const missing = join(fixture.root, 'missing.yaml');
    expect(JSON.parse(await invoke('startup', '--ade', 'orca', ...configFlag(missing), '--format', 'json'))).toMatchObject({
      step: 'config', next: `i247 setup --config '${missing}'`, orca: { config: missing },
    });
    setOwnerStop(fixture.config, `owner-stop:${fixture.config.id}`, 'OWNER STOP');
    read.mockReturnValue(ready);
    expect(JSON.parse(await invoke(...explicit))).toMatchObject({
      step: 'owner-resume', orca: { caller: 'unverified', runtime: 'ready' },
    });
    expect(coreStore(fixture.config).read()?.stop?.active).toBe(true);
  });
});

it('leaves the default route neutral for conflicting indicators and diagnostics without caller readback', async () => {
  await withStartupFixture(async fixture => {
    advertiseOrca(fixture.root);
    vi.stubEnv('T3CODE_THREAD_ID', 'other');
    const path = join(fixture.root, "selected 'config'.yaml");
    renameSync(fixture.path, path);
    const config = configFlag(path);
    const retry = String.raw`i247 startup --config '${fixture.root}/selected '\''config'\''.yaml'`;
    expect(await invoke('hello', ...config)).toContain(`next: ${retry}`);
    const startup = JSON.parse(await invoke('startup', ...config, '--format', 'json')) as unknown;
    expect(startup).toMatchObject({ step: 'ade-caller', next: retry });
    expect(read).not.toHaveBeenCalled();
    vi.stubEnv('T3CODE_THREAD_ID', undefined);
    read.mockReturnValue(ready);
    expect(await invoke('diagnostics', ...config)).toContain('Orca did not confirm the advertised live native chat');
    expect(read).toHaveBeenCalledTimes(1);
    advertiseOrca(fixture.root, 'orca_session_id:');
    expect(await invoke('hello', ...config)).toContain(`next: ${retry}`);
  });
});
