import { posix } from 'node:path';
import { runInNewContext } from 'node:vm';
import { expect, it, vi } from 'vitest';
import { workspaceChatReuseBlock } from '../../../src/ade/orca/startup-chat-reuse.js';
import { caller, configure, fixture, host, role, startup, startupFromHello, timerId as automationId, workspace } from '../../fixtures/onboarding/startup-native.js';
import { coreStore } from '../../../src/config/state/core-store.js';

const automation = { id: automationId, workspaceId: workspace, workspaceMode: 'existing', enabled: false,
  surface: 'terminal', reuseSession: false };
const matching = { ...automation, surface: 'chat', reuseSession: true };
const owner = { kind: 'workspace', id: workspace };
const status = { app: { running: true, pid: 12 }, runtime: { reachable: true, appVersion: '1.4.312', runtimeId: 'runtime' } };

function renderFor(platform: NodeJS.Platform, cli: string) {
  const original = process.platform;
  Object.defineProperty(process, 'platform', { value: platform });
  try { return workspaceChatReuseBlock(cli, automationId, workspace); }
  finally { Object.defineProperty(process, 'platform', { value: original }); }
}

function scriptFrom(block: string) {
  return block.split("<<'NODE'\n")[1].split('\nNODE\n')[0];
}

function harness(platform: 'linux' | 'darwin' = 'linux', generated?: string) {
  const cli = "/opt/Orca's install/orca-ide";
  const client = '/opt/Orca install/client.js';
  const block = generated ?? renderFor(platform, cli);
  const state = { automation: { ...automation }, owner: owner as typeof owner | undefined, runtimeId: 'runtime',
    applyUpdate: true, withStatus: [status, status], failPath: false, capability: true, refuseUpdate: false, requestRuntimeId: 'runtime' };
  const execFileSync = vi.fn(() => JSON.stringify({ ok: true, result: state.withStatus.shift() }));
  const realpathSync = vi.fn((path: string) => {
    if (state.failPath) throw Error('client path missing');
    return path;
  });
  const call = vi.fn(async (method: string, params: object, options: {
    requestSelection: { paramsForStatus: (input: object) => object };
  }) => {
    expect(options.requestSelection.paramsForStatus({ runtimeId: state.requestRuntimeId })).toBe(params);
    if (!state.capability || (method === 'automation.update' && state.refuseUpdate)) return { ok: false };
    if (method === 'automation.update' && state.applyUpdate) state.automation = { ...matching };
    return { ok: true, _meta: { runtimeId: state.runtimeId },
      result: { automation: state.automation, owner: state.owner } };
  });
  const log = vi.fn();
  const error = vi.fn();
  const warn = vi.fn();
  const proc = { argv: ['node', '-', cli, client, automationId, workspace], exitCode: 0 };
  const modules = {
    'node:child_process': { execFileSync },
    'node:fs': { realpathSync },
    'node:path': posix,
    [client]: { RuntimeClient: class { call = call; } },
  };
  const execute = () => runInNewContext(scriptFrom(block), {
    process: proc, console: { log, error, warn }, require: (name: keyof typeof modules) => modules[name],
  }) as Promise<void>;
  return { state, block, cli, client, execFileSync, realpathSync, call, log, error, warn, proc, execute };
}

it.each([
  ['1.4.311', ['Warning: Orca Desktop 1.4.311 is below the compatibility baseline of 1.4.312. Continuing with runtime checks.']],
  ['1.4.312', []],
  ['1.4.316', []],
  [undefined, []],
  ['dev', []],
] as const)('sets and reads back Chat + Reuse with version %s', async (appVersion, warnings) => {
  const h = harness();
  const reported = { ...status, runtime: { ...status.runtime, appVersion } };
  h.execFileSync.mockReturnValue(JSON.stringify({ ok: true, result: reported }));
  await h.execute();
  expect(h.warn.mock.calls.flat()).toEqual(warnings);
  expect(h.error).not.toHaveBeenCalled();
  expect(h.log).toHaveBeenCalledExactlyOnceWith(JSON.stringify({
    id: automationId, workspaceId: workspace, surface: 'chat', reuseSession: true, enabled: false,
  }));
});

it.each(['linux', 'darwin'] as const)('renders and runs one shared constrained script for %s', async platform => {
  const h = harness(platform);
  expect(h.block).toContain(String.raw`node - '/opt/Orca'\''s install/orca-ide'`);
  expect(h.block).toContain("<<'NODE'");

  await h.execute();
  expect(h.realpathSync).toHaveBeenCalledExactlyOnceWith(h.client);
  expect(h.execFileSync).toHaveBeenCalledTimes(2);
  expect(h.execFileSync).toHaveBeenCalledWith(h.cli, ['status', '--environment', 'local', '--json'], { encoding: 'utf8', timeout: 15000 });
  expect(h.call.mock.calls.map(([method, params]) => [method, params])).toEqual([
    ['automation.show', { id: automationId }],
    ['automation.update', { id: automationId, expectedOwner: owner, updates: { launchSetupPatch: { surface: 'chat' }, reuseSession: true } }],
    ['automation.show', { id: automationId }],
  ]);
  expect(h.log).toHaveBeenCalledExactlyOnceWith(JSON.stringify({ id: automationId, workspaceId: workspace, surface: 'chat', reuseSession: true, enabled: false }));

  h.call.mockClear();
  h.execFileSync.mockClear();
  h.state.withStatus = [status];
  h.state.owner = undefined;
  await h.execute();
  expect(h.execFileSync).toHaveBeenCalledTimes(1);
  expect(h.call.mock.calls.map(([method, params]) => [method, params])).toEqual(Array.from({ length: 2 }, () => ['automation.show', { id: automationId }]));
  expect(h.error).not.toHaveBeenCalled();
});

