import { asymmetric } from '../fixtures/assertions/asymmetric.js';
import '../fixtures/onboarding/startup-mocks.js';
import { startupFactory } from '../../src/onboarding/startup-factory.js';
import { runStart } from '../../src/onboarding/start.js';
import { cliInput } from '../../src/cli/cli-input.js';
import { afterEach, expect, it, vi } from 'vitest';
import * as YAML from 'yaml';
import * as files from 'node:fs';
import { join } from 'node:path';
import { startupFixture, withStartupFixture } from '../fixtures/onboarding/startup.js';
import { probe } from '../../src/onboarding/process.js';
import { registerBinding } from '../../src/config/state/bindings.js';
import { coreStore } from '../../src/config/state/core-store.js';
import { scheduleDeclarationSchema, schedulingSchema } from '../../src/config/schedule-config.js';
import { parseConfig } from '../../src/config/config.js';
import { recordRunnerObservation } from '../../src/schedules/schedule-observations.js';
import * as processes from '../../src/platform/process-instance.js';
afterEach(() => { vi.resetAllMocks(); vi.useRealTimers(); });
function graph(fixture: ReturnType<typeof startupFixture>, entrypoint = 'observer') {
  const role = fixture.config.roles.dispatcher;
  fixture.config = parseConfig({ ...fixture.config,
    roles: { observer: { ...role, permissions: [] }, planner: role, builder: { ...role, permissions: ['work.submit'] }, reviewer: { ...role, permissions: ['review.record'] } },
    topology: { entrypoint, actors: {
      observer: { placement: 'standalone' },
      planner: { placement: 'standalone' },
      builder: { placement: 'delegate', parent: 'planner' }, reviewer: { placement: 'delegate', parent: 'planner' },
    } },
  });
}

function observeGraph() {
  ready();
  const original = vi.mocked(probe).getMockImplementation()!;
  vi.mocked(probe).mockImplementation((cmd, args, cwd) => args[0] === 'thread'
    ? JSON.stringify({ thread: { threadId: args[2], runCount: 0, archived: false } }) : original(cmd, args, cwd));
}

function withBoundGraph(schedules: (fixture: ReturnType<typeof startupFixture>) => Record<string, unknown>, action: (fixture: ReturnType<typeof startupFixture>) => void) {
  observeGraph();
  withStartupFixture(fixture => {
    graph(fixture);
    registerBinding(fixture.config, 'observer', 'observer-thread', 'Host receipt');
    registerBinding(fixture.config, 'planner', 'planner-thread', 'Host receipt');
    fixture.config.scheduling = schedulingSchema.parse({ command: ['t3'], alias: 'target', threads: {}, schedules: schedules(fixture) });
    action(fixture);
  });
}

function observedScheduler(fixture: ReturnType<typeof startupFixture>, failed: boolean) {
  const settings = fixture.config.scheduling!.schedules.flow;
  if (settings.backend !== 'i247') throw new Error('Expected the fixture sensor schedule');
  const now = Date.now();
  recordRunnerObservation(fixture.config, 'flow', settings, { now, enabled: true,
    nextRunAt: new Date(now + 300000).toISOString(), lastAttempt: { at: new Date(now).toISOString(), result: failed ? 'failed' : 'success' } });
}

function withObservedGraph(response: string | undefined, action: (fixture: ReturnType<typeof startupFixture>) => void) {
  ready();
  withStartupFixture(fixture => {
    graph(fixture);
    registerBinding(fixture.config, 'observer', 'observed-thread', 'Host receipt');
    const original = vi.mocked(probe).getMockImplementation()!;
    vi.mocked(probe).mockImplementation((cmd, args, cwd) => args[0] === 'thread' ? response : original(cmd, args, cwd));
    action(fixture);
  });
}
function ready() {
  vi.mocked(probe).mockImplementation((cmd, args) => {
    if (cmd === 'node') return 'v24.0.0';
    if (args.includes('defaultBranchRef')) return JSON.stringify({ defaultBranchRef: { name: 'main' } });
    if (args[0] === '--host') return JSON.stringify({ thread: { threadId: 'actual-thread', runCount: 1, archived: false } });
    return 'available';
  });
}

