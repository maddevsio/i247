import { expect, it } from 'vitest';
import { validateExecutionTopology, type ExecutionRole, type ExecutionTopologyInput } from '../../../src/config/execution-topology/validate.js';

function topology(): ExecutionTopologyInput {
  return {
    configuredRoles: ['observer', 'planner', 'builder', 'reviewer'],
    roles: {
      observer: { placement: 'standalone', entrypoint: true },
      planner: { placement: 'standalone', coordinating: true },
      builder: { placement: 'delegate', parent: 'planner' },
      reviewer: { placement: 'delegate', parent: 'planner' },
    },
  };
}

it.each(['observer', 'planner'])('accepts renamed roles with standalone entrypoint %s', entrypoint => {
  const input = topology();
  const roles = Object.fromEntries(Object.entries(input.roles).map(([id, role]) => [id, { ...role, entrypoint: id === entrypoint }]));
  const result = validateExecutionTopology({ ...input, roles });
  expect(result).toEqual({ valid: true, graph: { roles, coordinator: 'planner', entrypoint } });
});

it('keeps semantic coordination independent of parent placement', () => {
  const roles: Record<string, ExecutionRole> = {
    observer: { placement: 'standalone', entrypoint: true },
    planner: { placement: 'delegate', parent: 'observer', coordinating: true },
    builder: { placement: 'delegate', parent: 'observer' },
    reviewer: { placement: 'standalone' },
  };
  expect(validateExecutionTopology({ configuredRoles: Object.keys(roles), roles })).toEqual({
    valid: true, graph: { roles, coordinator: 'planner', entrypoint: 'observer' },
  });
});

it('does not mutate frozen input or share output role records with the input', () => {
  const input = topology();
  Object.freeze(input.configuredRoles);
  Object.values(input.roles).forEach(Object.freeze);
  Object.freeze(input.roles);
  Object.freeze(input);
  const result = validateExecutionTopology(input);
  expect(result.valid).toBe(true);
  if (!result.valid) throw new Error('Expected valid graph');
  expect(result.graph.roles).not.toBe(input.roles);
  for (const id of input.configuredRoles) {
    expect(result.graph.roles[id]).toEqual(input.roles[id]);
    expect(result.graph.roles[id]).not.toBe(input.roles[id]);
  }
});

it.each([
  ['unknown placement role', 'outsider', { placement: 'standalone' }, 'roles.outsider', 'Unknown configured role outsider'],
  ['standalone parent', 'observer', { placement: 'standalone', entrypoint: true, parent: 'planner' }, 'roles.observer.parent', 'Standalone role observer has a parent'],
  ['missing parent', 'builder', { placement: 'delegate' }, 'roles.builder.parent', 'Delegate role builder has no parent'],
  ['unknown parent', 'builder', { placement: 'delegate', parent: 'outsider' }, 'roles.builder.parent', 'Unknown parent role outsider'],
  ['inherited parent', 'builder', { placement: 'delegate', parent: 'toString' }, 'roles.builder.parent', 'Unknown parent role toString'],
  ['self parent', 'builder', { placement: 'delegate', parent: 'builder' }, 'roles.builder.parent', 'Role builder is its own parent'],
  ['delegate entrypoint', 'observer', { placement: 'delegate', parent: 'planner', entrypoint: true }, 'roles.observer.entrypoint', 'Entrypoint observer is a delegate'],
  ['missing coordinator', 'planner', { placement: 'standalone' }, 'coordinating', 'Missing coordinating role'],
  ['ambiguous coordinator', 'observer', { placement: 'standalone', entrypoint: true, coordinating: true }, 'coordinating', 'Ambiguous coordinating roles: observer, planner'],
  ['missing entrypoint', 'observer', { placement: 'standalone' }, 'entrypoint', 'Missing entrypoint role'],
  ['ambiguous entrypoint', 'planner', { placement: 'standalone', coordinating: true, entrypoint: true }, 'entrypoint', 'Ambiguous entrypoint roles: observer, planner'],
] satisfies [string, string, ExecutionRole, string, string][])('rejects %s with an actionable diagnostic', (_name, id, role, path, problem) => {
  const input = topology();
  const result = validateExecutionTopology({ ...input, roles: { ...input.roles, [id]: role } });
  expect(result.valid).toBe(false);
  if (result.valid) throw new Error('Expected invalid graph');
  expect(result.diagnostics).toContainEqual({ path, problem, correction: expect.any(String) });
  expect(result.diagnostics.every(row => row.correction.length > 0)).toBe(true);
});

it('rejects a configured role without placement and a parent without placement', () => {
  const input = topology();
  const { planner: omitted, ...roles } = input.roles;
  expect(omitted.coordinating).toBe(true);
  const result = validateExecutionTopology({ ...input, roles });
  expect(result).toMatchObject({ valid: false, diagnostics: expect.arrayContaining([
    expect.objectContaining({ path: 'roles.planner', problem: 'Missing placement for configured role planner' }),
    expect.objectContaining({ path: 'roles.builder.parent', problem: 'Unknown parent role planner' }),
  ]) });
});

it('reports a self cycle and a multi-role cycle once each, including a chain entering a cycle', () => {
  const roles: Record<string, ExecutionRole> = {
    observer: { placement: 'standalone', entrypoint: true, coordinating: true },
    builder: { placement: 'delegate', parent: 'reviewer' },
    reviewer: { placement: 'delegate', parent: 'planner' },
    planner: { placement: 'delegate', parent: 'reviewer' },
    auditor: { placement: 'delegate', parent: 'auditor' },
  };
  const result = validateExecutionTopology({ configuredRoles: Object.keys(roles), roles });
  expect(result.valid).toBe(false);
  if (result.valid) throw new Error('Expected invalid graph');
  expect(result.diagnostics.filter(row => row.problem.startsWith('Parent cycle:'))).toEqual([
    { path: 'roles.reviewer.parent', problem: 'Parent cycle: reviewer -> planner -> reviewer', correction: expect.any(String) },
    { path: 'roles.auditor.parent', problem: 'Parent cycle: auditor -> auditor', correction: expect.any(String) },
  ]);
});

it('rejects an empty graph with explicit selection corrections', () => {
  expect(validateExecutionTopology({ configuredRoles: [], roles: {} })).toEqual({ valid: false, diagnostics: [
    { path: 'coordinating', problem: 'Missing coordinating role', correction: 'Mark exactly one configured role with coordinating: true' },
    { path: 'entrypoint', problem: 'Missing entrypoint role', correction: 'Mark exactly one configured role with entrypoint: true' },
  ] });
});
