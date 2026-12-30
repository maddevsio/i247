import './startup-mocks.js';
import { projectedThread, reply } from '../runtime/t3-transport.js';
import { afterEach, beforeEach, expect, vi } from 'vitest';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { stringify } from 'yaml';
import type { FactoryConfig } from '../../../src/config/config.js';
import { loadConfig } from '../../../src/config/file.js';
import { registerBinding } from '../../../src/config/state/bindings.js';
import { runCli } from '../../../src/cli/cli.js';
import { probe } from '../../../src/onboarding/process.js';
import type { StartupStep } from '../../../src/onboarding/start.js';
import { installOrcaFixture, startupFixture, startupProbe } from './startup.js';

vi.mock('../../../src/ade/t3/observe.js', () => ({ observeT3ScheduleDestination: vi.fn(), writeT3Schedule: vi.fn() }));

export const role = 'dispatcher';
export const session = 'role-chat';
export const workspace = 'local-workspace';
export const prompt = 'Check the board and reconcile worker responses.';
export const timerId = 'saved-timer';
export const profile = { provider: 'codex', model: 'gpt-6.2-sol', effort: 'low', options: { serviceTier: 'priority' } };
const envelope = (result: unknown) => JSON.stringify({ ok: true, result });
export const discover = `You are the dispatcher role.`;
const createFlags = ['--workspace-mode', '--workspace', '--disabled', '--provider', '--reuse-session', '--trigger', '--timezone', '--prompt', '--name'];
const createHelp = createFlags.map(flag => flag + ' fixture flag').join('\n');
export let fixture: ReturnType<typeof startupFixture>;
export let orca: string;
export const host = {
  timers: [] as { id: string; name: string }[], readback: {} as Record<string, unknown>, runs: [] as object[],
  liveOptions: new Map<string, unknown>(),
  createHelp: createHelp as string | undefined,
  models: undefined as unknown, briefing: '', sendHelp: undefined as string | undefined, editHelp: undefined as string | undefined, launchHelp: undefined as string | undefined, worktrees: undefined as unknown, orcaAgents: undefined as unknown,
  automationIndexAvailable: true, chatRead: undefined as Record<string, unknown> | undefined,
  otherTimers: new Map<string, unknown>(), otherRuns: new Map<string, object[]>(),
  transcripts: new Map<string, unknown>(), otherChats: new Map<string, unknown>(), gitProjects: new Map<string, string>(),
  chatReply: undefined as Record<string, unknown> | undefined, beforeTimerRead: undefined as (() => void) | undefined,
};
let selected: 't3' | 'orca' | undefined;

