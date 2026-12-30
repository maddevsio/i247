import { http, projectedThread, reply } from '../fixtures/runtime/t3-transport.js';
import '../fixtures/onboarding/startup-mocks.js';
import { expect, it, vi } from 'vitest';
import { rmSync, writeFileSync } from 'node:fs';
import { stringify } from 'yaml';
import { runCli } from '../../src/cli/cli.js';
import { coreStore } from '../../src/config/state/core-store.js';
import { registerBinding } from '../../src/config/state/bindings.js';
import { resolvedRoleProfiles } from '../../src/state/owner-profiles.js';
import { bootstrapFileMetadata } from '../../src/onboarding/bootstrap-transport.js';
import { probe } from '../../src/onboarding/process.js';
import * as labelInventory from '../../src/bootstrap/config-labels.js';
import { startupFixture, startupProbe } from '../fixtures/onboarding/startup.js';

function fixture(initialized: boolean) {
  for (const marker of ['T3CODE_THREAD_ID', 'ORCA_AGENT_SESSION_ID', 'ORCA_TERMINAL_HANDLE']) vi.stubEnv(marker, undefined);
  vi.mocked(probe).mockImplementation(startupProbe('dev'));
  vi.mocked(bootstrapFileMetadata).mockReturnValue({ status: 0, pid: 1, output: [], stdout: '', stderr: '', signal: null });
  const target = startupFixture(initialized);
  target.config.roles.dispatcher.permissions.push('config.operational');
  target.config.githubReadiness!.testFixture = true;
  const write = () => writeFileSync(target.path, stringify(target.config));
  write();
  async function invoke(args: string[]) {
    let out = '';
    await runCli([...args, '--config', target.path, '--format', 'json'], text => { out += text; });
    return JSON.parse(out) as unknown;
  }
  return { ...target, write, invoke };
}

it('gates the installed startup command before it offers to launch and rechecks a changed bootstrap profile', async () => {
  const target = fixture(false);
  const labels = vi.spyOn(labelInventory, 'observedLabelNames').mockReturnValue(new Set());
  const actor = ['--role', 'dispatcher', '--session', 'test-operator'];
  const status = () => target.invoke(['startup', '--ade', 't3']);
  const approval = () => ['state', 'approve-profiles', '--value', JSON.stringify(resolvedRoleProfiles(target.config)),
    '--text', 'OWNER explicitly approves these profiles'];
  try {
    await target.invoke(['state', 'initialize', '--value', 'acknowledge-unknown:target', ...actor]);
    await target.invoke(['state', 'resume', '--value', 'owner-resume:target', '--text', 'General OWNER go-ahead', ...actor]);
    expect(await target.invoke(['setup'])).toMatchObject({
      ownerProfiles: { required: true, command: expect.stringContaining('state approve-profiles') as unknown,
        assignments: { dispatcher: { provider: 'codex', model: 'configured', effort: 'high', options: {} } } },
    });
    const pending = await status();
    expect(pending).toMatchObject({ step: 'owner-profiles', checked: expect.stringContaining('"effort":"high"') as unknown });
    expect(pending).not.toHaveProperty('hostAction');
    await expect(target.invoke(approval())).rejects.toThrow('Forbidden: config.operational');
    await target.invoke([...approval(), ...actor]);
    expect(await status()).toMatchObject({ step: 'standalone-launch' });

    target.config.profiles.worker.effort = 'xhigh';
    target.write();
    const changed = await status();
    expect(changed).toMatchObject({ step: 'owner-profiles', checked: expect.stringMatching(/dispatcher: approved .*"effort":"high".*current .*"effort":"xhigh"/) as unknown });
    expect(changed).not.toHaveProperty('hostAction');
    await target.invoke([...approval(), ...actor]);
    expect(await status()).toMatchObject({ step: 'standalone-launch', hostAction: { profile: { effort: 'xhigh' } } });
    registerBinding(target.config, 'dispatcher', 'working-t3', 'verified initial host');
    reply.thread = id => Response.json({ projection: { thread: projectedThread(id) } });
    target.config.profiles.worker.effort = 'medium';
    target.write();
    const completed = await status();
    expect(completed).toMatchObject({ step: 'scheduling' });
    expect(completed).not.toHaveProperty('prompt');
    expect(coreStore(target.config).read()?.ownerProfiles?.approval?.assignments.dispatcher.effort).toBe('xhigh');
    expect(http.mock.calls.every(([, options]) => options.method === 'GET')).toBe(true);
  } finally {
    labels.mockRestore();
    target.remove();
  }
});

