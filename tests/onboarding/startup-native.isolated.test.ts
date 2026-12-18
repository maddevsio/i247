import '../fixtures/onboarding/startup-mocks.js';
import { projectedThread, reply } from '../fixtures/runtime/t3-transport.js';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { parse, stringify } from 'yaml';
import { runCli } from '../../src/cli/cli.js';
import { coreStore } from '../../src/config/state/core-store.js';
import { registerBinding } from '../../src/config/state/bindings.js';
import { probe } from '../../src/onboarding/process.js';
import type { StartupStep } from '../../src/onboarding/start.js';
import { installOrcaFixture, startupFixture, startupProbe } from '../fixtures/onboarding/startup.js';
import { VerbRefusal } from '../../src/model/verb-refusal.js';

const role = 'dispatcher';
const session = 'role-chat';
const workspace = 'local-workspace';
const prompt = 'Check the board and reconcile worker responses.';
const timerId = 'saved-timer';
const profile = { provider: 'codex', model: 'configured', effort: 'high', options: { serviceTier: 'priority' } };
const envelope = (result: unknown) => JSON.stringify({ ok: true, result });
const discover = `You are the dispatcher role.`;
let fixture: ReturnType<typeof startupFixture>;
let orca: string;
let selected: 't3' | 'orca' | undefined;
let timers: { id: string; name: string }[];
let readback: Record<string, unknown>;
let runs: object[];
let briefing = '';
let worktrees: unknown;

function configure(backend: 'ade' | 't3' | 'orca', enabled = true, changes = {}) {
  const yaml = { ...fixture.config, githubReadiness: { ...fixture.config.githubReadiness, testFixture: true } };
  writeFileSync(fixture.path, stringify({ ...yaml, profiles: { worker: profile },
    roles: { dispatcher: { ...yaml.roles.dispatcher, permissions: ['config.operational'] } },
    scheduling: { command: ['t3'], schedules: {
      tick: { backend, enabled, owner: role, audience: [role], timing: { kind: 'interval', intervalSeconds: 300 },
        contents: { kind: 'prompt', prompt }, ...changes },
      digest: { backend: 'i247', owner: role, audience: [role], timing: { kind: 'interval', intervalSeconds: 300 },
        contents: { kind: 'sensors', sensors: ['flow'], condition: 'changed' } },
    } },
  }));
}

async function invoke(command: string[], format = 'json') {
  let result = '';
  await runCli([...command, '--config', fixture.path, '--format', format], value => { result += value; });
  return result;
}
async function startup(...options: string[]): Promise<StartupStep> {
  return JSON.parse(await invoke(['startup', ...options])) as StartupStep;
}

function caller(backend?: 't3' | 'orca') {
  selected = backend;
  vi.stubEnv('T3CODE_THREAD_ID', backend === 't3' ? 'caller-thread' : undefined);
  vi.stubEnv('ORCA_AGENT_SESSION_ID', backend === 'orca' ? 'caller-chat' : undefined);
}

function orcaProbe(args: string[]) {
  const [command, operation] = args;
  switch (`${command} ${operation}`) {
    case 'status --environment': return envelope({ runtime: { state: 'ready', reachable: true },
      caller: selected === 'orca' ? { live: true, orcaSessionId: 'caller-chat' } : undefined });
    case 'worktree list': return envelope(worktrees);
    case 'automations list': return envelope({ automations: timers });
    case 'automations show': return envelope({ automation: readback });
    case 'automations runs': return envelope({ runs });
    case 'agent show': return envelope({ kind: 'chat', orcaSessionId: session,
      places: [{ kind: 'chat', hostId: 'local', agent: 'codex', worktreeId: workspace }] });
    case 'agent read': return envelope({ kind: 'chat', orcaSessionId: session, entries: [{ role: 'assistant', text: briefing }] });
  }
}

