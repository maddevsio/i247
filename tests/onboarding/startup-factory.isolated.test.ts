import { http, projectedThread, reply } from '../fixtures/runtime/t3-transport.js';
import { observerTopology } from '../fixtures/configuration/observer-topology.js';
import { asymmetric } from '../fixtures/assertions/asymmetric.js';
import '../fixtures/onboarding/startup-mocks.js';
import { startupFactory } from '../../src/onboarding/startup-factory.js';
import { runStart } from '../../src/onboarding/start.js';
import { cliInput } from '../../src/cli/input.js';
import { afterEach, expect, it, vi } from 'vitest';
import * as YAML from 'yaml';
import * as files from 'node:fs';
import { join } from 'node:path';
import { installOrcaFixture, startupFixture, startupProbe, withStartupFixture } from '../fixtures/onboarding/startup.js';
import { probe } from '../../src/onboarding/process.js';
import { bootstrapFileMetadata } from '../../src/onboarding/bootstrap-transport.js';
import { registerBinding } from '../../src/config/state/bindings.js';
import { coreStore } from '../../src/config/state/core-store.js';
import { scheduleDeclarationSchema, schedulingSchema } from '../../src/config/schedule-config.js';
import { parseConfig } from '../../src/config/config.js';
import { recordRunnerObservation } from '../../src/schedules/schedule-observations.js';
import { schedulerOwnership } from '../../src/schedules/schedule-ownership.js';
afterEach(() => { vi.resetAllMocks(); vi.useRealTimers(); });
function graph(fixture: ReturnType<typeof startupFixture>, entrypoint = 'observer') {
  const role = fixture.config.roles.dispatcher;
  fixture.config = parseConfig({ ...fixture.config,
    roles: { observer: { ...role, permissions: [] }, planner: role, builder: { ...role, permissions: ['work.submit'] }, reviewer: { ...role, permissions: ['review.record'] } },
    topology: { entrypoint, actors: observerTopology(entrypoint).actors },
  });
}

function observeGraph() {
  ready();
  reply.thread = id => projection(projectedThread(id));
}

async function withBoundGraph(schedules: (fixture: ReturnType<typeof startupFixture>) => Record<string, unknown>, action: (fixture: ReturnType<typeof startupFixture>) => Promise<void>) {
  observeGraph();
  await withStartupFixture(async fixture => {
    graph(fixture);
    registerBinding(fixture.config, 'observer', 'observer-thread', 'Host receipt');
    registerBinding(fixture.config, 'planner', 'planner-thread', 'Host receipt');
    fixture.config.scheduling = schedulingSchema.parse({ command: ['t3'], alias: 'target', threads: {}, schedules: schedules(fixture) });
    await action(fixture);
  });
}

function observedScheduler(fixture: ReturnType<typeof startupFixture>, failed: boolean) {
  const settings = fixture.config.scheduling!.schedules.flow;
  if (settings.backend !== 'i247') throw new Error('Expected the fixture sensor schedule');
  const now = Date.now();
  recordRunnerObservation(fixture.config, 'flow', settings, { now, enabled: true,
    nextRunAt: new Date(now + 300000).toISOString(), lastAttempt: { at: new Date(now).toISOString(), result: failed ? 'failed' : 'success' } });
}

function projection(thread: object) {
  return Response.json({ projection: { thread } });
}

async function withObservedGraph(response: string | undefined, action: (fixture: ReturnType<typeof startupFixture>) => Promise<void>) {
  ready();
  await withStartupFixture(async fixture => {
    graph(fixture);
    registerBinding(fixture.config, 'observer', 'observed-thread', 'Host receipt');
    reply.thread = () => response === undefined ? new Response(null, { status: 404 }) : new Response(response);
    await action(fixture);
  });
}
function ready() {
  vi.mocked(probe).mockImplementation(startupProbe('main'));
}

it('reports an unavailable default branch as an unknown bootstrap observation', async () => {
  await withStartupFixture(async fixture => {
    expect((await startupFactory(fixture.config, 'selector')).step).toBe('bootstrap-observation');
  });
});

it.each([
  ['HTTP/2.0 404 Not Found', 'GitHub API request failed', 'bootstrap', undefined],
  ['HTTP/2.0 401 Unauthorized', 'GitHub API request failed', 'bootstrap-observation', undefined],
  ['', 'connection reset by peer', 'bootstrap-observation', undefined],
  ['HTTP/2.0 404 Not Found', '', 'bootstrap-observation', new Error('read interrupted')],
])('distinguishes a missing bootstrap file from failed observations (%s %s)', async (stdout, stderr, expected, error) => {
  ready();
  vi.mocked(bootstrapFileMetadata).mockReturnValueOnce({ pid: 1, output: [], signal: null, status: 1, stdout, stderr, error });
  await withStartupFixture(async fixture => {
    expect((await startupFactory(fixture.config, 'selector')).step).toBe(expected);
    expect(bootstrapFileMetadata).toHaveBeenCalledTimes(1);
  });
});

