import '../fixtures/onboarding/startup-mocks.js';
import { projectedThread, reply } from '../fixtures/runtime/t3-transport.js';
import { join } from 'node:path';
import { writeFileSync } from 'node:fs';
import { stringify } from 'yaml';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { runCli } from '../../src/cli/cli.js';
import { registerBinding } from '../../src/config/state/bindings.js';
import { coreStore } from '../../src/config/state/core-store.js';
import { loadConfig } from '../../src/config/file.js';
import { asymmetric } from '../fixtures/assertions/asymmetric.js';
import { bindScheduleObservation } from '../../src/schedules/schedule-observations.js';
import { startupFixture, startupProbe } from '../fixtures/onboarding/startup.js';
import { observeT3ScheduleDestination, writeT3Schedule } from '../../src/ade/t3/observe.js';
import { scheduleDeclarationSchema } from '../../src/config/schedule-config.js';
import { VerbRefusal } from '../../src/model/verb-refusal.js';
import { nativeCatalog } from '../../src/native/catalog.js';
import { probe } from '../../src/onboarding/process.js';

vi.mock('../../src/ade/t3/observe.js', () => ({ observeT3ScheduleDestination: vi.fn(), writeT3Schedule: vi.fn() }));
const observe = vi.mocked(observeT3ScheduleDestination);
const write = vi.mocked(writeT3Schedule);
const owner = 'dispatcher';
const ownerThread = 'owner-thread';
const recipient = 'observer';
const thread = {
  id: 'recipient-thread', projectId: 'host-project', archivedAt: null, deletedAt: null,
  modelSelection: { instanceId: 'codex', model: 'receiver-model' },
  runtimeMode: 'approval-required' as const, interactionMode: 'default' as const,
};
const title = 'i247:target:wakeup';
const prompt = 'Inspect approved work.';
const matching = { id: 'actual-host-id', title: 'Existing manual schedule', enabled: true, prompt,
  projectId: thread.projectId, threadId: thread.id, schedule: { type: 'interval' as const, everyMs: 300000 } };
type Task = Awaited<ReturnType<typeof observeT3ScheduleDestination>>['tasks'][number];
let fixture: ReturnType<typeof startupFixture>;
let tasks: Task[];
let output: string;

function configure(input: Record<string, unknown> = {}, isolated = true) {
  const initial = fixture.config;
  const wakeup = scheduleDeclarationSchema.parse({
    backend: 't3', owner, audience: [recipient], timing: { kind: 'interval', intervalSeconds: 300 },
    contents: { kind: 'prompt', prompt }, ...input,
  });
  writeFileSync(fixture.path, stringify({
    ...initial, githubReadiness: { ...initial.githubReadiness, testFixture: isolated },
    roles: {
      [owner]: { profile: 'worker', permissions: ['config.operational'] },
      [recipient]: { profile: 'worker', permissions: [] },
      alternate: { profile: 'worker', permissions: ['config.operational'] },
    },
    topology: { entrypoint: owner, actors: {
      [owner]: { placement: 'standalone' }, [recipient]: { placement: 'standalone' }, alternate: { placement: 'standalone' },
    } },
    scheduling: { command: ['t3'], schedules: { wakeup } },
  }));
  const config = loadConfig(fixture.path);
  registerBinding(config, owner, ownerThread, 'Fixture owner');
  registerBinding(config, recipient, thread.id, 'Fixture recipient');
}

function snapshot(environmentId = 'T3-local') {
  return { environmentId, thread, tasks, kind: 't3-schedules' as const, timeZone: 'Europe/Moscow' };
}

function cli(args: string[], format = 'json') {
  output = '';
  return runCli([...args, '--quiet', '--config', fixture.path, '--format', format], text => { output += text; });
}

const diagnose = (format?: string) => cli(['diagnostics', '--id', 'wakeup'], format);
const apply = (role = owner, session = ownerThread) =>
  cli(['schedule', 'apply', '--id', 'wakeup', '--role', role, '--session', session]);