it('requires observed default-branch bootstrap files and an OWNER merge', () => {
  withStartupFixture(fixture => {
    expect(startupFactory(fixture.config, 'selector')).toMatchObject({ step: 'bootstrap', checked: asymmetric.stringContaining('OWNER') });
    ready();
    const original = vi.mocked(probe).getMockImplementation()!;
    vi.mocked(probe).mockImplementation((cmd, args, cwd) => args[1]?.includes('Makefile') ? undefined : original(cmd, args, cwd));
    expect(startupFactory(fixture.config, 'selector').step).toBe('bootstrap');
  });
});

it('requires managed state and recovers actual routing without a GitHub handover writer', () => {
  ready();
  const missing = startupFixture(false);
  try {
    expect(startupFactory(missing.config, 'selector')).toMatchObject({ step: 'state', next: 'i247 state status selector' });
    coreStore(missing.config).initialize();
    expect(startupFactory(missing.config, 'selector')).toMatchObject({ step: 'owner-resume', next: 'i247 state status selector' });
  }
  finally { missing.remove(); }
  withStartupFixture(fixture => {
    const result = startupFactory(fixture.config, 'selector');
    expect(result.step).toBe('standalone-launch');
    expect(result.prompt).toContain('--role \'dispatcher\'');
    expect(result.prompt).toContain('state bind');
    expect(result.prompt).toContain('explicit owner-approved scope');
    files.writeFileSync(fixture.path, YAML.stringify(fixture.config));
    const output: string[] = [];
    runStart(cliInput(['diagnostics', '--config', fixture.path], text => output.push(text)));
    expect(output.join('')).toContain('prompt:');
  });
});

it('requires readable setup and a recent successful scheduler pass before done', () => {
  ready();
  vi.useFakeTimers().setSystemTime(1000000);
  const fixture = startupFixture();
  const project = fixture.config;
  try {
    project.handover = { driver: 'github', issue: 12 };
    project.scheduling = { command: ['custom-t3', '--host'], alias: 'factory', threads: { dispatcher: 'actual-thread' }, schedules: {} };
    const original = vi.mocked(probe).getMockImplementation()!;
    vi.mocked(probe).mockImplementation((cmd, args, cwd) => cmd === 'custom-t3' ? undefined : original(cmd, args, cwd));
    expect(startupFactory(fixture.config, 'selector').next).toContain('thread show');
    for (const response of ['invalid', '{}']) {
      vi.mocked(probe).mockImplementation((cmd, args, cwd) => cmd === 'custom-t3' ? response : original(cmd, args, cwd));
      expect(startupFactory(fixture.config, 'selector').step).toBe('thread-observation');
    }
    ready();
    expect(startupFactory(fixture.config, 'selector').step).toBe('scheduling');
    project.scheduling.schedules.flow = scheduleDeclarationSchema.parse({ backend: 'i247', owner: 'dispatcher',
      timing: { kind: 'interval', intervalSeconds: 300 }, audience: ['dispatcher'], contents: { kind: 'sensors', sensors: ['flow'], condition: 'threshold' } });
    expect(startupFactory(fixture.config, 'selector').next).toBe('i247 schedule loop selector');
    files.mkdirSync(join(fixture.root, '.state'));
    const path = join(fixture.root, '.state/schedule.json');
    for (const at of [0, 1000001, 'invalid']) {
      files.writeFileSync(path, JSON.stringify({ [JSON.stringify(['flow', 'dispatcher', 'actual-thread'])]: { at } }));
      expect(startupFactory(fixture.config, 'selector').step).toBe('schedules');
    }
    const key = JSON.stringify(['flow', 'dispatcher', 'actual-thread']);
    const receipt = { at: 999999, data: 'digest', active: true, failed: true };
    files.writeFileSync(path, JSON.stringify({ [key]: receipt }));
    expect(startupFactory(fixture.config, 'selector').step).toBe('schedules');
    observedScheduler(fixture, true);
    expect(startupFactory(fixture.config, 'selector')).toMatchObject({ step: 'schedules', next: 'i247 schedule status selector', checked: asymmetric.stringContaining('Last execution or delivery failed') });
    vi.advanceTimersByTime(300001);
    expect(startupFactory(fixture.config, 'selector').next).toBe('i247 schedule status selector');
    files.writeFileSync(path, JSON.stringify({ [key]: { ...receipt, at: Date.now(), failed: false } }));
    expect(startupFactory(fixture.config, 'selector').step).toBe('schedules');
    observedScheduler(fixture, false);
    expect(startupFactory(fixture.config, 'selector').next).toBe('done');
  } finally { fixture.remove(); }
});

