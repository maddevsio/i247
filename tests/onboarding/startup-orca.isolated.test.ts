import { projectedThread, reply } from '../fixtures/runtime/t3-transport.js';
import '../fixtures/onboarding/startup-mocks.js';
import { afterEach, expect, it, vi } from 'vitest';
import { writeFileSync } from 'node:fs';
import { stringify } from 'yaml';
import { join } from 'node:path';
import { runCli } from '../../src/cli/cli.js';
import { loadConfig } from '../../src/config/file.js';
import { coreStore } from '../../src/config/state/core-store.js';
import { registerBinding } from '../../src/config/state/bindings.js';
import { probe } from '../../src/onboarding/process.js';
import type { OrcaStartupReport } from '../../src/onboarding/startup-orca.js';
import { installOrcaFixture, withStartupFixture } from '../fixtures/onboarding/startup.js';

const provider = 'codex';
const profile = { provider, model: 'configured', effort: 'high' };
const workspace = 'repo::/workspace';
const session = 'verified-chat';
const automationId = 'actual-timer';
const interval = '5m';
const instruction = 'Read the board in the approved scope.';
const envelope = (result: unknown) => JSON.stringify({ ok: true, result });

afterEach(() => { vi.resetAllMocks(); vi.unstubAllEnvs(); });

function receipts(prompt: string) {
  return [...prompt.matchAll(/i247 (?:briefing|counterparts|tick) [a-f0-9]{64}/g)].map(match => match[0]).join('\n');
}

