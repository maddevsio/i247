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
    observer: { placement: 'standalone', entrypoint: true },
    planner: { placement: 'standalone', coordinating: true },
    builder: { placement: 'delegate', parent: 'planner' },
    auditor: { placement: 'delegate', parent: 'planner' },
    validator: { placement: 'delegate', parent: 'planner' },
  };
  return { ...base, roles, githubReadiness: undefined, topology: { roles: placements } };
}

it('loads the canonical graph through parseConfig and preserves independent role policy', () => {
  const source = input();
  const parsed = parseConfig(source);
  expect(parsed.topology).toEqual({ roles: source.topology.roles, coordinator: 'planner', entrypoint: 'observer' });
  expect(parsed.roles).toEqual(source.roles);
  expect(parsed.profiles).toEqual(source.profiles);
  expect(parseConfig(parsed).topology).toEqual(parsed.topology);
  expect(source.topology).not.toHaveProperty('coordinator');
});

it.each(['coordinator', 'entrypoint'] as const)('rejects a competing %s projection instead of accepting two selectors', key => {
  const source = input();
  expect(() => parseConfig({ ...source, topology: { ...source.topology, [key]: 'builder' } })).toThrow(`Conflicting ${key} projection`);
});

it('retains legacy coordinator-only input without inventing role placements or an entrypoint', () => {
  const source = configuration();
  expect(parseConfig(source).topology).toEqual({ coordinator: source.topology.coordinator });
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
  ['observer', { placement: 'delegate', parent: 'planner', entrypoint: true }, 'Entrypoint observer is a delegate'],
  ['planner', { placement: 'standalone' }, 'Missing coordinating role'],
  ['observer', { placement: 'standalone', entrypoint: true, coordinating: true }, 'Ambiguous coordinating roles'],
  ['observer', { placement: 'standalone' }, 'Missing entrypoint role'],
  ['planner', { placement: 'standalone', coordinating: true, entrypoint: true }, 'Ambiguous entrypoint roles'],
  ['builder', { placement: 'standalone', parent: 'planner' }, 'Standalone role builder has a parent'],
  ['builder', { placement: 'delegate', parent: 'builder' }, 'Role builder is its own parent'],
] satisfies [string, ExecutionRole, string][])('canonical parsing rejects invalid %s placement: %s', (id, role, problem) => {
  const source = input();
  source.topology.roles[id] = role;
  expect(() => parseConfig(source)).toThrow(ConfigValidationError);
  expect(() => parseConfig(source)).toThrow(problem);
});

it('checks graph membership against configured roles through the canonical validation path', () => {
  const source = input();
  source.topology.roles.outsider = { placement: 'standalone' };
  delete source.topology.roles.builder;
  expect(() => parseConfig(source)).toThrow('topology.roles.outsider: Unknown configured role outsider');
  expect(() => parseConfig(source)).toThrow('topology.roles.builder: Missing placement for configured role builder');
});

it('rejects a multi-role cycle through canonical parsing', () => {
  const source = input();
  source.topology.roles.builder = { placement: 'delegate', parent: 'auditor' };
  source.topology.roles.auditor = { placement: 'delegate', parent: 'builder' };
  expect(() => parseConfig(source)).toThrow('Parent cycle: builder -> auditor -> builder');
});

it('keeps placement independent of existing coordinator capability restrictions', () => {
  const source = input();
  source.topology.roles.planner = { placement: 'delegate', parent: 'observer', coordinating: true };
  source.topology.roles.builder = { placement: 'delegate', parent: 'observer' };
  expect(parseConfig(source).topology.coordinator).toBe('planner');
  source.roles.planner.permissions = ['work.submit'];
  expect(() => parseConfig(source)).toThrow('Coordinator cannot own specialist assignments');
});

it('rejects malformed schema fields before graph validation', () => {
  expect(executionTopologySchema.safeParse({ roles: { planner: { placement: 'process' } } }).success).toBe(false);
  expect(executionTopologySchema.safeParse({ coordinator: 'planner', entrypoint: 'planner' }).success).toBe(false);
  expect(executionTopologySchema.safeParse({ roles: { planner: { placement: 'standalone', permissions: [] } } }).success).toBe(false);
});