beforeEach(() => {
  fixture = startupFixture();
  tasks = [];
  configure();
  observe.mockImplementation(async () => snapshot());
});
afterEach(() => {
  vi.resetAllMocks();
  fixture.remove();
});

it('observes the bound recipient, reports exact creation parameters, and does not write', async () => {
  await diagnose();
  expect(observe).toHaveBeenCalledExactlyOnceWith(thread.id);
  expect(JSON.parse(output)).toMatchObject({
    status: 'missing', candidates: [], desired: {
      title, prompt, threadId: thread.id, projectId: thread.projectId, schedule: matching.schedule,
      enabled: true, threadMode: 'continue', modelSelection: thread.modelSelection, runtimeMode: thread.runtimeMode,
    }, next: asymmetric.stringContaining('--id wakeup --role dispatcher'),
  });
  await diagnose('text');
  expect(output).toContain('parameters: ');
  expect(write).not.toHaveBeenCalled();
});

it('reports a paused task by its existing ID and enables it with readback', async () => {
  tasks = [{ ...matching, enabled: false }];
  await diagnose('text');
  expect(output).toContain('wakeup: paused · actual-host-id (paused)');
  expect(output).toContain('schedule apply');
  write.mockImplementationOnce(async () => {
    tasks = [matching];
    return {};
  });
  await apply();
  expect(write).toHaveBeenCalledExactlyOnceWith('T3-local', {
    tag: 'scheduledTasks.setEnabled', payload: { id: matching.id, enabled: true },
  });
  expect(JSON.parse(output)).toMatchObject({ status: 'match', action: 'enabled' });
  await cli(['schedule', 'apply', '--id', 'wakeup', '--role', owner, '--session', ownerThread], 'text');
  expect(output).toContain('reused · wakeup: match');
  expect(write).toHaveBeenCalledTimes(1);
});

function createInT3(loseReply = false) {
  write.mockImplementationOnce(async (_environment, request) => {
    const desired = request.payload as Task & { commandId: string };
    const task = { ...desired, id: 'scheduled-task:' + desired.commandId };
    tasks.push(task);
    if (loseReply) throw new VerbRefusal('T3_DISCONNECTED: lost reply after commit');
    return { task };
  });
}

it('creates exactly one enabled schedule when applying twice and preserves installation state', async () => {
  const state = coreStore(loadConfig(fixture.path));
  const before = state.read();
  createInT3();
  await apply();
  expect(JSON.parse(output)).toMatchObject({ status: 'match', action: 'created' });
  await apply();
  expect(JSON.parse(output)).toMatchObject({ status: 'match', action: 'reused' });
  expect(tasks).toHaveLength(1);
  expect(write).toHaveBeenCalledExactlyOnceWith('T3-local', {
    tag: 'scheduledTasks.upsert', payload: asymmetric.objectContaining({ title, prompt, threadId: thread.id }),
  });
  expect(state.read()).toEqual(before);
});

it.each([300, 600])('applies two declarations independently with a shared recipient and prompt and second cadence %s', async intervalSeconds => {
  const config = loadConfig(fixture.path);
  const { wakeup } = config.scheduling!.schedules;
  const alternate = { ...wakeup, owner: 'alternate', timing: { kind: 'interval', intervalSeconds } };
  writeFileSync(fixture.path, stringify({ ...config, scheduling: { ...config.scheduling,
    schedules: { wakeup, alternate },
  } }));
  registerBinding(config, 'alternate', 'alternate-thread', 'Fixture owner');

  const first = { ...matching, title, enabled: false };
  tasks = [first];
  await cli(['diagnostics', '--id', 'alternate']);
  expect(JSON.parse(output)).toMatchObject({ status: 'missing', candidates: [] });
  createInT3();
  const applyAlternate = () => cli(['schedule', 'apply', '--id', 'alternate', '--role', 'alternate', '--session', 'alternate-thread']);
  await applyAlternate();
  await applyAlternate();
  expect(JSON.parse(output)).toMatchObject({ action: 'reused' });
  expect(write).toHaveBeenCalledExactlyOnceWith('T3-local', {
    tag: 'scheduledTasks.upsert', payload: asymmetric.objectContaining({ title: 'i247:target:alternate' }),
  });
  expect(tasks).toEqual([first, asymmetric.objectContaining({ enabled: true, title: 'i247:target:alternate' })]);
});