function chatProfile(options: object) {
  const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');
  const db = new DatabaseSync(join(fixture.root, 'agent-session-domain.db'));
  try {
    db.exec('CREATE TABLE IF NOT EXISTS agent_session_records (session_id TEXT PRIMARY KEY, record_json TEXT)');
    db.prepare('INSERT OR REPLACE INTO agent_session_records VALUES (?, ?)').run(session,
      JSON.stringify({ sessionId: session, provider: 'codex', location: { workspaceId: workspace }, options }));
  } finally { db.close(); }
}

beforeEach(() => {
  fixture = startupFixture();
  orca = installOrcaFixture(fixture.root);
  caller();
  vi.stubEnv('ORCA_TERMINAL_HANDLE', undefined);
  vi.stubEnv('ORCA_USER_DATA_PATH', fixture.root);
  vi.stubEnv('I247_INVOKED_LAUNCHER', join(fixture.root, 'bin', 'i247'));
  timers = [];
  runs = [];
  briefing = '';
  readback = { id: timerId, workspaceId: workspace, workspaceMode: 'existing', agentId: 'codex', rrule: '*/5 * * * *',
    timezone: 'UTC', surface: 'chat', reuseSession: true, enabled: false };
  worktrees = { truncated: false,
    worktrees: [{ id: workspace, path: fixture.root, hostId: 'local', isArchived: false, isBare: false }] };
  const ready = startupProbe('main');
  vi.mocked(probe).mockImplementation((command, args) => {
    if (command === orca) return orcaProbe(args);
    if (args[0] === 'thread' && args[1] === 'show') return JSON.stringify({ thread: { threadId: args[2], archived: false } });
    return ready(command, args);
  });
  reply.thread = id => Response.json({ projection: { thread: projectedThread(id) } });
});
afterEach(() => fixture.remove());

it.each([['t3', 'orca'], ['orca', 't3']] as const)('refuses a %s pin in %s and discloses it when disabled', async (declared, backend) => {
  caller(backend);
  configure(declared);
  expect(await startup()).toMatchObject({ step: 'ade-schedule-mismatch', mismatch: {
    id: 'tick', declaredBackend: declared, selectedADE: backend, audience: [role],
  } });
  expect(await invoke(['startup'], 'text')).toContain('--override-config-ade');
  expect(probe).not.toHaveBeenCalledWith(orca, expect.arrayContaining(['automations']), expect.anything(), expect.anything());
  configure(declared, false);
  const result = await startup();
  expect(result.disabledSchedules).toEqual([{ id: 'tick', backend: declared, audience: [role] }]);
  expect(result.step).not.toBe('ade-schedule-mismatch');
  expect(await invoke(['startup'], 'text')).toContain(`tick: disabled · ${declared}`);
});

it('keeps the verified caller authoritative and allows explicit target fallback', async () => {
  configure('ade');
  caller('t3');
  expect(await startup()).toMatchObject({ hostAction: { tool: 't3_thread_launch', role } });
  expect(await startup('--orca-plan', '/unused.json')).toMatchObject({ step: 'ade-plan-conflict' });
  caller();
  expect(await startup()).toMatchObject({ step: 'ade-caller' });
  expect(await startup('--ade', 't3')).toMatchObject({ planningHost: { backend: 't3', caller: { backend: null } },
    hostAction: { profile } });
  expect(await startup('--ade', 'orca')).toMatchObject({ planningHost: { backend: 'orca', caller: { backend: null } },
    orcaPlan: { retry: expect.stringContaining('--ade orca'), roles: [{ next: expect.stringContaining('automations create') }] } });
});

it.each([['t3', 'orca'], ['orca', 't3']] as const)('projects a %s declaration to %s for one invocation', async (declared, backend) => {
  configure(declared);
  const original = readFileSync(fixture.path, 'utf8');
  expect(await startup('--ade', backend)).toMatchObject({ step: 'ade-schedule-mismatch' });
  const result = await startup('--ade', backend, '--override-config-ade');
  expect(result).toMatchObject({ forcedADE: backend, retry: expect.stringContaining(`--ade ${backend} --override-config-ade`) });
  if (backend === 'orca') expect(result.orcaPlan?.roles[0].next).toContain('--ade orca --override-config-ade');
  else expect(result.hostAction).toMatchObject({ role, profile });
  expect(readFileSync(fixture.path, 'utf8')).toBe(original);
  await expect(startup('--override-config-ade')).rejects.toThrow(VerbRefusal);
});