export function configure(backend: 'ade' | 't3' | 'orca', enabled = true, changes = {}) {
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

export function updateStartupConfig(update: (config: FactoryConfig) => FactoryConfig | void) {
  const config = loadConfig(fixture.path);
  writeFileSync(fixture.path, stringify(update(config) ?? config));
}

export async function invoke(command: string[], format = 'json') {
  let result = '';
  await runCli([...command, '--config', fixture.path, '--format', format], value => { result += value; });
  return result;
}
export async function startup(...options: string[]): Promise<StartupStep> {
  return JSON.parse(await invoke(['startup', ...options])) as StartupStep;
}

export async function startupFromHello() {
  const hello = JSON.parse(await invoke(['hello'])) as { route: string; next: string };
  expect(hello).toMatchObject({ route: 'startup', next: `i247 startup --config '${fixture.path}'` });
  expect(await invoke(['hello'], 'text')).toContain(`next: ${hello.next}`);
  return startup();
}

export function caller(backend?: 't3' | 'orca') {
  selected = backend;
  vi.stubEnv('T3CODE_THREAD_ID', backend === 't3' ? 'caller-thread' : undefined);
  vi.stubEnv('ORCA_AGENT_SESSION_ID', backend === 'orca' ? 'caller-chat' : undefined);
}

function orcaProbe(args: string[]) {
  const [command, operation] = args;
  switch (`${command} ${operation}`) {
    case 'status --environment': return envelope({ app: { running: true, pid: 42 }, runtime: { state: 'ready', reachable: true, runtimeId: 'fixture-runtime' },
      caller: selected === 'orca' ? { live: true, orcaSessionId: 'caller-chat' } : undefined });
    case 'worktree list': return envelope(host.worktrees);
    case 'automations list': return host.automationIndexAvailable ? envelope({ automations: host.timers }) : undefined;
    case 'automations show': return timerRead(args[2]);
    case 'automations runs': return envelope({ runs: host.otherRuns.get(args[3]) ?? host.runs });
    case 'agent list': return envelope(host.orcaAgents);
    case 'agent show': return envelope(host.otherChats.get(args[2]) ?? host.chatRead);
    case 'agent read': return envelope(host.transcripts.get(args[2]) ?? host.chatReply ?? { kind: 'chat', orcaSessionId: session, entries: [{ role: 'assistant', text: host.briefing }] });
  }
}

function timerRead(id: string) {
  host.beforeTimerRead?.();
  return envelope({ automation: host.otherTimers.get(id) ?? host.readback });
}

function orcaHelp(operation: string) {
  if (operation === 'send') return host.sendHelp;
  if (operation === 'create') return host.createHelp;
  return operation === 'edit' ? host.editHelp : host.launchHelp;
}

export function chatProfile(options: object, id = session, workspaceId = workspace, provider = 'codex') {
  host.liveOptions.set(id, { current: { ...options, confirmed: Object.keys(options) } });
  const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');
  const db = new DatabaseSync(join(fixture.root, 'agent-session-domain.db'));
  try {
    db.exec('CREATE TABLE IF NOT EXISTS agent_session_records (session_id TEXT PRIMARY KEY, record_json TEXT)');
    db.prepare('INSERT OR REPLACE INTO agent_session_records VALUES (?, ?)').run(id,
      JSON.stringify({ sessionId: id, provider, location: { workspaceId }, options }));
  } finally { db.close(); }
}

beforeEach(() => {
  fixture = startupFixture();
  orca = installOrcaFixture(fixture.root);
  caller();
  vi.stubEnv('ORCA_TERMINAL_HANDLE', undefined);
  vi.stubEnv('ORCA_USER_DATA_PATH', fixture.root);
  vi.stubEnv('I247_INVOKED_LAUNCHER', join(fixture.root, 'bin', 'i247'));
  host.timers = [];
  host.automationIndexAvailable = true;
  host.orcaAgents = { truncated: false, agents: [] };
  host.chatRead = { kind: 'chat', orcaSessionId: session, places: [{ kind: 'chat', hostId: 'local', agent: 'codex', worktreeId: workspace }] };
  host.otherChats.clear();
  host.otherTimers.clear();
  host.otherRuns.clear();
  host.liveOptions.clear();
  host.transcripts.clear();
  host.sendHelp = undefined;
  host.createHelp = createHelp;
  host.editHelp = undefined;
  host.launchHelp = undefined;
  host.models = undefined;
  host.gitProjects.clear();
  host.chatReply = undefined;
  host.beforeTimerRead = undefined;
  host.runs = [];
  host.briefing = '';
  host.readback = { id: timerId, workspaceId: workspace, workspaceMode: 'existing', agentId: 'codex', rrule: '*/5 * * * *',
    timezone: 'UTC', surface: 'chat', reuseSession: true, enabled: false, prompt: '' };
  host.worktrees = { truncated: false,
    worktrees: [{ id: workspace, path: fixture.root, hostId: 'local', isArchived: false, isBare: false }] };
  const ready = startupProbe('main');
  vi.mocked(probe).mockImplementation((command, args, directory) => {
    if (command === process.execPath && args[0] === '-e') return JSON.stringify(host.liveOptions.get(args[5]));
    if (command === 'git' && args.includes('--git-common-dir')) return host.gitProjects.get(directory!);
    if (command === orca && args[1] === 'models') return envelope(host.models);
    if (command === orca) return args.includes('--help') ? orcaHelp(args[1]) : orcaProbe(args);
    if (args[0] === 'thread' && args[1] === 'show') return JSON.stringify({ thread: { threadId: args[2], archived: false } });
    return ready(command, args);
  });
  reply.thread = id => Response.json({ projection: { thread: projectedThread(id) } });
});
afterEach(() => fixture.remove());


export function discoveryPrompt(next: string) {
  const encoded = next.split("'--prompt' '")[1].split("'. Rerun")[0];
  return encoded.replaceAll(String.raw`'\''`, "'");
}

export function recordDiscovery(text: string, chat = session) {
  host.readback.prompt = text;
  host.transcripts.set(chat, { kind: 'chat', orcaSessionId: chat, entries: [{ role: 'user', text }] });
}

export function completeRun(trigger: string) {
  return { id: `${trigger}-run`, automationId: timerId, status: 'completed', trigger, chatSessionId: session,
    sessionKind: 'chat', workspaceId: workspace };
}

export async function verifyChatChangeRefusal(config: FactoryConfig, message: string) {
  const bind = (id: string) => registerBinding(config, role, id, 'controlled Orca binding change', undefined,
    { backend: 'orca', sessionId: id, surface: 'chat' });
  bind('replacement-chat');
  try { await expect(invoke(['schedule', 'admit', '--id', 'tick'])).rejects.toThrow(message); }
  finally { bind(session); }
}