it.each([false, true])('continues a working upgrade after a profile edit (voluntary approval: %s)', async voluntarilyApproved => {
  const target = fixture(true);
  try {
    registerBinding(target.config, 'dispatcher', 'working-t3', 'verified host');
    reply.thread = id => Response.json({ projection: { thread: projectedThread(id) } });
    if (voluntarilyApproved) {
      await target.invoke(['state', 'approve-profiles', '--role', 'dispatcher', '--session', 'test-operator',
        '--value', JSON.stringify(resolvedRoleProfiles(target.config)), '--text', 'OWNER voluntarily approves the working profile']);
    }
    target.config.profiles.worker.effort = 'xhigh';
    target.write();
    const result = await target.invoke(['startup', '--ade', 't3']);
    expect(result).toMatchObject({ step: 'scheduling' });
    expect(result).not.toHaveProperty('prompt');
    expect(coreStore(target.config).read()?.ownerProfiles?.approval?.assignments.dispatcher.effort).toBe(voluntarilyApproved ? 'high' : undefined);
  } finally {
    target.remove();
  }
});


it.each([
  ['bindings', true, 'standalone-launch'],
  ['bindings', false, 'owner-profiles'],
  ['all', true, 'owner-profiles'],
] as const)('preserves approval lifecycle across %s reset (bootstrap completed: %s)', async (selection, completed, expected) => {
  const target = fixture(false);
  const mutate = (...args: string[]) => target.invoke(['state', ...args, '--role', 'dispatcher', '--session', 'operator']);
  const initialize = () => mutate('initialize', '--value', 'acknowledge-unknown:target');
  const resume = () => mutate('resume', '--value', 'owner-resume:target', '--text', 'OWNER resumes');
  const startup = () => target.invoke(['startup', '--ade', 't3']);
  const store = coreStore(target.config);
  const pid = 999999999;
  let stopped = false;
  const kill = process.kill.bind(process);
  const observation = vi.spyOn(process, 'kill').mockImplementation((id, signal) => {
    if (id !== pid) return kill(id, signal);
    if (stopped) throw Object.assign(new Error('Stopped fixture process'), { code: 'ESRCH' });
    return true;
  });
  try {
    await initialize();
    await resume();
    await mutate('approve-profiles', '--value', JSON.stringify(resolvedRoleProfiles(target.config)), '--text', 'OWNER approves high');
    if (completed) {
      registerBinding(target.config, 'dispatcher', 'working-t3', 'verified initial host');
      reply.thread = id => Response.json({ projection: { thread: projectedThread(id) } });
      expect(await startup()).toMatchObject({ step: 'scheduling' });
    }
    await mutate('guard', '--key', 'fixture', '--value', String(pid), '--text', 'Observed fixture process');
    stopped = true;
    await mutate('stop', '--value', 'owner-stop:target', '--text', 'OWNER stops for reset');
    await mutate('reconcile', '--value', 'external-obligations-reconciled', '--text', 'No external fixture obligations');
    expect(await mutate('reset', '--key', selection, '--apply', '--value', `destroy:target:${selection}`)).toMatchObject({ applied: true });
    if (selection === 'all') {
      expect(await startup()).toMatchObject({ step: 'state' });
      await initialize();
    }
    expect(await startup()).toMatchObject({ step: 'owner-resume' });
    target.config.profiles.worker.effort = 'xhigh';
    target.write();
    await resume();
    expect(await startup()).toMatchObject({ step: expected });
    expect(store.read()?.ownerProfiles?.approval?.assignments.dispatcher.effort).toBe('high');
  } finally {
    observation.mockRestore();
    rmSync(store.directory + '.snapshot', { recursive: true, force: true });
    target.remove();
  }
});