it('reobserves after a lost reply and succeeds only with the expected observed result', async () => {
  write.mockRejectedValueOnce(new VerbRefusal('T3_DISCONNECTED: lost reply'));
  await expect(apply()).rejects.toThrow(/lost reply.*Reobserved/s);
  expect(observe).toHaveBeenCalledTimes(2);

  createInT3(true);
  await apply();
  expect(JSON.parse(output)).toMatchObject({ action: 'created' });
  expect(write).toHaveBeenCalledTimes(2);
});

it('refuses an unverified write even if a different server or schedule now matches', async () => {
  createInT3();
  observe.mockImplementationOnce(async () => snapshot()).mockImplementationOnce(async () => snapshot('different-host'));
  await expect(apply()).rejects.toThrow('could not be verified');
  tasks = [];
  write.mockImplementationOnce(async () => { tasks = [matching]; });
  await expect(apply()).rejects.toThrow('could not be verified');
  expect(write).toHaveBeenCalledTimes(2);
});

it('reports mismatch fields by ID and never changes a mismatching or duplicate schedule', async () => {
  tasks = [{ ...matching, title, prompt: 'Different', threadId: null, schedule: { type: 'webhook' }, threadMode: 'new_thread' }];
  await diagnose('text');
  expect(output).toContain('actual-host-id (enabled; differs: threadId, prompt, schedule, threadMode)');
  await expect(apply()).rejects.toThrow('mismatch');
  tasks = [{ ...matching, title: 'wakeup', prompt: 'Different', threadId: null }];
  await expect(apply()).rejects.toThrow('differs: threadId, prompt');
  tasks = [matching, { ...matching, id: 'duplicate' }];
  await expect(apply()).rejects.toThrow(/actual-host-id.*duplicate.*multiple T3 tasks/s);
  expect(write).not.toHaveBeenCalled();
});

it('refuses apply before contacting T3 when the recipient is unbound or ambiguous', async () => {
  const config = loadConfig(fixture.path);
  coreStore(config).update((state, save) => { delete state!.bindings[recipient]; save(state!); });
  await diagnose();
  expect(JSON.parse(output)).toMatchObject({ status: 'unbound', next: asymmetric.stringContaining('recipient observer') });
  await expect(apply()).rejects.toThrow('unbound');
  configure({ audience: [recipient, owner] });
  await expect(apply()).rejects.toThrow('one existing thread');
  expect(observe).not.toHaveBeenCalled();
  expect(write).not.toHaveBeenCalled();
});

it.each([
  ['T3_THREAD_NOT_FOUND: vanished', 'unbound', 'reconcile its binding'],
  ['T3_UNAVAILABLE: local server', 'unreachable', 'Verify the local T3 runtime'],
])('reports backend observation failure %s with its next action', async (message, status, next) => {
  observe.mockRejectedValueOnce(new VerbRefusal(message));
  await diagnose();
  expect(JSON.parse(output)).toMatchObject({ status, next: asymmetric.stringContaining(next) });
  expect(write).not.toHaveBeenCalled();
});

