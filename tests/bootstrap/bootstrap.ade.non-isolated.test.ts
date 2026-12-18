import { initializedInstallation } from '../fixtures/configuration/state-installation.js';
import { mkdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { resolveCaller } from '../../src/ade/caller.js';
import * as processes from '../../src/onboarding/process.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { expect, it, vi } from 'vitest';
import { configuration } from '../fixtures/fixture.js';
import { deliveryWorkflowFixture } from '../fixtures/config-fixture.js';
import { startupContext, readStartupBriefing } from '../../src/bootstrap/bootstrap.js';
import { registerBinding } from '../../src/config/state/bindings.js';
import { coreStore } from '../../src/config/state/core-store.js';
import type { Caller } from '../../src/ade/caller.js';
import { runVerbCommand } from '../../src/cli/verb-cli.js';

it('renders the same configured destination for each caller and retains T3 launch fields', () => {
  const config = configuration();
  config.workflow = deliveryWorkflowFixture();
  config.supervisor = { threadId: 'registered-t3' };
  const t3 = readStartupBriefing(startupContext(config, 'coordinator', config.id, undefined, undefined, false,
    { backend: 't3', sessionId: 'caller' }));
  expect(t3.communication).toContain('t3_thread_send for registered-t3');
  expect(t3.launch[0]?.hostTool).toBe('delegate_task');

  const orca = readStartupBriefing(startupContext(config, 'coordinator', config.id, undefined, undefined, false,
    { backend: 'orca', sessionId: 'caller', send: '/orca-ide' }));
  expect(orca.communication).toContain('in its registered T3 session');
  expect(orca.communication).toContain('registered-t3');
  expect(orca.launch[0]).not.toHaveProperty('hostTool');
  expect(orca.permissions).toEqual(t3.permissions);
});

it('uses neutral role guidance when no supervising actor is configured', () => {
  const config = configuration();
  delete config.supervisor;
  const supervisor = config.roles.supervisor;
  supervisor.permissions = supervisor.permissions.filter(permission => permission !== 'supervision.read');
  const source = startupContext(config, 'coordinator', config.id, undefined, undefined, false,
    { backend: null, sessionId: null });
  expect(readStartupBriefing(source).communication).toContain('Confirm the registered recipient for supervising role before sending.');
});

it('requires an explicit trusted session before starting a task even with a propagated marker', () => {
  const old = process.env.T3CODE_THREAD_ID;
  process.env.T3CODE_THREAD_ID = 'caller';
  try {
    expect(() => runVerbCommand('task-start', { config: 'unused.yaml', project: 'example', role: 'implementer', issue: '8' },
      ['task-start'], () => {})).toThrow('Verb requires configured project, trusted role/session');
  } finally {
    if (old === undefined) delete process.env.T3CODE_THREAD_ID;
    else process.env.T3CODE_THREAD_ID = old;
  }
});


it('routes actual startup briefings using the recipient backend and role binding', () => {
  const config = configuration();
  config.workflow = deliveryWorkflowFixture();
  delete config.supervisor;
  coreStore(config).initialize();
  registerBinding(config, 'coordinator', 'orca-coordinator', 'verified chat fixture', undefined,
    { backend: 'orca', sessionId: 'orca-coordinator', surface: 'chat' });
  registerBinding(config, 'supervisor', 'orca-supervisor', 'verified chat fixture', undefined,
    { backend: 'orca', sessionId: 'orca-supervisor', surface: 'chat' });
  const orca = { backend: 'orca', sessionId: 'caller', send: '/orca-ide' } as const;
  const brief = (role: string, caller: Caller) =>
    readStartupBriefing(startupContext(config, role, config.id, undefined, undefined, false, caller)).communication;
  expect(brief('implementer', orca)).toContain("`'/orca-ide' agent send 'orca-coordinator' '<message>' --environment local`");
  expect(brief('coordinator', orca)).toContain("`'/orca-ide' agent send 'orca-supervisor' '<message>' --environment local`");
  expect(brief('implementer', { backend: 't3', sessionId: 'caller' })).toContain('registered native chat orca-coordinator');
  expect(brief('implementer', { backend: null, sessionId: null })).toContain('using its registered session');
  expect(brief('implementer', { ...orca, send: false })).toContain('verify the Orca messaging capability');

  config.supervisor = { threadId: 'legacy-override' };
  expect(brief('coordinator', { backend: 't3', sessionId: 'caller' })).toContain('t3_thread_send for legacy-override');
});

it('keeps the configured task scope and names the actual supervised worker launch', () => {
  const config = configuration();
  const brief = (role: string, caller: Caller) =>
    readStartupBriefing(startupContext(config, role, config.id, undefined, undefined, false, caller));
  const neutral = brief('implementer', { backend: null, sessionId: null });
  expect(neutral.threadTitles).toContain('Run implementer as a task-scoped role under coordinator after assignment.');
  expect(neutral.executionTopology.current.placement).toBe('delegate');
  const t3 = brief('coordinator', { backend: 't3', sessionId: 'thread' });
  expect(t3.threadTitles).toContain('as a T3 delegate');
});

it('uses the verified Orca shim for a supervised worker in an isolated checkout', () => {
  const directory = temporaryDirectory('orca briefing ');
  const shim = join(directory.path, 'orca', 'linux-orca-cli-shim', 'orca-ide');
  mkdirSync(dirname(shim), { recursive: true });
  writeFileSync(shim, '', { mode: 0o700 });
  vi.stubEnv('XDG_CONFIG_HOME', directory.path);
  vi.stubEnv('PATH', '');
  vi.stubEnv('ORCA_CLI_COMMAND', undefined);
  vi.stubEnv('ORCA_AGENT_SESSION_ID', 'chat');
  vi.stubEnv('ORCA_TERMINAL_HANDLE', undefined);
  vi.stubEnv('T3CODE_THREAD_ID', undefined);
  const probe = vi.spyOn(processes, 'probe').mockReturnValueOnce(JSON.stringify({
    ok: true, result: { runtime: { state: 'ready', reachable: true }, caller: { live: true, orcaSessionId: 'chat' } },
  })).mockReturnValueOnce(undefined);
  try {
    const config = configuration();
    const caller = resolveCaller();
    expect(caller).toEqual({ backend: 'orca', sessionId: 'chat', send: false });
    expect(probe.mock.calls.every(([executable]) => executable === shim)).toBe(true);
    const render = () => readStartupBriefing(startupContext(config, 'coordinator', config.id, '/work/project files/i247.yaml', undefined, false, caller)).threadTitles;
    const guidance = render();
    expect(guidance).toContain(`'${shim}' orchestration worker-start --task <orca-task-id> --agent <agent> --worktree new-child --base-branch <approved-base>`);
    expect(guidance).toContain("i247 task-status --config '/work/project files/i247.yaml'");
    expect(guidance).toContain('id:<task-worktree-id>');
    expect(guidance).not.toMatch(/subagent|--worktree current/);
    unlinkSync(shim);
    expect(render()).toContain('Report the limitation if it is unavailable.');
  } finally {
    probe.mockRestore();
    vi.unstubAllEnvs();
    directory.remove();
  }
});

it('routes supervisor relay to the registered coordinator while retaining the caller recovery procedure', () => {
  const { config } = initializedInstallation();
  config.workflow = deliveryWorkflowFixture();
  const t3 = { backend: 't3', sessionId: 'verified-supervisor' } as const;
  const briefing = () => readStartupBriefing(startupContext(config, 'supervisor', config.id, undefined, undefined, false, t3));
  const relay = () => briefing().communicationRules.find(rule => rule.id === 'relay')?.text;
  expect(relay()).toContain('Confirm the registered recipient for coordinator');
  registerBinding(config, 'coordinator', 'orca-coordinator', 'observed chat', undefined,
    { backend: 'orca', sessionId: 'orca-coordinator', surface: 'chat' });
  expect(relay()).toContain('Contact coordinator from Orca in its registered native chat orca-coordinator');
  expect(relay()).not.toContain('t3_thread_send');
  expect(briefing().communicationWorkaround).toContain('t3_thread_send');
  config.scheduling = { ...config.scheduling!, threads: { coordinator: 'stale-t3-pin' } };
  expect(relay()).toContain('Reconcile the configured and registered bindings for coordinator before sending.');
  expect(relay()).not.toMatch(/stale-t3-pin|orca-coordinator|t3_thread_send|agent send/);
  for (const caller of [t3, { backend: 'orca', sessionId: 'chat', send: false }] as const) {
    const supervisor = readStartupBriefing(startupContext(config, 'supervisor', config.id, undefined, undefined, false, caller));
    expect(supervisor.threadTitles).toContain('Run supervisor as a standalone role.');
    expect(supervisor.threadTitles).not.toMatch(/child|delegate|task-start|worker-start|next-alias/);
  }
});
