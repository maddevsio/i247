import { renameRoles } from '../fixtures/role-capability-fixture.js';
import { expect, it } from 'vitest';
import { parseConfig, configSchema } from '../../src/config/config.js';
import { readStartupBriefing, startupContext } from '../../src/bootstrap/bootstrap.js';
import { renderBriefingDetails as renderBriefing, renderBriefingSection } from '../../src/bootstrap/render-briefing.js';
import { configuration } from '../fixtures/config-fixture.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { coreStore } from '../../src/config/state/core-store.js';
import { registerBinding } from '../../src/config/state/bindings.js';
import { schedulingSchema } from '../../src/config/schedule-config.js';

function executionConfig(entrypoint = 'observer') {
  const base = configuration();
  renameRoles(base, { supervisor: 'observer', coordinator: 'planner', implementer: 'builder', reviewer: 'inspector', acceptor: 'approver' });
  return parseConfig({ ...base, githubReadiness: undefined, topology: { ...base.topology, entrypoint,
    actors: Object.fromEntries(Object.entries(base.topology.actors).map(([id, role]) => [id, {
      ...role, ...(id === 'builder' ? { parent: 'observer' } : {}),
    }])),
  } });
}

it.each([false, true])('briefs shared then addressed context in list order (custom topology: %s)', custom => {
  const config = configuration();
  if (custom) {
    renameRoles(config, { coordinator: 'dispatcher', implementer: 'builder' });
  }
  const worker = custom ? 'builder' : 'implementer';
  config.roles[worker].context = [
    { path: 'docs/worker-protocol.md', why: 'Implementation route' },
    { path: 'docs/task-verbs.md', section: 'Meaning-only write commands', why: 'Publish evidence' },
  ];
  config.roles.reviewer.context = [{ path: 'docs/architecture.md', why: 'Review boundaries' }];
  const parsed = parseConfig(config);
  for (const role of [worker, 'reviewer', custom ? 'dispatcher' : 'coordinator']) {
    const source = startupContext(parsed, role, 'example');
    const json = readStartupBriefing(source);
    expect(json.project.context).toEqual(parsed.context);
    expect(json.roleContext).toEqual(parsed.roles[role].context ?? []);
    const text = renderBriefing(source);
    expect(text).toContain('context.product: README.md');
    if (role === worker) {
      expect(renderBriefingSection(source, 'startup')).toMatch(
        /docs\/worker-protocol\.md — Implementation route\n- docs\/task-verbs\.md § Meaning-only write commands — Publish evidence/);
      expect(text).toContain('role_context: docs/worker-protocol.md — Implementation route');
      expect(text).toContain('role_context: docs/task-verbs.md § Meaning-only write commands — Publish evidence');
      expect(text.indexOf('context.product')).toBeLessThan(text.indexOf('role_context'));
      expect(text.indexOf('Implementation route')).toBeLessThan(text.indexOf('Publish evidence'));
      expect(text).not.toContain('Review boundaries');
    } else if (role === 'reviewer') {
      expect(text).toContain('role_context: docs/architecture.md — Review boundaries');
      expect(text).not.toContain('Implementation route');
    } else {
      expect(json.validation).not.toHaveProperty('local');
      expect(json.validation).not.toHaveProperty('ci');
      expect(json.validation).not.toHaveProperty('failure');
      expect(text).not.toContain('On CI success publish task-impl');
      expect(text).not.toContain('Run make quick');
      expect(text).not.toContain('role_context');
    }
  }
  config.roles[worker].context = [];
  expect(readStartupBriefing(startupContext(parseConfig(config), worker, 'example')) as unknown).toHaveProperty('roleContext', []);
});

it.each([
  [{ path: 'README.md', why: '' }],
  [{ path: 'README.md', why: ' '.repeat(3) }],
  [{ path: 'README.md', why: 'x'.repeat(201) }],
  [{ path: '', why: 'Read' }],
  [{ path: 'x'.repeat(1025), why: 'Read' }],
  [{ path: 'README.md', section: '', why: 'Read' }],
  [{ path: 'README.md', section: 'x'.repeat(121), why: 'Read' }],
  Array.from({ length: 33 }, () => ({ path: 'README.md', why: 'Read' })),
].map(context => ({ context })))('rejects invalid addressed context $context', ({ context }) => {
  const config = configuration();
  config.roles.implementer.context = context;
  expect(configSchema.safeParse(config).success).toBe(false);
});

it.each(['docs', 'missing-role-context.md', 'x'.repeat(300)])('rejects role file path %s with its config address', path => {
  const config = configuration();
  config.roles.implementer.context = [{ path, why: 'Implementation route' }];
  expect(() => parseConfig(config)).toThrow('roles.implementer.context[0].path');
  expect(() => parseConfig(config)).toThrow(path);
});

it('tells implementers to use their worktree and forbids primary checkout edits', () => {
  const config = parseConfig(configuration());
  const text = renderBriefing(startupContext(config, 'implementer', 'example'));
  expect(text).toContain('Run from your worktree; never edit the primary checkout.');
  expect(renderBriefing(startupContext(config, 'coordinator', 'example'))).not.toContain('Your cwd is');
});

it.each(['observer', 'planner'])('guides the renamed %s entrypoint independently of coordinating responsibility', entrypoint => {
  const config = executionConfig(entrypoint);
  for (const role of Object.keys(config.roles)) {
    const context = readStartupBriefing(startupContext(config, role, config.id));
    expect(context.executionTopology).toEqual({ entrypoint, actors: config.topology.actors, current: config.topology.actors![role] });
    expect(context.profile).toEqual({ id: config.roles[role].profile, ...config.profiles[config.roles[role].profile] });
    expect(context.threadTitles).toContain('grant no permissions');
    expect(context.threadTitles).toContain('only when work is assigned');
    if (role === entrypoint) {
      expect(context.next).toContain('preferred cold-start entrypoint');
      expect(renderBriefing(startupContext(config, role, config.id))).toContain('reconcile required standalone sessions');
    } else expect(context.next).not.toContain('preferred cold-start entrypoint');
    if (role === 'builder') {
      expect(context.threadTitles).toContain('owned by configured parent role observer');
      expect(context.threadTitles).toContain('not a global session binding');
      expect(context.coordinationPolicy).toBeNull();
      expect(context.launch).toEqual([]);
    }
  }
});

