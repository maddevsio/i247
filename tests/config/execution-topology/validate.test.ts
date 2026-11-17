import { expect, it } from 'vitest';
import { validateExecutionTopology, type ExecutionRole, type ExecutionTopologyInput } from '../../../src/config/execution-topology/validate.js';

function topology(): ExecutionTopologyInput {
  return {
    configuredRoles: ['observer', 'planner', 'builder', 'reviewer'],
    actors: {
      observer: { placement: 'standalone' },
      planner: { placement: 'standalone' },
      builder: { placement: 'delegate', parent: 'planner' },
      reviewer: { placement: 'delegate', parent: 'planner' },
    },
    coordinator: 'planner', entrypoint: 'observer',
  };
}

it.each(['observer', 'planner'])('accepts renamed actors with standalone entrypoint %s', entrypoint => {
  const input = topology();
  expect(validateExecutionTopology({ ...input, entrypoint })).toEqual({
    valid: true, graph: { actors: input.actors, coordinator: 'planner', entrypoint },
  });
});

it('keeps semantic coordination independent of parent placement', () => {
  const actors: Record<string, ExecutionRole> = {
    observer: { placement: 'standalone' },
    planner: { placement: 'delegate', parent: 'observer' },
    builder: { placement: 'delegate', parent: 'observer' },
    reviewer: { placement: 'standalone' },
  };
  expect(validateExecutionTopology({ configuredRoles: Object.keys(actors), actors, coordinator: 'planner', entrypoint: 'observer' })).toEqual({
    valid: true, graph: { actors, coordinator: 'planner', entrypoint: 'observer' },
  });
});

it('does not mutate frozen input or share output actor records with the input', () => {
  const input = topology();
  Object.freeze(input.configuredRoles);
  Object.values(input.actors).forEach(Object.freeze);
  Object.freeze(input.actors);
  Object.freeze(input);
  const result = validateExecutionTopology(input);
  expect(result.valid).toBe(true);
  if (!result.valid) throw new Error('Expected valid graph');
  expect(result.graph.actors).not.toBe(input.actors);
  for (const id of input.configuredRoles) {
    expect(result.graph.actors[id]).toEqual(input.actors[id]);
    expect(result.graph.actors[id]).not.toBe(input.actors[id]);
  }
});

it.each([
  ['unknown placement actor', 'outsider', { placement: 'standalone' }, 'actors.outsider', 'Unknown configured role outsider'],
  ['standalone parent', 'observer', { placement: 'standalone', parent: 'planner' }, 'actors.observer.parent', 'Standalone role observer has a parent'],
  ['missing parent', 'builder', { placement: 'delegate' }, 'actors.builder.parent', 'Delegate role builder has no parent'],
  ['unknown parent', 'builder', { placement: 'delegate', parent: 'outsider' }, 'actors.builder.parent', 'Unknown parent role outsider'],
  ['inherited parent', 'builder', { placement: 'delegate', parent: 'toString' }, 'actors.builder.parent', 'Unknown parent role toString'],
  ['self parent', 'builder', { placement: 'delegate', parent: 'builder' }, 'actors.builder.parent', 'Role builder is its own parent'],
  ['delegate entrypoint', 'observer', { placement: 'delegate', parent: 'planner' }, 'entrypoint', 'Entrypoint observer is a delegate'],
] satisfies [string, string, ExecutionRole, string, string][])('rejects %s with an actionable diagnostic', (_name, id, actor, path, problem) => {
  const input = topology();
  const result = validateExecutionTopology({ ...input, actors: { ...input.actors, [id]: actor } });
  expect(result.valid).toBe(false);
  if (result.valid) throw new Error('Expected invalid graph');
  expect(result.diagnostics).toContainEqual({ path, problem, correction: expect.any(String) });
  expect(result.diagnostics.every(row => row.correction.length > 0)).toBe(true);
});

it.each([
  ['coordinator', undefined, 'Missing coordinator actor selector'],
  ['coordinator', 'outsider', 'Unknown coordinator actor outsider'],
  ['entrypoint', undefined, 'Missing entrypoint actor selector'],
  ['entrypoint', 'outsider', 'Unknown entrypoint actor outsider'],
] as const)('rejects %s selector %s', (field, selected, problem) => {
  expect(validateExecutionTopology({ ...topology(), [field]: selected })).toMatchObject({ valid: false, diagnostics: expect.arrayContaining([
    { path: field, problem, correction: expect.any(String) },
  ]) });
});

it('rejects a configured role without placement and a parent without placement', () => {
  const input = topology();
  const { planner: omitted, ...actors } = input.actors;
  expect(omitted.placement).toBe('standalone');
  expect(validateExecutionTopology({ ...input, actors })).toMatchObject({ valid: false, diagnostics: expect.arrayContaining([
    expect.objectContaining({ path: 'actors.planner', problem: 'Missing placement for configured role planner' }),
    expect.objectContaining({ path: 'actors.builder.parent', problem: 'Unknown parent role planner' }),
  ]) });
});

it('reports a self cycle and a multi-actor cycle once each, including a chain entering a cycle', () => {
  const actors: Record<string, ExecutionRole> = {
    observer: { placement: 'standalone' },
    builder: { placement: 'delegate', parent: 'reviewer' },
    reviewer: { placement: 'delegate', parent: 'planner' },
    planner: { placement: 'delegate', parent: 'reviewer' },
    auditor: { placement: 'delegate', parent: 'auditor' },
  };
  const result = validateExecutionTopology({ configuredRoles: Object.keys(actors), actors, coordinator: 'observer', entrypoint: 'observer' });
  expect(result.valid).toBe(false);
  if (result.valid) throw new Error('Expected invalid graph');
  expect(result.diagnostics.filter(row => row.problem.startsWith('Parent cycle:'))).toEqual([
    { path: 'actors.reviewer.parent', problem: 'Parent cycle: reviewer -> planner -> reviewer', correction: expect.any(String) },
    { path: 'actors.auditor.parent', problem: 'Parent cycle: auditor -> auditor', correction: expect.any(String) },
  ]);
});

it('rejects an empty graph with explicit selector corrections', () => {
  expect(validateExecutionTopology({ configuredRoles: [], actors: {} })).toEqual({ valid: false, diagnostics: [
    { path: 'coordinator', problem: 'Missing coordinator actor selector', correction: 'Set topology.coordinator to one existing configured actor ID' },
    { path: 'entrypoint', problem: 'Missing entrypoint actor selector', correction: 'Set topology.entrypoint to one existing configured actor ID' },
  ] });
});