it('checks the three required paths on the encoded default branch and advances to state', async () => {
  vi.mocked(probe).mockImplementation(startupProbe('release/main'));
  const fixture = startupFixture(false);
  try {
    expect((await startupFactory(fixture.config, 'selector')).step).toBe('state');
    expect(vi.mocked(bootstrapFileMetadata).mock.calls).toEqual(
      ['i247.yaml', 'Makefile', '.github/ISSUE_TEMPLATE/task.md'].map(path =>
        [`repos/team/target/contents/${path}?ref=release%2Fmain`, fixture.root]));
    expect(probe).toHaveBeenCalledTimes(1);
  } finally { fixture.remove(); }
});

it('requires managed state and recovers actual routing without a GitHub handover writer', async () => {
  ready();
  const missing = startupFixture(false);
  try {
    expect(await startupFactory(missing.config, 'selector')).toMatchObject({ step: 'state', next: 'Identify the configured operator with config.operational before initializing this installation.' });
    coreStore(missing.config).initialize();
    expect(await startupFactory(missing.config, 'selector')).toMatchObject({ step: 'owner-resume', next: 'i247 state status' });
  }
  finally { missing.remove(); }
  await withStartupFixture(async fixture => {
    const result = await startupFactory(fixture.config, 'selector');
    expect(result.step).toBe('standalone-launch');
    expect(result.prompt).toContain("i247 briefing selector --role 'dispatcher' --section startup before acting");
    expect(result.prompt).toContain('state bind');
    expect(result.prompt).toContain('explicit owner-approved scope');
    files.writeFileSync(fixture.path, YAML.stringify(fixture.config));
    const output: string[] = [];
    await runStart(cliInput(['diagnostics', '--config', fixture.path], text => output.push(text)));
    expect(output.join('')).toContain('prompt:');
  });
});

it('requires readable setup and a recent successful scheduler pass before done', async () => {
  ready();
  vi.useFakeTimers().setSystemTime(1000000);
  const fixture = startupFixture();
  const project = fixture.config;
  try {
    project.scheduling = { command: ['custom-t3', '--host'], alias: 'factory', threads: { dispatcher: 'actual-thread' }, schedules: {} };
    reply.thread = () => new Response(null, { status: 404 });
    expect((await startupFactory(fixture.config, 'selector')).next).toContain('observe-orchestration');
    observeGraph();
    expect((await startupFactory(fixture.config, 'selector')).step).toBe('scheduling');
    project.scheduling.schedules.flow = scheduleDeclarationSchema.parse({ backend: 'i247', owner: 'dispatcher',
      timing: { kind: 'interval', intervalSeconds: 300 }, audience: ['dispatcher'], contents: { kind: 'sensors', sensors: ['flow'], condition: 'threshold' } });
    expect((await startupFactory(fixture.config, 'selector')).next).toBe('i247 schedule loop selector');
    files.mkdirSync(join(fixture.root, '.state'));
    const path = join(fixture.root, '.state/schedule.json');
    for (const at of [0, 1000001, 'invalid']) {
      files.writeFileSync(path, JSON.stringify({ [JSON.stringify(['flow', 'dispatcher', 'actual-thread'])]: { at } }));
      expect((await startupFactory(fixture.config, 'selector')).step).toBe('schedules');
    }
    const key = JSON.stringify(['flow', 'dispatcher', 'actual-thread']);
    const receipt = { at: 999999, data: 'digest', active: true, failed: true };
    files.writeFileSync(path, JSON.stringify({ [key]: receipt }));
    expect((await startupFactory(fixture.config, 'selector')).step).toBe('schedules');
    const release = schedulerOwnership(fixture.config, true, false);
    try {
      observedScheduler(fixture, true);
      expect(await startupFactory(fixture.config, 'selector')).toMatchObject({ step: 'schedules', next: 'i247 schedule status selector', checked: asymmetric.stringContaining('Execution or delivery failed') });
      vi.advanceTimersByTime(300001);
      expect((await startupFactory(fixture.config, 'selector')).next).toBe('i247 schedule status selector');
      files.writeFileSync(path, JSON.stringify({ [key]: { ...receipt, at: Date.now(), failed: false } }));
      expect((await startupFactory(fixture.config, 'selector')).step).toBe('schedules');
      observedScheduler(fixture, false);
      expect((await startupFactory(fixture.config, 'selector')).next).toBe('done');
    } finally { release(); }
  } finally { fixture.remove(); }
});