it('uses a configured context and does not enable an intentionally disabled task', async () => {
  const config = loadConfig(fixture.path);
  writeFileSync(join(fixture.root, 'NOTE.md'), 'Configured details');
  writeFileSync(fixture.path, stringify({
    ...config, context: { note: 'NOTE.md' }, scheduling: {
      ...config.scheduling, schedules: { wakeup: { ...config.scheduling!.schedules.wakeup,
        enabled: false, contents: { kind: 'context', reference: 'note' } } },
    },
  }));
  const contextual = { ...matching, title, prompt: 'Use configured context note: NOTE.md' };
  tasks = [contextual];
  await expect(apply()).rejects.toThrow(/differs: enabled/);
  tasks = [{ ...contextual, enabled: false }];
  await apply();
  expect(JSON.parse(output)).toMatchObject({ action: 'reused' });
  expect(write).not.toHaveBeenCalled();
});

it('compares the existing one-time cadence and refuses to re-enable an elapsed occurrence', async () => {
  const runAt = '2000-01-01T12:00:00Z';
  configure({ timing: { kind: 'once', at: runAt } });
  tasks = [{ ...matching, enabled: false, schedule: { type: 'once', runAt } }];
  await diagnose();
  expect(JSON.parse(output)).toMatchObject({ status: 'paused' });
  await expect(apply()).rejects.toThrow('one-time T3 schedule is in the past');
  expect(write).not.toHaveBeenCalled();
});

it('reports operate permission immediately without a second attempt', async () => {
  write.mockRejectedValueOnce(new VerbRefusal('T3_AUTH_FAILED: T3 denied orchestration:operate permission'));
  await expect(apply()).rejects.toThrow('denied orchestration:operate');
  expect(observe).toHaveBeenCalledTimes(1);
  expect(write).toHaveBeenCalledTimes(1);
});

it('requires explicit trusted role and session, the declared owner and its actual binding', async () => {
  await expect(cli(['schedule', 'apply', '--id', 'wakeup'])).rejects.toThrow('trusted --role and --session');
  await expect(apply(recipient, thread.id)).rejects.toThrow('Forbidden: config.operational');
  await expect(apply('alternate')).rejects.toThrow('declared schedule owner');
  await expect(apply(owner, 'wrong-thread')).rejects.toThrow('current owner session');
  await expect(cli(['schedule', 'status', '--id', 'wakeup'])).rejects.toThrow('--id requires schedule apply');
  await expect(cli(['diagnostics', '--id', 'unknown'])).rejects.toThrow('No configured T3 schedule');
  expect(observe).not.toHaveBeenCalled();
});

it('preserves STOP and the released writer boundary before applying', async () => {
  configure({}, false);
  await expect(apply()).rejects.toThrow('Live writes require a verified release');
  const config = loadConfig(fixture.path);
  const uninitialized = startupFixture(false);
  try {
    writeFileSync(fixture.path, stringify({ ...config, state: uninitialized.config.state, scheduling: {
      ...config.scheduling, threads: { [owner]: ownerThread },
    } }));
    await expect(apply()).rejects.toThrow('initialized installation state');
  } finally { uninitialized.remove(); }
  expect(observe).not.toHaveBeenCalled();
});

it('includes live schedule reports in the ordinary bootstrap diagnostics once the graph is readable', async () => {
  vi.mocked(nativeCatalog).mockReturnValue({ field: { id: 'fixture', options: [] }, types: [] });
  const config = loadConfig(fixture.path);
  registerBinding(config, 'alternate', 'another-thread', 'Fixture standalone role');
  reply.thread = id => Response.json({ projection: { thread: projectedThread(id) } });
  vi.mocked(probe).mockImplementation(startupProbe('main'));
  await cli(['diagnostics']);
  expect(JSON.parse(output)).toMatchObject({ step: 'schedules', schedules: [{ status: 'missing' }] });
  tasks = [matching];
  await cli(['diagnostics'], 'text');
  expect(output).toContain('step: done');
  expect(output).toContain('wakeup: match · actual-host-id (enabled)');
  expect(write).not.toHaveBeenCalled();

  const flow = { backend: 'i247', owner, audience: [recipient], timing: { kind: 'interval', intervalSeconds: 300 },
    contents: { kind: 'sensors', sensors: ['flow'], condition: 'changed' } };
  const withFlow = (schedules: Record<string, unknown>) => writeFileSync(fixture.path, stringify({
    ...config, scheduling: { command: ['t3'], schedules: { ...schedules, flow } },
  }));
  withFlow(config.scheduling!.schedules);
  await cli(['diagnostics']);
  expect(JSON.parse(output)).toMatchObject({ step: 'schedules', schedules: [{ status: 'match' }], next: asymmetric.stringContaining('schedule loop') });
  withFlow({});
  await cli(['diagnostics']);
  expect(JSON.parse(output)).toMatchObject({ step: 'schedules', next: asymmetric.stringContaining('schedule loop') });
});