it('uses registered coordinator routing with the default command and reports absent schedules explicitly', () => {
  ready();
  withStartupFixture(fixture => {
    delete fixture.config.scheduling;
    registerBinding(fixture.config, 'dispatcher', 'actual-thread', 'Observed existing T3 coordinator');
    const original = vi.mocked(probe).getMockImplementation()!;
    vi.mocked(probe).mockImplementation((command, args, cwd) => args[0] === 'thread'
      ? JSON.stringify({ thread: { threadId: 'actual-thread', runCount: 1, archived: false } }) : original(command, args, cwd));
    expect(startupFactory(fixture.config, 'selector')).toMatchObject({ step: 'scheduling', next: 'i247 config reference' });
  });
});

it.each(['observer', 'planner'])('plans the configured %s entrypoint with exact profile and stable host request, without state writes', entrypoint => {
  ready();
  withStartupFixture(fixture => {
    graph(fixture, entrypoint);
    const before = coreStore(fixture.config).read();
    const result = startupFactory(fixture.config, 'selector');
    expect(result).toMatchObject({ step: 'standalone-launch', hostAction: {
      tool: 't3_thread_launch', role: entrypoint, bindingKey: entrypoint, root: fixture.root,
      profile: fixture.config.profiles.worker,
    } });
    expect(result.prompt).toContain('Delegate specialists only for assigned work');
    expect(result.prompt).toContain('after a host receipt');
    expect(startupFactory(fixture.config, 'selector')).toEqual(result);
    expect(coreStore(fixture.config).read()).toEqual(before);
  });
});

it('reuses idle standalone sessions, requests the next standalone and never launches delegates at boot', () => {
  observeGraph();
  withStartupFixture(fixture => {
    graph(fixture);
    registerBinding(fixture.config, 'observer', 'observer-thread', 'Host receipt');
    expect(startupFactory(fixture.config, 'selector').hostAction?.role).toBe('planner');
    registerBinding(fixture.config, 'planner', 'planner-thread', 'Host receipt');
    const before = coreStore(fixture.config).read();
    expect(startupFactory(fixture.config, 'selector')).toMatchObject({ step: 'scheduling', checked: asymmetric.stringContaining('idle sessions') });
    expect(startupFactory(fixture.config, 'selector')).not.toHaveProperty('hostAction');
    expect(coreStore(fixture.config).read()).toEqual(before);
    expect(vi.mocked(probe).mock.calls.filter(([, args]) => args[0] === 'thread').map(([, args]) => args[2])).toEqual([
      'observer-thread', 'observer-thread', 'planner-thread', 'observer-thread', 'planner-thread',
    ]);
  });
});

it.each([undefined, 'invalid', '{}', JSON.stringify({ thread: { threadId: 'observed-thread', runCount: 0 } }), JSON.stringify({ thread: { threadId: 'other', runCount: 1, archived: false } })])('preserves unreadable or unknown recorded sessions (%s)', response => {
  withObservedGraph(response, fixture => {
    expect(startupFactory(fixture.config, 'selector')).toMatchObject({ step: 'thread-observation', next: asymmetric.stringContaining("thread show 'observed-thread'") });
    expect(startupFactory(fixture.config, 'selector')).not.toHaveProperty('hostAction');
  });
});

it('does not revive archived sessions or silently replace stale/pinned bindings', () => {
  withObservedGraph(JSON.stringify({ thread: { threadId: 'observed-thread', runCount: 2, archived: true } }), fixture => {
    expect(startupFactory(fixture.config, 'selector').step).toBe('archived-session');
    coreStore(fixture.config).update((state, save) => { state!.bindings.observer.status = 'stale'; save(state!); });
    expect(startupFactory(fixture.config, 'selector').step).toBe('binding-correction');
    coreStore(fixture.config).update((state, save) => { state!.bindings.observer.status = 'registered'; save(state!); });
    fixture.config.scheduling = { command: ['t3'], alias: 'target', threads: { observer: 'pinned-thread' }, schedules: {} };
    expect(startupFactory(fixture.config, 'selector').step).toBe('binding-correction');
  });
});