it('uses registered coordinator routing with the default command and reports absent schedules explicitly', async () => {
  ready();
  await withStartupFixture(async fixture => {
    delete fixture.config.scheduling;
    registerBinding(fixture.config, 'dispatcher', 'actual-thread', 'Observed existing T3 coordinator');
    observeGraph();
    expect(await startupFactory(fixture.config, 'selector')).toMatchObject({ step: 'scheduling', next: 'i247 config reference' });
  });
});

it.each(['observer', 'planner'])('plans the configured %s entrypoint with exact profile and stable host request, without state writes', async entrypoint => {
  ready();
  await withStartupFixture(async fixture => {
    graph(fixture, entrypoint);
    fixture.config.roles.planner.permissions.push('task.assign');
    const before = coreStore(fixture.config).read();
    const result = await startupFactory(fixture.config, 'selector');
    expect(result).toMatchObject({ step: 'standalone-launch', hostAction: {
      tool: 't3_thread_launch', role: entrypoint, bindingKey: entrypoint, root: fixture.root,
      profile: fixture.config.profiles.worker,
    } });
    const launch = 'Launch task-scoped roles as T3 delegates only for assigned work';
    if (entrypoint === 'planner') expect(result.prompt).toContain(launch);
    else expect(result.prompt).not.toContain(launch);
    expect(result.prompt).toContain('after a host receipt');
    expect(await startupFactory(fixture.config, 'selector')).toEqual(result);
    expect(coreStore(fixture.config).read()).toEqual(before);
  });
});

it('reuses idle standalone sessions, requests the next standalone and never launches delegates at boot', async () => {
  observeGraph();
  await withStartupFixture(async fixture => {
    graph(fixture);
    registerBinding(fixture.config, 'observer', 'observer-thread', 'Host receipt');
    expect((await startupFactory(fixture.config, 'selector')).hostAction?.role).toBe('planner');
    registerBinding(fixture.config, 'planner', 'planner-thread', 'Host receipt');
    const before = coreStore(fixture.config).read();
    expect(await startupFactory(fixture.config, 'selector')).toMatchObject({ step: 'scheduling', checked: asymmetric.stringContaining('idle sessions') });
    expect(await startupFactory(fixture.config, 'selector')).not.toHaveProperty('hostAction');
    expect(coreStore(fixture.config).read()).toEqual(before);
    expect(http.mock.calls.map(([url]) => url.pathname).filter(path => path.endsWith('/bounded'))).toEqual(
      ['observer-thread', 'observer-thread', 'planner-thread', 'observer-thread', 'planner-thread']
        .map(id => `/api/orchestration/threads/${id}/bounded`));
  });
});

it.each([undefined, 'invalid', '{}', JSON.stringify({ projection: { thread: { id: 'observed-thread' } } }),
  JSON.stringify({ projection: { thread: projectedThread('other') } }),
  JSON.stringify({ projection: { thread: { ...projectedThread('observed-thread'), deletedAt: '2026-11-24T19:00:00.000Z' } } })])('preserves unreadable or unknown recorded sessions (%s)', async response => {
  await withObservedGraph(response, async fixture => {
    expect(await startupFactory(fixture.config, 'selector')).toMatchObject({ step: 'thread-observation', next: asymmetric.stringContaining("observe-orchestration --thread 'observed-thread'") });
    expect(await startupFactory(fixture.config, 'selector')).not.toHaveProperty('hostAction');
  });
});

it('does not revive archived sessions or silently replace stale/pinned bindings', async () => {
  await withObservedGraph(JSON.stringify({ projection: { thread: { ...projectedThread('observed-thread'), archivedAt: '2026-11-24T19:00:00.000Z' } } }), async fixture => {
    expect((await startupFactory(fixture.config, 'selector')).step).toBe('archived-session');
    coreStore(fixture.config).update((state, save) => { state!.bindings.observer.status = 'stale'; save(state!); });
    expect((await startupFactory(fixture.config, 'selector')).step).toBe('binding-correction');
    coreStore(fixture.config).update((state, save) => { state!.bindings.observer.status = 'registered'; save(state!); });
    fixture.config.scheduling = { command: ['t3'], alias: 'target', threads: { observer: 'pinned-thread' }, schedules: {} };
    expect((await startupFactory(fixture.config, 'selector')).step).toBe('binding-correction');
  });
});

it('preserves initialized-state admission, recovery hold and explicit STOP before graph launch planning', async () => {
  const fixture = startupFixture(false);
  ready();
  try {
    graph(fixture);
    expect((await startupFactory(fixture.config, 'selector')).step).toBe('state');
    coreStore(fixture.config).initialize();
    expect((await startupFactory(fixture.config, 'selector')).step).toBe('owner-resume');
    coreStore(fixture.config).update((state, save) => { state!.recovery.hold = false; state!.stop = { active: true, source: 'OWNER STOP' }; save(state!); });
    const before = coreStore(fixture.config).read();
    expect((await startupFactory(fixture.config, 'selector')).step).toBe('owner-resume');
    expect(coreStore(fixture.config).read()).toEqual(before);
  } finally { fixture.remove(); }
});