it('refuses non-transferable work or a foreign binding before suggesting native actions', async () => {
  configure('t3', true, { timing: { kind: 'interval', intervalSeconds: 90 } });
  expect(await startup('--ade', 'orca', '--override-config-ade')).toMatchObject({ step: 'ade-override-conflict',
    checked: expect.stringContaining('tick: cannot transfer') });
  configure('t3');
  registerBinding(fixture.config, role, 'retained-t3-thread', 'fixture receipt');
  expect(await startup('--ade', 'orca', '--override-config-ade')).toMatchObject({ step: 'ade-binding-conflict',
    checked: expect.stringContaining('bound to t3') });
});

function completeRun(trigger: string) {
  return { id: `${trigger}-run`, automationId: timerId, status: 'completed', trigger, chatSessionId: session,
    sessionKind: 'chat', workspaceId: workspace };
}

it('recovers the same Orca workspace timer, verifies chat speed, and retains a background status receipt', async () => {
  configure('ade');
  caller('orca');
  const prepared = await startup();
  const next = prepared.orcaPlan?.roles[0].next;
  expect(next).toContain('automations create');
  expect(next).toContain('*/5 * * * *');
  expect(next).toContain(discover);
  const installation = coreStore(fixture.config).read()!.installation.id;
  timers = [{ id: timerId, name: `i247:${installation}:${role}` }];
  readback.prompt = next!.split("'--prompt' '")[1].split("'. Rerun")[0].replaceAll(String.raw`'\''`, "'");
  expect((await startup()).next).toContain(`Run now once on disabled automation ${timerId}`);
  runs = [completeRun('manual')];
  chatProfile({ model: profile.model, effort: profile.effort, serviceTier: 'default' });
  expect((await startup()).next).toContain('Speed Fast');
  chatProfile({ model: profile.model, effort: profile.effort, serviceTier: 'priority' });
  expect((await startup()).orcaPlan?.roles[0]).toMatchObject({ automationId: timerId, action: 'bind', session: { sessionId: session } });
  registerBinding(fixture.config, role, session, 'fixture Orca chat', undefined, { backend: 'orca', sessionId: session, surface: 'chat' });
  const pending = (await startup()).orcaPlan?.roles[0];
  briefing = [...pending!.prompt!.matchAll(/i247 (?:briefing|counterparts) [a-f0-9]{64}/g)].map(item => item[0]).join('\n');
  expect((await startup()).next).toContain('install the YAML prompt');
  Object.assign(readback, { enabled: true, prompt, nextRunAt: Date.now() + 300_000 });
  runs = [completeRun('scheduled'), ...runs];
  expect((await startup()).orcaPlan?.roles[0]).toMatchObject({ automationId: timerId, runs: [{ origin: 'scheduled', sessionId: session }] });
  await invoke(['schedule', 'apply', '--id', 'tick', '--role', role, '--session', session]);
  caller();
  const status = JSON.parse(await invoke(['schedule', 'status']));
  expect(status.schedules).toEqual(expect.arrayContaining([expect.objectContaining({ id: 'tick', effectiveBackend: 'orca', status: 'active',
    observations: [expect.objectContaining({ schedulerId: timerId, contents: { kind: 'prompt', prompt } })] })]));
  expect((await startup('--ade', 'orca')).orcaPlan?.roles[0]?.automationId).toBe(timerId);
});

it('tracks the root portable timer and the existing sensor schedules', () => {
  const root = parse(readFileSync('i247.yaml', 'utf8'));
  expect(root.scheduling.schedules).toMatchObject({
    'crd-tick': { backend: 'ade', owner: 'coordinator', enabled: true, audience: ['coordinator'],
      timing: { kind: 'interval', intervalSeconds: 300 }, contents: { kind: 'prompt', prompt: expect.stringContaining('Check i247 board') } },
    'crd-feed': { backend: 'i247' }, 'sup-feed': { backend: 'i247' },
  });
});
