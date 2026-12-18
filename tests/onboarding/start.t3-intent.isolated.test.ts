import { http, projectedThread, reply } from '../fixtures/runtime/t3-transport.js';
import '../fixtures/onboarding/startup-mocks.js';
import { expect, it, vi } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { stringify } from 'yaml';
import { runCli } from '../../src/cli/cli.js';
import { registerBinding } from '../../src/config/state/bindings.js';
import { coreStore } from '../../src/config/state/core-store.js';
import { setOwnerStop } from '../../src/state/resume.js';
import { bootstrapFileMetadata } from '../../src/onboarding/bootstrap-transport.js';
import { probe } from '../../src/onboarding/process.js';
import { installOrcaFixture, startupProbe, withStartupFixture } from '../fixtures/onboarding/startup.js';

async function invoke(args: string[]) {
  let out = '';
  await runCli(args, text => { out += text; });
  return out;
}

function shell() {
  for (const marker of ['T3CODE_THREAD_ID', 'ORCA_AGENT_SESSION_ID', 'ORCA_TERMINAL_HANDLE']) vi.stubEnv(marker, undefined);
  vi.mocked(probe).mockImplementation(startupProbe('dev'));
  vi.mocked(bootstrapFileMetadata).mockReturnValue({ status: 0, pid: 1, output: [], stdout: '', stderr: '', signal: null });
}

it.each([false, true])('scopes the explicit T3 launch prompt from a plain shell (parent: %s)', async managesChildren => {
  shell();
  await withStartupFixture(async fixture => {
    const args = ['startup', '--ade', 't3', '--config', fixture.path];
    if (managesChildren) {
      fixture.config.roles.dispatcher.permissions.push('task.assign');
      fixture.config.roles.builder = { ...fixture.config.roles.dispatcher, permissions: ['work.submit'] };
      fixture.config.topology = { ...fixture.config.topology, actors: {
        ...fixture.config.topology.actors, builder: { placement: 'delegate', parent: 'dispatcher' },
      } };
      writeFileSync(fixture.path, stringify(fixture.config));
    }
    const before = readFileSync(fixture.path, 'utf8');
    const installation = coreStore(fixture.config).read()!.installation.id;
    const result = JSON.parse(await invoke([...args, '--format', 'json'])) as unknown;
    expect(result).toMatchObject({ step: 'standalone-launch',
      planningHost: { backend: 't3', runtime: 'ready', caller: { backend: null, sessionId: null }, config: fixture.path, installation },
      hostAction: { profile: fixture.config.profiles.worker, clientRequestId: `startup:${installation}:dispatcher` } });
    const plain = await invoke(args);
    expect(plain).toContain('caller: unverified');
    const delegateLaunch = 'Launch task-scoped roles as T3 delegates';
    if (managesChildren) expect(plain).toContain(delegateLaunch);
    else expect(plain).not.toContain(delegateLaunch);
    expect(readFileSync(fixture.path, 'utf8')).toBe(before);
    expect(coreStore(fixture.config).read()?.bindings).toEqual({});
    expect(http.mock.calls.every(([, options]) => options.method === 'GET')).toBe(true);
    writeFileSync(fixture.path, stringify({ ...fixture.config, t3: { environmentId: 'other-t3' } }));
    expect(JSON.parse(await invoke([...args, '--format', 'json'])) as unknown).toMatchObject({ step: 'ade-target' });
  });
});

it('preserves an actual Orca caller and blocks unavailable or held T3 planning', async () => {
  shell();
  await withStartupFixture(async fixture => {
    const orca = installOrcaFixture(fixture.root);
    vi.stubEnv('ORCA_AGENT_SESSION_ID', 'actual-orca');
    const fallback = vi.mocked(probe).getMockImplementation()!;
    vi.mocked(probe).mockImplementation((command, ...args) => command === orca ? JSON.stringify({
      ok: true, result: { runtime: { state: 'ready', reachable: true }, caller: { live: true, orcaSessionId: 'actual-orca' } },
    }) : fallback(command, ...args));
    const args = ['startup', '--ade', 't3', '--config', fixture.path, '--format', 'json'];
    const status = async () => JSON.parse(await invoke(args)) as unknown;
    expect(await status()).toMatchObject({ planningHost: { backend: 't3', caller: { backend: 'orca', sessionId: 'actual-orca' } } });
    reply.descriptor = () => new Response(null, { status: 503 });
    const offline = await status();
    expect(offline).toMatchObject({ step: 'ade-runtime', planningHost: { runtime: 'unknown' } });
    expect(offline).not.toHaveProperty('hostAction');
    setOwnerStop(fixture.config, 'owner-stop:target', 'OWNER STOP');
    expect(await status()).toMatchObject({ step: 'owner-resume' });
    await expect(invoke([...args, '--orca-plan', 'plan.json'])).rejects.toThrow('--orca-plan requires Orca planning');
  });
});

it('carries explicit caller and runtime evidence through T3 schedule readback', async () => {
  shell();
  await withStartupFixture(async fixture => {
    registerBinding(fixture.config, 'dispatcher', 'actual-t3', 'verified host');
    reply.thread = id => Response.json({ projection: { thread: projectedThread(id) } });
    writeFileSync(fixture.path, stringify({ ...fixture.config, scheduling: { command: ['t3'], schedules: {
      ticks: { backend: 't3', owner: 'dispatcher', audience: ['dispatcher'], timing: { kind: 'interval', interval: '5m' }, contents: { kind: 'prompt', prompt: 'Check work' } },
    } } }));
    const args = ['startup', '--config', fixture.path, '--ade', 't3'];
    expect(await invoke(args)).toContain('Local T3 runtime local-t3 is reachable');
    expect(JSON.parse(await invoke([...args, '--format', 'json'])) as unknown).toMatchObject({
      planningHost: { backend: 't3', runtime: 'ready' }, schedules: [{ id: 'ticks' }],
    });
  });
});

it('exposes both planning backends in command help and the input schema', async () => {
  expect(await invoke(['startup', '--help'])).toContain('--ade t3|orca');
  expect(await invoke(['startup', '--schema'])).toMatch(/"enum":\s*\[\s*"t3",\s*"orca"\s*\]/);
});