it.each([
  ['bad path', (h: ReturnType<typeof harness>) => { h.state.failPath = true; }, 'client path missing'],
  ['relative path', (h: ReturnType<typeof harness>) => { h.proc.argv[3] = 'client.js'; }, 'absolute runtime client path'],
  ['runtime fence changed', (h: ReturnType<typeof harness>) => { h.state.requestRuntimeId = 'other'; }, 'changed before the native request'],
  ['runtime mismatch', (h: ReturnType<typeof harness>) => { h.state.runtimeId = 'other'; }, 'did not reach the verified Orca runtime'],
  ['unreachable runtime', (h: ReturnType<typeof harness>) => { h.state.withStatus[0] = { ...status, runtime: { ...status.runtime, reachable: false } }; }, 'reachable local Orca runtime'],
  ['unavailable native capability', (h: ReturnType<typeof harness>) => { h.state.capability = false; }, 'Orca refused automation.show'],
  ['owner missing', (h: ReturnType<typeof harness>) => { h.state.owner = undefined; }, 'no owner receipt'],
  ['desktop restarted', (h: ReturnType<typeof harness>) => { h.state.withStatus[1] = { ...status, app: { ...status.app, pid: 13 } }; }, 'changed before the update'],
])('refuses %s without writing', async (_label, setup, message) => {
  const h = harness();
  setup(h);
  await h.execute();
  expect(h.proc.exitCode).toBe(1);
  expect(h.error).toHaveBeenCalledWith(expect.stringContaining(message));
  expect(h.error).toHaveBeenCalledWith(expect.stringMatching(
    /confirm the exact existing Workspace Automation, its workspace, ownership and disabled state.*inspect and reconcile it before editing.*Once confirmed, use Open in → Chat.*keep the automation disabled/,
  ));
  expect(h.call.mock.calls.every(([method]) => method === 'automation.show')).toBe(true);
  expect(h.log).not.toHaveBeenCalled();
});

it.each([{ id: 'other' }, { workspaceId: 'other' }, { workspaceMode: 'new' }, { enabled: true }, { bot: { id: 'bot' } }])('refuses the wrong saved target %j', async observed => {
  const h = harness();
  Object.assign(h.state.automation, observed);
  await h.execute();
  expect(h.error).toHaveBeenCalledWith(expect.stringContaining('Expected the exact disabled workspace automation.'));
  expect(h.call).toHaveBeenCalledExactlyOnceWith('automation.show', { id: automationId }, expect.any(Object));
});

it('refuses incomplete readback after the update', async () => {
  const h = harness();
  h.state.applyUpdate = false;
  await h.execute();
  expect(h.error).toHaveBeenCalledWith(expect.stringContaining('Could not verify Chat + Reuse on the saved automation.'));
  expect(h.call).toHaveBeenCalledTimes(3);
  expect(h.log).not.toHaveBeenCalled();
});

function saveWorkspaceTimer(surface: string) {
  configure('ade');
  const installation = coreStore(fixture.config).read()!.installation.id;
  host.timers = [{ id: automationId, name: `i247:${installation}:${role}` }];
  host.readback.surface = surface;
}

it('executes the fallback generated by startup and reports a host refusal without changing the timer', async () => {
  saveWorkspaceTimer('terminal');
  caller('orca');
  const h = harness('linux', (await startupFromHello()).next);
  h.state.refuseUpdate = true;
  await h.execute();
  expect(h.error).toHaveBeenCalledWith(expect.stringContaining('Orca refused workspace Chat + Reuse'));
  expect(h.error).toHaveBeenCalledWith(expect.stringContaining('ordinary native chat'));
  expect(h.state.automation).toEqual(automation);
  h.state.withStatus = [status, status];
  h.state.refuseUpdate = false;
  await h.execute();
  expect(h.state.automation).toEqual(matching);
});

it('requires a disabled workspace target and distinguishes saved-record edit support', async () => {
  saveWorkspaceTimer('terminal');
  host.readback.enabled = true;
  expect((await startup('--ade', 'orca')).next).toContain('Disable automation');
  Object.assign(host.readback, { enabled: false, bot: { id: 'bot' } });
  expect((await startup('--ade', 'orca')).next).toContain('did not confirm the configured local workspace');
  Object.assign(host.readback, { bot: null });
  const partialEdit = 'Usage: orca automations edit <id> [flags]';
  const surface = '--surface <chat|terminal>   Workspace automation surface';
  const reuse = '--reuse-session <boolean>   Reuse workspace automation session';
  for (const editHelp of [undefined, partialEdit, `${partialEdit}\n${surface}`,
    `${partialEdit}\n--surface <chat|terminal>   Bot targets only\n${reuse}`]) {
    host.editHelp = editHelp;
    expect((await startup('--ade', 'orca')).next).toContain("'<bundled-runtime-client.js>' 'saved-timer' 'local-workspace'");
  }
  host.editHelp = `${partialEdit}\n${surface}\n${reuse}`;
  expect((await startup('--ade', 'orca')).next).toContain("automations edit 'saved-timer' --environment local --json --surface chat --reuse-session");
});
