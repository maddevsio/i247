import { expect, it } from 'vitest';
import { parseConfig, configSchema } from '../../src/config/config.js';
import { startupContext } from '../../src/bootstrap/bootstrap.js';
import { renderBriefingDetails as renderBriefing } from '../../src/bootstrap/render-briefing.js';
import { configuration } from '../fixtures/config-fixture.js';

it.each([false, true])('briefs shared then addressed context in list order (custom topology: %s)', custom => {
  const config = configuration();
  if (custom) {
    config.roles.dispatcher = config.roles.coordinator;
    delete config.roles.coordinator;
    config.topology.coordinator = 'dispatcher';
    config.roles.builder = config.roles.implementer;
    delete config.roles.implementer;
  }
  const worker = custom ? 'builder' : 'implementer';
  config.roles[worker].context = [
    { path: 'docs/worker-protocol.md', why: 'Implementation route' },
    { path: 'docs/task-verbs.md', section: 'Meaning-only write commands', why: 'Publish evidence' },
  ];
  config.roles.reviewer.context = [{ path: 'docs/architecture.md', why: 'Review boundaries' }];
  const parsed = parseConfig(config);
  for (const role of [worker, 'reviewer', config.topology.coordinator]) {
    const source = startupContext(parsed, role, 'example');
    const json = JSON.parse(source);
    expect(json.project.context).toEqual(parsed.projects.example.context);
    expect(json.roleContext).toEqual(parsed.roles[role].context ?? []);
    const text = renderBriefing(source);
    expect(text).toContain('context.product: README.md');
    if (role === worker) {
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
  expect(JSON.parse(startupContext(parseConfig(config), worker, 'example')).roleContext).toEqual([]);
});

it.each([
  [{ path: 'README.md', why: '' }],
  [{ path: 'README.md', why: ' '.repeat(3) }],
  [{ path: 'README.md', why: 'x'.repeat(201) }],
  [{ path: '', why: 'Read' }],
  [{ path: 'x'.repeat(1025), why: 'Read' }],
  [{ path: 'README.md', section: '', why: 'Read' }],
  [{ path: 'README.md', section: 'x'.repeat(121), why: 'Read' }],
  Array(33).fill({ path: 'README.md', why: 'Read' }),
])('rejects invalid addressed context %j', context => {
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
