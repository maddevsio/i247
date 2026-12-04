import { expect, it } from 'vitest';
import { parseConfig } from '../../../src/config/config.js';
import { ConfigValidationError } from '../../../src/config/config-diagnostics.js';
import { executionTopologySchema } from '../../../src/config/execution-topology/schema.js';
import { configuration } from '../../fixtures/config-fixture.js';
import type { ExecutionRole } from '../../../src/config/execution-topology/validate.js';
import { applyOperational } from '../../../src/config/operational-values.js';

function input() {
  const base = configuration();
  const roles = {
    observer: base.roles.supervisor, planner: base.roles.coordinator,
    builder: base.roles.implementer, auditor: base.roles.reviewer, validator: base.roles.acceptor,
  };
  const placements: Record<string, ExecutionRole> = {
    observer: { placement: 'standalone' },
    planner: { placement: 'standalone' },
    builder: { placement: 'delegate', parent: 'planner' },
    auditor: { placement: 'delegate', parent: 'planner' },
    validator: { placement: 'delegate', parent: 'planner' },
  };
  return { ...base, roles, githubReadiness: undefined, topology: { actors: placements, entrypoint: 'observer' } };
}

it('loads the canonical graph through parseConfig and preserves independent role policy', () => {
  const source = input();
  const parsed = parseConfig(source);
  expect(parsed.topology).toEqual({ actors: source.topology.actors, entrypoint: 'observer' });
  expect(parsed.roles).toEqual(source.roles);
  expect(parsed.profiles).toEqual(source.profiles);
  expect(parseConfig(parsed).topology).toEqual(parsed.topology);
  expect(source.topology).not.toHaveProperty('coordinator');
});

it('uses the single entrypoint selector without changing actor placement', () => {
  const source = input();
  expect(parseConfig({ ...source, topology: { ...source.topology, entrypoint: 'planner' } }).topology).toEqual({
    ...source.topology, entrypoint: 'planner',
  });
});

it.each([
  ['entrypoint', 'outsider', 'Unknown entrypoint actor outsider'],
  ['entrypoint', undefined, 'topology.entrypoint'],
] as const)('rejects invalid %s selector %s', (key, selected, diagnostic) => {
  const source = input();
  expect(() => parseConfig({ ...source, topology: { ...source.topology, [key]: selected } })).toThrow(diagnostic);
});

it('rejects coordinator-only topology without a canonical actor graph', () => {
  const source = configuration();
  expect(() => parseConfig({ ...source, topology: { coordinator: 'coordinator' } })).toThrow('topology.entrypoint');
});

it('revalidates the same graph while applying an independent operational override', () => {
  const config = parseConfig(input());
  const changed = applyOperational(config, config.id, { 'ci.runners': 2 });
  expect(changed.ci.runners).toBe(2);
  expect(config.ci.runners).toBe(1);
  expect(changed.topology).toEqual(config.topology);
  expect(changed.roles).toEqual(config.roles);
  expect(changed.profiles).toEqual(config.profiles);
});

it.each([
  ['builder', { placement: 'delegate', parent: 'missing' }, 'Unknown parent role missing'],
  ['builder', { placement: 'delegate' }, 'Delegate role builder has no parent'],
  ['observer', { placement: 'delegate', parent: 'planner' }, 'Entrypoint observer is a delegate'],
  ['builder', { placement: 'standalone', parent: 'planner' }, 'Standalone role builder has a parent'],
  ['builder', { placement: 'delegate', parent: 'builder' }, 'Role builder is its own parent'],
] satisfies [string, ExecutionRole, string][])('canonical parsing rejects invalid %s placement: %s', (id, role, problem) => {
  const source = input();
  source.topology.actors[id] = role;
  expect(() => parseConfig(source)).toThrow(ConfigValidationError);
  expect(() => parseConfig(source)).toThrow(problem);
});

it.each([
  { name: 'role membership', placements: { outsider: { placement: 'standalone' } }, remove: ['builder'], problems: [
    'topology.actors.outsider: Unknown configured role outsider', 'topology.actors.builder: Missing placement for configured role builder',
  ] },
  { name: 'multi-role cycle', placements: { builder: { placement: 'delegate', parent: 'auditor' }, auditor: { placement: 'delegate', parent: 'builder' } }, remove: [], problems: [
    'Parent cycle: builder -> auditor -> builder',
  ] },
] satisfies { name: string; placements: Record<string, ExecutionRole>; remove: string[]; problems: string[] }[])('rejects invalid $name through canonical parsing', ({ placements, remove, problems }) => {
  const source = input();
  Object.assign(source.topology.actors, placements);
  for (const id of remove) delete source.topology.actors[id];
  for (const problem of problems) expect(() => parseConfig(source)).toThrow(problem);
});

it('keeps placement independent of combined non-review capabilities', () => {
  const source = input();
  source.topology.actors.planner = { placement: 'delegate', parent: 'observer' };
  source.topology.actors.builder = { placement: 'delegate', parent: 'observer' };
  expect(parseConfig(source).topology.actors.planner.placement).toBe('delegate');
  source.roles.planner.permissions = ['work.submit'];
  expect(parseConfig(source).roles.planner.permissions).toEqual(['work.submit']);
});

it('rejects malformed schema fields before graph validation', () => {
  expect(executionTopologySchema.safeParse({ actors: { planner: { placement: 'process' } } }).success).toBe(false);
  expect(executionTopologySchema.safeParse({ coordinator: 'planner', entrypoint: 'planner' }).success).toBe(false);
  expect(executionTopologySchema.safeParse({ actors: { planner: { placement: 'standalone', permissions: [] } }, entrypoint: 'planner' }).success).toBe(false);
});

it.each(['coordinating', 'entrypoint'])('rejects old per-actor %s booleans instead of adding another selector source', field => {
  const source = input();
  expect(() => parseConfig({ ...source, topology: { ...source.topology, actors: {
    ...source.topology.actors, planner: { placement: 'standalone', [field]: true },
  } } })).toThrow('Unrecognized key');
});

it('loads old and new YAML layouts into the same role graph and timing policy', () => {
  const source = input();
  const roles = Object.fromEntries(Object.entries(source.roles).map(([id, role]) => [id, {
    ...role, ...source.topology.actors[id],
  }]));
  const migrated = {
    ...source, roles,
    topology: { entrypoint: source.topology.entrypoint },
    policy: { ciWaitInitial: '15s', ciWaitMax: '1m', ciWaitTimeout: '30m' },
  };
  expect(parseConfig(migrated)).toEqual(parseConfig({ ...source, policy: {} }));
  expect(() => parseConfig({ ...migrated, topology: source.topology })).toThrow('Conflicting role placements');
  expect(() => parseConfig({ ...migrated, roles: { ...roles, builder: { ...roles.builder, placement: undefined } } })).toThrow('roles.builder.placement');
  expect(() => parseConfig({ ...migrated, policy: { ciWaitInitial: '15s', ciWaitInitialMs: 15000 } })).toThrow('Conflicting duration fields');
});

it.each([15000, '0s', '999999999999999999999d'])('refuses an invalid readable duration %s', ciWaitInitial => {
  expect(() => parseConfig({ ...input(), policy: { ciWaitInitial } })).toThrow('Invalid duration');
});