it('preserves initialized-state admission, recovery hold and explicit STOP before graph launch planning', () => {
  ready();
  const fixture = startupFixture(false);
  try {
    graph(fixture);
    expect(startupFactory(fixture.config, 'selector').step).toBe('state');
    coreStore(fixture.config).initialize();
    expect(startupFactory(fixture.config, 'selector').step).toBe('owner-resume');
    coreStore(fixture.config).update((state, save) => { state!.recovery.hold = false; state!.stop = { active: true, source: 'OWNER STOP' }; save(state!); });
    const before = coreStore(fixture.config).read();
    expect(startupFactory(fixture.config, 'selector').step).toBe('owner-resume');
    expect(coreStore(fixture.config).read()).toEqual(before);
  } finally { fixture.remove(); }
});

it('continues from the canonical standalone graph to existing scheduler receipts', () => {
  withBoundGraph(() => ({ flow: { backend: 'i247', owner: 'planner',
    timing: { kind: 'interval', intervalSeconds: 300 }, audience: ['planner'], contents: { kind: 'sensors', sensors: ['flow'], condition: 'threshold' } },
  }), fixture => {
    expect(startupFactory(fixture.config, 'selector').step).toBe('schedules');
    files.mkdirSync(join(fixture.root, '.state'));
    files.writeFileSync(join(fixture.root, '.state/schedule.json'), JSON.stringify({
      [JSON.stringify(['flow', 'planner', 'planner-thread'])]: { at: Date.now(), failed: false },
    }));
    expect(startupFactory(fixture.config, 'selector').step).toBe('schedules');
    // The pass timestamp can be captured before the wall clock advances during receipt construction.
    vi.spyOn(Date, 'now').mockReturnValueOnce(Date.now() - 1);
    observedScheduler(fixture, false);
    expect(startupFactory(fixture.config, 'selector').step).toBe('done');
    const before = coreStore(fixture.config).read();
    const instance = vi.spyOn(processes, 'processInstance').mockReturnValue({ state: 'dead' });
    try {
      expect(startupFactory(fixture.config, 'selector').next).toBe('i247 schedule loop selector');
      instance.mockReturnValue({ state: 'unknown' });
      expect(startupFactory(fixture.config, 'selector')).toMatchObject({ next: 'i247 schedule status selector',
        checked: asymmetric.stringContaining('establishes no automatic T3 reconnect hook') });
      expect(coreStore(fixture.config).read()).toEqual(before);
      instance.mockReturnValue({ state: 'running', identity: 'foreign-reused-pid' });
      expect(startupFactory(fixture.config, 'selector').next).toBe('i247 schedule loop selector');
      coreStore(fixture.config).update((state, save) => {
        const retired = { ...Object.values(state!.schedules!)[0], enabled: false, nextRunAt: null };
        delete retired.processInstance;
        state!.schedules!.retiredLegacy = retired;
        save(state!);
      });
      const withHistory = coreStore(fixture.config).read();
      expect(startupFactory(fixture.config, 'selector')).toMatchObject({ next: 'i247 schedule loop selector',
        checked: asymmetric.stringContaining('unavailable') });
      expect(coreStore(fixture.config).read()).toEqual(withHistory);
      coreStore(fixture.config).update((state, save) => {
        for (const receipt of Object.values(state!.schedules!)) delete receipt.processInstance;
        save(state!);
      });
      expect(startupFactory(fixture.config, 'selector').next).toBe('i247 schedule status selector');
    } finally { instance.mockRestore(); }
  });
});


it('does not report declared T3 wakeups as installed timers without actual observations', () => {
  withBoundGraph(() => ({ wakeup: { backend: 't3', owner: 'planner', audience: ['observer'],
    timing: { kind: 'interval', intervalSeconds: 60 }, contents: { kind: 'prompt', prompt: 'Observe approved work.' } },
  }), fixture => {
    expect(startupFactory(fixture.config, 'selector')).toMatchObject({ step: 'schedules', checked: asymmetric.stringContaining('not an installed timer') });
  });
});
