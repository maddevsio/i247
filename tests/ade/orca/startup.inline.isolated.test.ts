import { posix } from 'node:path';
import { runInNewContext } from 'node:vm';
import { expect, it, vi } from 'vitest';
import { workspaceChatReuseBlock } from '../../../src/ade/orca/startup-chat-reuse.js';
import { automationId, instruction, interval, orcaTest, workspace, workspaceEffort, workspaceFlags, workspaceModel } from '../../fixtures/onboarding/startup-orca.js';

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
  return block.slice(block.indexOf('const { execFileSync }'), block.lastIndexOf('main().catch'))
    + block.split('\n').find(line => line.startsWith('main().catch'));
}

function harness(platform: 'linux' | 'darwin' = 'linux') {
  const cli = "/opt/Orca's install/orca-ide";
  const client = '/opt/Orca install/client.js';
  const block = renderFor(platform, cli);
  const state = { automation: { ...automation }, owner: owner as typeof owner | undefined, runtimeId: 'runtime',
    applyUpdate: true, withStatus: [status, status], failPath: false };
  const execFileSync = vi.fn(() => JSON.stringify({ ok: true, result: state.withStatus.shift() }));
  const realpathSync = vi.fn((path: string) => {
    if (state.failPath) throw Error('client path missing');
    return path;
  });
  const call = vi.fn(async (method: string) => {
    if (method === 'automation.update' && state.applyUpdate) state.automation = { ...matching };
    return { ok: true, _meta: { runtimeId: state.runtimeId }, result: { automation: state.automation, owner: state.owner } };
  });
  const log = vi.fn();
  const error = vi.fn();
  const proc = { argv: ['node', '-', cli, client, automationId, workspace], exitCode: 0 };
  const modules = {
    'node:child_process': { execFileSync },
    'node:fs': { realpathSync },
    'node:path': posix,
    [client]: { RuntimeClient: class { call = call; } },
  };
  const execute = () => runInNewContext(scriptFrom(block), {
    process: proc, console: { log, error }, require: (name: keyof typeof modules) => modules[name],
  }) as Promise<void>;
  return { state, block, cli, client, execFileSync, realpathSync, call, log, error, proc, execute };
}

it.each(['linux', 'darwin'] as const)('renders and runs one shared constrained script for %s', async platform => {
  const h = harness(platform);
  expect(h.block).toContain(String.raw`node - '/opt/Orca'\''s install/orca-ide'`);
  expect(h.block).toContain("<<'NODE'");

  await h.execute();
  expect(h.realpathSync).toHaveBeenCalledExactlyOnceWith(h.client);
  expect(h.execFileSync).toHaveBeenCalledTimes(2);
  expect(h.execFileSync).toHaveBeenCalledWith(h.cli, ['status', '--environment', 'local', '--json'], { encoding: 'utf8', timeout: 15000 });
  expect(h.call.mock.calls).toEqual([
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
  expect(h.call.mock.calls).toEqual(Array.from({ length: 2 }, () => ['automation.show', { id: automationId }]));
  expect(h.error).not.toHaveBeenCalled();
});

it.each([
  ['bad path', (h: ReturnType<typeof harness>) => { h.state.failPath = true; }, 'client path missing'],
  ['relative path', (h: ReturnType<typeof harness>) => { h.proc.argv[3] = 'client.js'; }, 'absolute runtime client path'],
  ['runtime mismatch', (h: ReturnType<typeof harness>) => { h.state.runtimeId = 'other'; }, 'did not reach the verified Orca runtime'],
  ['unsupported version', (h: ReturnType<typeof harness>) => { h.state.withStatus = [{ ...status, runtime: { ...status.runtime, appVersion: '1.4.313' } }]; }, 'supported local Orca'],
  ['owner missing', (h: ReturnType<typeof harness>) => { h.state.owner = undefined; }, 'no owner receipt'],
  ['desktop restarted', (h: ReturnType<typeof harness>) => { h.state.withStatus[1] = { ...status, app: { ...status.app, pid: 13 } }; }, 'changed before the update'],
])('refuses %s without writing', async (_label, setup, message) => {
  const h = harness();
  setup(h);
  await h.execute();
  expect(h.proc.exitCode).toBe(1);
  expect(h.error).toHaveBeenCalledWith(expect.stringContaining(message));
  expect(h.call.mock.calls.every(([method]) => method === 'automation.show')).toBe(true);
  expect(h.log).not.toHaveBeenCalled();
});

it.each([{ id: 'other' }, { workspaceId: 'other' }, { workspaceMode: 'new' }, { enabled: true }, { bot: { id: 'bot' } }])('refuses the wrong saved target %j', async observed => {
  const h = harness();
  Object.assign(h.state.automation, observed);
  await h.execute();
  expect(h.error).toHaveBeenCalledWith('Expected the exact disabled workspace automation.');
  expect(h.call).toHaveBeenCalledExactlyOnceWith('automation.show', { id: automationId });
});

it('refuses incomplete readback after the update', async () => {
  const h = harness();
  h.state.applyUpdate = false;
  await h.execute();
  expect(h.error).toHaveBeenCalledWith('Could not verify Chat + Reuse on the saved automation.');
  expect(h.call).toHaveBeenCalledTimes(3);
  expect(h.log).not.toHaveBeenCalled();
});

orcaTest('requires a disabled workspace target and distinguishes create support from saved-record edit support', async ({ host, save, expectNext, inspect }) => {
  save({ mode: 'periodic', workspaceId: workspace, interval, timezone: 'UTC', instruction, automationId });
  host.inventory = [{ id: automationId, name: 'saved timer', workspaceId: workspace }];
  Object.assign(host.timer, { surface: 'terminal', enabled: true });
  await expectNext('Disable verified workspace automation');
  Object.assign(host.timer, { enabled: false, bot: { id: 'bot' } });
  await expectNext('expected workspace target');
  Object.assign(host.timer, { bot: null });
  host.help = workspaceFlags + workspaceModel + workspaceEffort;
  const partialEdit = 'Usage: orca automations edit <id> [flags]';
  const workspaceSurface = '--surface <chat|terminal>   Workspace automation surface';
  const workspaceReuse = '--reuse-session <boolean>   Reuse workspace automation session';
  for (const editHelp of [
    undefined, host.help, partialEdit,
    `${partialEdit}\n${workspaceSurface}`,
    `${partialEdit}\n--surface <chat|terminal>   Bot targets only\n${workspaceReuse}`,
  ]) {
    host.editHelp = editHelp;
    const { next } = await inspect();
    expect(next).toContain("'<bundled-runtime-client.js>' 'actual-timer' 'repo::/workspace'");
    expect(next).not.toContain('automations create --environment');
  }
  host.editHelp = `${partialEdit}\n${workspaceSurface}\n${workspaceReuse}`;
  const { next } = await inspect();
  expect(next).toContain("automations edit 'actual-timer' --environment local --json --surface chat --reuse-session");
  expect(next).not.toContain('<bundled-runtime-client.js>');
});