it('continues from the canonical standalone graph to existing scheduler receipts', async () => {
  await withBoundGraph(() => ({ flow: { backend: 'i247', owner: 'planner',
    timing: { kind: 'interval', intervalSeconds: 300 }, audience: ['planner'], contents: { kind: 'sensors', sensors: ['flow'], condition: 'threshold' } },
  }), async fixture => {
    expect((await startupFactory(fixture.config, 'selector')).step).toBe('schedules');
    files.mkdirSync(join(fixture.root, '.state'));
    files.writeFileSync(join(fixture.root, '.state/schedule.json'), JSON.stringify({
      [JSON.stringify(['flow', 'planner', 'planner-thread'])]: { at: Date.now(), failed: false },
    }));
    expect((await startupFactory(fixture.config, 'selector')).step).toBe('schedules');
    // The pass timestamp can be captured before the wall clock advances during receipt construction.
    vi.spyOn(Date, 'now').mockReturnValueOnce(Date.now() - 1);
    const release = schedulerOwnership(fixture.config, true, false);
    try {
      observedScheduler(fixture, false);
      expect((await startupFactory(fixture.config, 'selector')).step).toBe('done');
    } finally { release(); }
    coreStore(fixture.config).update((state, save) => {
      const receipt = Object.values(state!.schedules!)[0];
      receipt.enabled = true;
      receipt.schedulerId = '999999999';
      delete receipt.processInstance;
      save(state!);
    });
    const before = coreStore(fixture.config).read();
    expect(await startupFactory(fixture.config, 'selector')).toMatchObject({ next: 'i247 schedule loop selector',
      checked: asymmetric.stringContaining('i247 Scheduler stopped') });
    expect(coreStore(fixture.config).read()).toEqual(before);

  });
});


it('does not report declared T3 wakeups as installed timers without actual observations', async () => {
  await withBoundGraph(() => ({ wakeup: { backend: 't3', owner: 'planner', audience: ['observer'],
    timing: { kind: 'interval', intervalSeconds: 60 }, contents: { kind: 'prompt', prompt: 'Observe approved work.' } },
  }), async fixture => {
    expect(await startupFactory(fixture.config, 'selector')).toMatchObject({ step: 'schedules', checked: asymmetric.stringContaining('not an installed timer') });
  });
});


it('preserves and reads a mixed topology’s already bound Orca chat from T3 startup', async () => {
  observeGraph();
  try {
    await withStartupFixture(async fixture => {
      const cli = installOrcaFixture(fixture.root);
      const baseline = vi.mocked(probe).getMockImplementation()!;
      vi.mocked(probe).mockImplementation((command, ...args) => command === cli ? undefined : baseline(command, ...args));
      registerBinding(fixture.config, 'dispatcher', 'orca-chat', 'observed chat', undefined,
        { backend: 'orca', surface: 'chat', sessionId: 'orca-chat' });
      expect(await startupFactory(fixture.config, 'selector')).toMatchObject({ step: 'chat-observation', checked: 'Recorded Orca chat for dispatcher is unverified; preserve the binding and inspect the actual chat.', next: 'i247 startup --ade orca selector' });
      const workspace = 'orca-workspace';
      const profile = fixture.config.profiles[fixture.config.roles.dispatcher.profile];
      const chat = { kind: 'chat', orcaSessionId: 'orca-chat',
        places: [{ kind: 'chat', agent: profile.provider, hostId: 'local', worktreeId: workspace }] };
      const observations = {
        worktree: { truncated: false, worktrees: [{ id: workspace, path: fixture.root, hostId: 'local', isArchived: false, isBare: false }] },
        agent: chat,
        status: { app: { running: true, pid: 42 }, runtime: { reachable: true, runtimeId: 'fixture-runtime' } },
      };
      vi.mocked(probe).mockImplementation((command, args, ...rest) => {
        if (command === cli) return JSON.stringify({ ok: true, result: observations[args[0] as keyof typeof observations] });
        if (command === process.execPath) {
          const settings = { ...profile.options, model: profile.model, effort: profile.effort };
          return JSON.stringify({ current: { ...settings, confirmed: Object.keys(settings) } });
        }
        return baseline(command, args, ...rest);
      });
      expect(await startupFactory(fixture.config, 'selector')).toMatchObject({ step: 'scheduling' });
    });
  } finally { vi.unstubAllEnvs(); }
});