function mockHost() {
  const timer = { id: automationId, surface: 'chat', reuseSession: true, workspaceMode: 'existing', workspaceId: workspace,
    agentId: provider, rrule: '*/5 * * * *', timezone: 'UTC', prompt: '', enabled: false };
  const host = {
    inventory: [] as object[] | undefined, timer, runs: [] as object[] | undefined, reply: '', unreadable: '', help: '--reuse-session --disabled',
    chat: { orcaSessionId: session, kind: 'chat', places: [{ kind: 'chat', hostId: 'local', worktreeId: workspace, agent: provider }] },
  };
  vi.mocked(probe).mockImplementation((_cli, args) => {
    if (args.includes('--help')) return host.help;
    const [family, verb] = args;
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

function orcaTest(name: string, action: (setup: Awaited<ReturnType<typeof prepare>>) => Promise<void>) {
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
  const render = async (format: string) => {
    let out = '';
    await runCli(['startup', '--config', fixture.path, '--orca-plan', file, '--format', format], text => { out += text; });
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

function firing(id: string, trigger: string, content: string, chatSessionId = session) {
  return { id, automationId, trigger, chatSessionId, status: 'completed', sessionKind: 'chat', workspaceId: workspace,
    outputSnapshot: { content } };
}

orcaTest('recovers a periodic workspace timer through readback, binding, briefing and natural tick evidence', async ({ host, save, expectNext, inspect, render, bind, installation }) => {
  const settings = { mode: 'periodic', workspaceId: workspace, interval, timezone: 'UTC', instruction };
  save(settings);
  await expectNext('Open in → Chat and Reuse session');
  await expectNext('first run creates its own chat');
  host.inventory = [{ id: automationId, name: `i247:${installation}:dispatcher`, workspaceId: workspace }];
  Object.assign(host.timer, { surface: null });
  await expectNext('reuseSession=true before any verification run');
  Object.assign(host.timer, { surface: 'chat' });
  await expectNext('observedProfile');
  save({ ...settings, automationId, observedProfile: profile });
  await expectNext('install the discovery prompt');
  host.timer.prompt = `Report your actual live Orca chat session ID and workspace/worktree ${workspace} for dispatcher in installation ${installation}. Wait for verified binding before taking role actions.`;
  await expectNext('Run now once');
  const terminal = { ...firing('old-terminal', 'manual', ''), sessionKind: 'terminal', status: 'dispatch_failed', chatSessionId: null };
  host.runs = [terminal, { ...terminal, id: 'prior-completed-terminal', status: 'completed' }];
  await expectNext('Run now once on disabled automation actual-timer');
  expect(await inspect()).toMatchObject({ automationId, prompt: host.timer.prompt, binding: false });
  host.runs.unshift({ ...terminal, id: 'in-flight', status: 'running' });
  await expectNext('Inspect the existing run and chat');
  host.runs = [terminal];
  save({ ...settings, automationId, observedProfile: profile, sessionId: session });
  await expectNext('Inspect the existing run and chat');
  host.runs = [];
  await expectNext('reconcile its recorded chat');
  save({ ...settings, automationId, observedProfile: profile });
  host.runs = [firing('discovery', 'manual', 'identified'), terminal];
  await expectNext('state bind');
  bind();
  const first = await inspect();
  expect(first).toMatchObject({ binding: true, briefing: false, counterparts: false });
  expect(first.prompt).toContain(String.raw`tools'\'' bin/i247'`);
  expect(first.prompt).toContain("--role 'dispatcher' --session 'verified-chat' --section startup");
  host.reply = receipts(first.prompt!);
  const initialized = await inspect();
  expect(initialized).toMatchObject({ briefing: true, counterparts: true });
  expect(initialized.recurring).toContain(instruction);
  expect(initialized.recurring).not.toContain('--section startup');
  expect(initialized.next).toContain('Replace the saved prompt');
  expect(await render('text')).toContain('recurring prompt:');
  expect(await render('text')).toContain('automation: actual-timer');
  host.timer.prompt = initialized.recurring!;
  await expectNext('Enable the verified automation');
  host.timer.enabled = true;
  const tick = receipts(initialized.recurring!);
  host.runs = [firing('manual-2', 'manual', tick), firing('manual-1', 'manual', tick)];
  await expectNext('including a natural run');
  host.runs.unshift({ ...firing('natural-discovery', 'scheduled', 'validation-only prompt'), outputSnapshot: null });
  expect((await inspect()).runs).toHaveLength(2);
  host.runs.unshift(firing('natural', 'scheduled', tick));
  expect((await inspect()).next).toBeUndefined();
  expect(await inspect()).toMatchObject({ runs: [
    { id: 'natural', origin: 'scheduled', sessionId: session, turn: 'completed' },
    { id: 'manual-2' }, { id: 'manual-1' },
  ] });
  host.runs.unshift(firing('replacement', 'scheduled', tick, 'different-chat'));
  save({ ...settings, automationId, observedProfile: profile, sessionId: session });
  await expectNext('actual chat for dispatcher has changed');
});

orcaTest('reuses an observed ordinary chat and detects another installation or profile', async ({ fixture, host, save, expectNext, inspect, bind }) => {
  const settings = { mode: 'chat', workspaceId: workspace };
  save(settings, '30658670-75eb-47a7-8fd1-36d9d9916999');
  await expect(inspect()).rejects.toThrow('another installation');
  save(settings);
  await expectNext('native Chat');
  host.help = '--surface';
  await expectNext('agent launch --environment local --json --surface chat');
  save({ ...settings, sessionId: session, observedProfile: { ...profile, model: 'other' } });
  await expectNext('Read back the exact configured profile');
  save({ ...settings, sessionId: session, observedProfile: profile });
  bind();
  const first = await inspect();
  host.unreadable = 'agent read';
  expect((await inspect()).briefing).toBe(false);
  host.unreadable = '';
  host.reply = receipts(first.prompt!);
  expect((await inspect()).next).toBeUndefined();
  expect(await inspect()).toMatchObject({ briefing: true, runs: [] });
  delete fixture.config.profiles.worker.effort;
  writeFileSync(fixture.path, stringify(fixture.config));
  save(settings);
  await expectNext('observedProfile');
  host.chat.places[0].agent = 'different';
  save({ ...settings, sessionId: session, observedProfile: profile });
  await expectNext('exact local chat');
});

orcaTest('reconciles workspace ownership and incomplete host observations before proposing actions', async ({ host, save, expectNext, installation, bind }) => {
  const settings = { mode: 'periodic', workspaceId: workspace, interval, timezone: 'UTC', instruction, observedProfile: profile };
  save(settings);
  host.unreadable = 'automations list';
  await expectNext('inventory unavailable');
  host.unreadable = '';
  host.help = '--surface --reuse-session --disabled --workspace-mode --model --effort';
  await expectNext('automations create --environment local --json --disabled --workspace-mode existing --surface chat');
  save({ ...settings, sessionId: session });
  await expectNext('cannot be selected by Workspace Automation');
  save({ ...settings, automationId });
  await expectNext('recorded ID missing');
  const name = `i247:${installation}:dispatcher`;
  host.inventory = [{ id: automationId, name, workspaceId: workspace }, { id: 'duplicate', name, workspaceId: workspace }];
  await expectNext('duplicate owner');
  host.inventory = [{ id: automationId, name: 'older adopted timer', workspaceId: workspace }, { id: 'other', name: 'another timer', workspaceId: workspace }];
  save(settings);
  await expectNext('existing automation and run records');
  save({ ...settings, automationId });
  host.inventory = [{ id: automationId, name: 'recorded ID only' }];
  host.timer.id = 'wrong-id';
  await expectNext('saved automation ID');
  host.timer.id = automationId;
  host.timer.workspaceMode = 'new-per-run';
  await expectNext('different workspace or provider');
  host.timer.workspaceMode = 'existing';
  host.timer.timezone = 'Asia/Tokyo';
  await expectNext('cadence and timezone');
  host.timer.timezone = 'UTC';
  host.runs = [{ ...firing('wrong-owner', 'manual', ''), automationId: 'other' }];
  await expectNext('run records for actual-timer');
  host.runs = [{ ...firing('terminal', 'manual', ''), sessionKind: 'terminal' }];
  await expectNext('does not confirm a completed chat');
  host.runs = [firing('discovery', 'manual', '')];
  bind('previous-chat');
  await expectNext('has changed');
});

orcaTest('resolves a counterpart only through the selected installation and preserves declared owners', async ({ fixture, host, save, expectNext, inspect, bind, file, installation }) => {
  const topology = { entrypoint: 'dispatcher', actors: { dispatcher: { placement: 'standalone' }, peer: { placement: 'standalone' } } };
  const native = { owner: 'dispatcher', audience: ['dispatcher'], timing: { kind: 'interval', interval: '5m' }, contents: { kind: 'prompt', prompt: instruction } };
  const config = { ...fixture.config, roles: { dispatcher: fixture.config.roles.dispatcher, peer: fixture.config.roles.dispatcher },
    topology, scheduling: { command: ['t3'], schedules: { bot: { ...native, backend: 'orca' }, t3: { ...native, backend: 't3', audience: ['peer'] } } } };
  writeFileSync(fixture.path, stringify(config));
  await withStartupFixture(async other => { registerBinding(other.config, 'peer', 'wrong-installation-t3', 'other installation'); });
  const settings = { workspaceId: workspace, observedProfile: profile, sessionId: session };
  save({ ...settings, mode: 'periodic', interval, timezone: 'UTC', instruction });
  await expectNext('exact bound bot chat, schedule apply');
  save({ ...settings, mode: 'chat' });
  bind();
  const pending = await inspect();
  expect(pending.prompt).toContain('peer: binding pending');
  expect(pending.prompt).not.toContain('wrong-installation-t3');
  expect(pending.overall).toContain('workspace and chat or periodic intent for peer');
  host.reply = receipts(pending.prompt!);
  expect(await inspect()).toMatchObject({ briefing: true, counterparts: false });
  registerBinding(fixture.config, 'peer', 'same-installation-t3', 'actual peer');
  reply.thread = () => Response.json({ projection: { thread: projectedThread('same-installation-t3') } });
  const mixed = await inspect();
  expect(mixed.prompt).toContain('peer: t3 same-installation-t3');
  expect(mixed.next).toContain('counterpart reply');
  host.reply = receipts(mixed.prompt!);
  expect((await inspect()).counterparts).toBe(true);
  reply.thread = () => new Response(null, { status: 404 });
  expect((await inspect()).overall).toContain('Preserve the existing T3 binding');
  registerBinding(loadConfig(fixture.path), 'peer', session, 'conflicting receipt', { kind: 'standalone', role: 'peer' },
    { backend: 'orca', surface: 'chat', sessionId: session });
  writeFileSync(file, JSON.stringify({ installation, roles: {
    dispatcher: { ...settings, mode: 'chat' }, peer: { ...settings, mode: 'chat' },
  } }));
  expect((await inspect()).overall).toContain('same session or automation');
  writeFileSync(fixture.path, stringify({ ...config, scheduling: undefined }));
  const periodic = { ...settings, mode: 'periodic', interval, timezone: 'UTC', instruction };
  host.inventory = [{ id: automationId, name: `i247:${installation}:peer`, workspaceId: workspace }];
  save(periodic);
  await expectNext('An existing ordinary chat cannot be selected');
  host.inventory = [{ id: automationId, name: 'unclaimed timer', workspaceId: workspace }];
  const selected = { ...periodic, automationId };
  writeFileSync(file, JSON.stringify({ installation, roles: { dispatcher: selected, peer: selected } }));
  expect((await inspect()).overall).toContain('same session or automation');
});

orcaTest('uses the configured model when effort is unspecified and the host supports the full command', async ({ fixture, host, save, expectNext }) => {
  delete fixture.config.profiles.worker.effort;
  writeFileSync(fixture.path, stringify(fixture.config));
  const base = { workspaceId: workspace };
  host.help = '--surface --reuse-session --disabled --workspace-mode --model';
  save({ ...base, mode: 'chat' });
  await expectNext("--model' 'configured' '--prompt'");
  save({ ...base, mode: 'periodic', interval, timezone: 'UTC', instruction });
  await expectNext("'--model' 'configured' '--workspace'");
  fixture.config.profiles.worker.provider = 'claude';
  writeFileSync(fixture.path, stringify(fixture.config));
  await expectNext('native Codex chat');
});

orcaTest('refuses a malformed plan, foreign role and stale binding without suggesting a launch', async ({ fixture, file, save, expectNext, inspect, installation, bind }) => {
  writeFileSync(file, 'malformed');
  await expect(inspect()).rejects.toThrow('Cannot read Orca startup plan');
  const settings = { mode: 'chat', workspaceId: workspace, observedProfile: profile };
  writeFileSync(file, JSON.stringify({ installation, roles: { foreign: settings } }));
  await expect(inspect()).rejects.toThrow('configured standalone roles');
  save(settings);
  bind();
  coreStore(fixture.config).update((state, persist) => {
    state!.bindings.dispatcher.status = 'stale';
    persist(state!);
  });
  await expectNext('stale or conflicting');
  vi.stubEnv('I247_INVOKED_LAUNCHER', undefined);
  expect((await inspect()).overall).toContain('through the installed i247 launcher');
});
