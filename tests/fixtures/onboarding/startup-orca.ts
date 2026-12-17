import './startup-mocks.js';
import { afterEach, expect, it, vi } from 'vitest';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runCli } from '../../../src/cli/cli.js';
import { coreStore } from '../../../src/config/state/core-store.js';
import { registerBinding } from '../../../src/config/state/bindings.js';
import { probe } from '../../../src/onboarding/process.js';
import type { OrcaStartupReport } from '../../../src/onboarding/startup-orca.js';
import { installOrcaFixture, withStartupFixture } from './startup.js';

const provider = 'codex';
export const profile = { provider, model: 'configured', effort: 'high' };
export const workspace = 'repo::/workspace';
export const session = 'verified-chat';
export const automationId = 'actual-timer';
export const interval = '5m';
export const instruction = 'Read the board in the approved scope.';
export const workspaceFlags = `--disabled --workspace-mode
--surface <chat|terminal>   Workspace automation surface
--reuse-session <boolean>   Reuse workspace automation session`;
export const workspaceModel = `
--model <model>   Workspace automation model`;
export const workspaceEffort = `
--effort <effort>   Workspace automation effort`;
const envelope = (result: unknown) => JSON.stringify({ ok: true, result });

afterEach(() => { vi.resetAllMocks(); vi.unstubAllEnvs(); });

export function receipts(prompt: string) {
  return [...prompt.matchAll(/i247 (?:briefing|counterparts|tick) [a-f0-9]{64}/g)].map(match => match[0]).join('\n');
}

function mockHost() {
  const timer = { id: automationId, surface: 'chat', reuseSession: true, workspaceMode: 'existing', workspaceId: workspace,
    agentId: provider, rrule: '*/5 * * * *', timezone: 'UTC', prompt: '', enabled: false };
  const host = {
    inventory: [] as object[] | undefined, timer, runs: [] as object[] | undefined, reply: '', unreadable: '', help: '--reuse-session --disabled' as string | undefined,
    editHelp: undefined as string | undefined, chat: { orcaSessionId: session, kind: 'chat', places: [{ kind: 'chat', hostId: 'local', worktreeId: workspace, agent: provider }] },
  };
  vi.mocked(probe).mockImplementation((_cli, args) => {
    const [family, verb] = args;
    if (args.includes('--help')) return verb === 'edit' ? host.editHelp : host.help;
    if (`${family} ${verb}` === host.unreadable) return;
    if (family === 'status') return envelope({ runtime: { state: 'ready', reachable: true } });
    if (family === 'automations' && verb === 'list') return envelope({ automations: host.inventory });
    if (family === 'automations' && verb === 'show') return envelope({ automation: host.timer });
    if (family === 'automations' && verb === 'runs') return envelope({ runs: host.runs });
    if (family === 'agent' && verb === 'show') return envelope(host.chat);
    if (family === 'agent' && verb === 'read') return envelope({ kind: 'chat', orcaSessionId: session, entries: [{ role: 'user' }, { role: 'assistant' }, { role: 'assistant', text: host.reply }] });
  });
  return host;
}

export function orcaTest(name: string, action: (setup: Awaited<ReturnType<typeof prepare>>) => Promise<void>) {
  it(name, () => withStartupFixture(async fixture => action(await prepare(fixture))));
}

async function prepare(fixture: Parameters<Parameters<typeof withStartupFixture>[0]>[0]) {
  installOrcaFixture(fixture.root);
  const launcher = join(fixture.root, "tools' bin", 'i247');
  const file = join(fixture.root, 'plan.json');
  vi.stubEnv('I247_INVOKED_LAUNCHER', launcher);
  vi.stubEnv('T3CODE_THREAD_ID', undefined);
  vi.stubEnv('ORCA_AGENT_SESSION_ID', undefined);
  const installation = coreStore(fixture.config).read()!.installation.id;
  const host = mockHost();
  const save = (settings: unknown, target = installation) =>
    writeFileSync(file, JSON.stringify({ installation: target, roles: { dispatcher: settings } }));
  const render = async (format: string, planned = true) => {
    let out = '';
    await runCli(['startup', '--config', fixture.path, ...(planned ? ['--orca-plan', file] : ['--ade', 'orca']), '--format', format], text => { out += text; });
    return out;
  };
  const inspect = async () => {
    const { next, orcaPlan } = JSON.parse(await render('json')) as { next: string; orcaPlan: OrcaStartupReport };
    return { ...orcaPlan?.roles[0], overall: next };
  };
  const expectNext = async (message: string) => expect((await inspect()).next).toContain(message);
  const bind = (id = session) => registerBinding(fixture.config, 'dispatcher', id, 'Orca host receipt', undefined,
    { backend: 'orca', surface: 'chat', sessionId: id });
  return { host, save, inspect, render, expectNext, bind, file, fixture, launcher, installation };
}

export function firing(id: string, trigger: string, content: string, chatSessionId = session) {
  return { id, automationId, trigger, chatSessionId, status: 'completed', sessionKind: 'chat', workspaceId: workspace,
    outputSnapshot: { content } };
}