it('recognizes a registered host ID whose project, title and prompt have since drifted', async () => {
  const config = loadConfig(fixture.path);
  bindScheduleObservation(config, { role: owner, sessionId: ownerThread }, {
    installationId: coreStore(config).read()!.installation.id,
    scheduleId: 'wakeup', backend: 't3', schedulerId: matching.id, observedAt: new Date().toISOString(),
    source: 'Observed host fixture', availability: 'observed', enabled: true,
    nextRunAt: null, ownerSession: ownerThread, recipients: { [recipient]: thread.id }, acceptedRevision: null,
    timing: { kind: 'interval', intervalSeconds: 300 }, contents: { kind: 'prompt', prompt },
  });
  tasks = [{ ...matching, projectId: 'other-project', prompt: 'Different' }];
  await expect(apply()).rejects.toThrow('differs: projectId, prompt');
  expect(write).not.toHaveBeenCalled();
});

it('reuses a portable T3 continuation with the configured service tier and retains its host receipt', async () => {
  configure({ backend: 'ade' });
  tasks = [{ ...matching, nextRunAt: new Date(Date.now() + 300_000).toISOString() }];
  const modelSelection = { instanceId: 'codex', model: 'configured', options: [
    { id: 'reasoningEffort', value: 'high' }, { id: 'serviceTier', value: 'default' }, { id: 'otherHostDefault', value: true },
  ] };
  observe.mockImplementation(async () => ({ ...snapshot(), thread: { ...thread, modelSelection } }));
  await diagnose();
  expect(JSON.parse(output)).toMatchObject({ status: 'unrecorded', candidates: [{ task: { id: matching.id } }] });
  await apply();
  expect(write).not.toHaveBeenCalled();
  await cli(['schedule', 'status']);
  const status = JSON.parse(output);
  expect(status.schedules[0]).toMatchObject({ effectiveBackend: 't3', status: 'active',
    observations: [{ schedulerId: matching.id, nextRunAt: tasks[0].nextRunAt }] });
  await diagnose();
  expect(JSON.parse(output)).toMatchObject({ status: 'match', candidates: [{ task: { id: matching.id } }] });
  modelSelection.options[0].value = 'medium';
  await diagnose();
  expect(JSON.parse(output)).toMatchObject({ status: 'mismatch', next: asymmetric.stringContaining('T3 profile mismatch') });
});

it('forces an Orca declaration onto the verified T3 binding and reports its receipt without a caller', async () => {
  configure({ backend: 'orca' });
  const modelSelection = { instanceId: 'codex', model: 'configured', options: [{ id: 'reasoningEffort', value: 'high' }] };
  tasks = [matching];
  observe.mockImplementation(async () => ({ ...snapshot(), thread: { ...thread, modelSelection } }));
  await cli(['schedule', 'apply', '--id', 'wakeup', '--role', owner, '--session', ownerThread, '--override-config-ade']);
  expect(write).not.toHaveBeenCalled();
  await cli(['schedule', 'status']);
  expect(JSON.parse(output).schedules[0]).toMatchObject({ effectiveBackend: 't3', declaredBackend: 'orca',
    observations: [{ schedulerId: matching.id, configAdeOverride: true }] });
});