it('describes only graph-owned launch requests and preserves exact configured profiles', () => {
  const config = executionConfig();
  const read = (role: string) => readStartupBriefing(startupContext(config, role, config.id));
  expect(read('observer').launch.map((row: { role: string }) => row.role)).toEqual(['planner', 'builder']);
  expect(read('planner').launch.map((row: { role: string }) => row.role)).toEqual(['inspector', 'approver']);
  expect(read('observer').launch).toContainEqual({ role: 'planner', profile: config.roles.planner.profile,
    ...config.profiles[config.roles.planner.profile], placement: 'standalone', hostTool: 't3_thread_launch' });
  expect(read('observer').launch).toContainEqual({ role: 'builder', profile: config.roles.builder.profile,
    ...config.profiles[config.roles.builder.profile], placement: 'delegate', parent: 'observer', hostTool: 'delegate_task' });
  const coordinator = executionConfig('planner');
  expect(readStartupBriefing(startupContext(coordinator, 'planner', coordinator.id)).launch.map((row: { role: string }) => row.role))
    .toEqual(['observer', 'inspector', 'approver']);
});

it('retains actual standalone binding provenance without global worker IDs or state writes', () => {
  const temp = temporaryDirectory('graph-context-bindings-');
  try {
    const config = executionConfig();
    config.state.directory = temp.path;
    config.scheduling = { command: ['t3'], alias: 'example', schedules: {}, threads: { observer: 'pinned-observer' } };
    coreStore(config).initialize();
    registerBinding(config, 'observer', 'registered-observer', 'Observed host receipt');
    registerBinding(config, 'planner', 'registered-planner', 'Observed host receipt');
    const before = coreStore(config).read();
    const context = readStartupBriefing(startupContext(config, 'builder', config.id));
    expect(context.runtimeBindings).toContainEqual(expect.objectContaining({ key: 'observer', threadId: 'pinned-observer', provenance: 'config-pin', mismatch: true,
      registered: expect.objectContaining({ threadId: 'registered-observer', source: 'Observed host receipt' }) as unknown, liveness: 'unknown' }));
    expect(context.runtimeBindings).toContainEqual(expect.objectContaining({ key: 'planner', threadId: 'registered-planner', provenance: 'runtime-registered', mismatch: false }));
    expect(context.runtimeBindings.map((row: { key: string }) => row.key)).not.toContain('builder');
    expect(coreStore(config).read()).toEqual(before);
    expect(context.authority).toContain('no assignment is claimed here');
  } finally { temp.remove(); }
});

it('preserves explicit human-contact permissions for standalone and delegated roles', () => {
  const config = executionConfig();
  config.roles.observer.human = 'inform';
  config.roles.builder.human = 'ask';
  expect(readStartupBriefing(startupContext(config, 'observer', config.id)).communication).toContain('Inform the human owner without waiting');
  expect(readStartupBriefing(startupContext(config, 'builder', config.id)).communication).toContain('you may ask the user and wait for an answer');
});

it('renders only configured role schedules and their backend procedure without creating independent wakeups', () => {
  const config = executionConfig(), temp = temporaryDirectory('role-schedules-');
  config.state.directory = temp.path;
  const inspection = { backend: 't3', owner: 'inspector', timing: { kind: 'interval', intervalSeconds: 900 },
    contents: { kind: 'prompt', prompt: 'Observe assigned review.' } };
  config.scheduling = schedulingSchema.parse({ command: ['unused'], schedules: {
    review: { ...inspection, audience: ['planner', 'observer'] },
    'private-review': { ...inspection, audience: ['inspector'] },
    supervise: { backend: 't3', owner: 'observer', audience: ['observer'], timing: { kind: 'interval', intervalSeconds: 900 },
      contents: { kind: 'prompt', prompt: 'Observe outstanding owner obligations.' } },
    dispatch: { backend: 'i247', owner: 'planner', audience: ['planner'], timing: { kind: 'interval', intervalSeconds: 300 },
      contents: { kind: 'sensors', sensors: ['capacity'], condition: 'changed' } },
  } });
  try {
    const contexts = Object.fromEntries(['observer', 'planner', 'builder'].map(role => [role, readStartupBriefing(startupContext(config, role, config.id))]));
    for (const [role, phrases] of [
      ['observer', ['supervise [t3]', 'Observe outstanding owner obligations.', 'schedule_task', 'observed unknown']],
      ['planner', ['dispatch [i247]', 'existing i247 schedule run/loop']],
      ['builder', ['No schedules configured for this role; do not create independent ticks']],
    ] as const) {
      for (const phrase of phrases) expect(contexts[role].scheduling).toContain(phrase);
    }
    expect(contexts.observer.scheduling).not.toContain('dispatch [i247]');
    expect(contexts.builder.scheduling).not.toContain('supervise [t3]');
    expect(contexts.observer.supervision?.control.ticks).toContain('supervise [t3]');
    expect(contexts.observer.supervision?.control.ticks).toContain('review [t3]');
    expect(contexts.observer.supervision?.control.ticks).not.toContain('private-review [t3]');
    expect(coreStore(config).read()).toBeUndefined();
  } finally { temp.remove(); }
});
