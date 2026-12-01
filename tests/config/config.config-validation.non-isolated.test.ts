import { renameRoles } from '../fixtures/role-capability-fixture.js';
import { expect, it } from 'vitest';
import type { FactoryConfig } from '../../src/config/config.js';
import * as ownerConfig from '../../src/config/config.js';
import { configuration } from '../fixtures/config-fixture.js';
import { resolveScheduleDeclarations } from '../../src/config/validation.js';
import { schedulingSchema } from '../../src/config/schedule-config.js';
import { ConfigValidationError } from '../../src/config/diagnostics.js';
import { schedulePair } from '../fixtures/schedule-fixture.js';


it.each([
  ['profile', (config: FactoryConfig) => { config.roles.implementer.profile = 'absent'; }, 'Unknown profile'],
  ['candidate profile', (config: FactoryConfig) => { config.roles.implementer.candidates = ['absent']; }, /roles\.implementer\.candidates\[0\].*Unknown profile: absent/s],
  ['configured role', (config: FactoryConfig) => { config.topology.actors = { ...config.topology.actors, absent: { placement: 'standalone' } }; }, 'Unknown configured role absent'],
] as const)('rejects a dangling %s reference', (_label, mutate, problem) => {
  const config = configuration();
  mutate(config);
  expect(() => ownerConfig.parseConfig(config)).toThrow(problem);
});


it.each(['profile', 'candidates'])('does not resolve inherited object properties as %s references', field => {
  const config = configuration();
  if (field === 'profile') config.roles.implementer.profile = 'constructor';
  else config.roles.implementer.candidates = ['constructor'];
  expect(() => ownerConfig.parseConfig(config)).toThrow('Unknown profile');
});


it('rejects duplicate permissions', () => {
  const config = configuration();
  config.roles.coordinator.permissions.push('capacity.snapshot');
  expect(() => ownerConfig.parseConfig(config)).toThrow('Permissions');
});


it.each(['github.decision', 'verification.run', 'work.submit', 'review.record', 'acceptance.record'] as const)('retains explicitly combined capability %s for a renamed planning role', (capability) => {
  const config = configuration();
  renameRoles(config, { coordinator: 'dispatcher' });
  config.roles.dispatcher.permissions.push(capability);
  expect(ownerConfig.parseConfig(config).roles.dispatcher.permissions).toContain(capability);
});


it.each(['check;touch', '--eval', '../outside', 'check other'])('rejects non-identifier verification target %s', target => {
  const config = configuration();
  config.verification!.quality.target = target;
  expect(() => ownerConfig.parseConfig(config)).toThrow();
});


it.each([0, 1800001])('rejects out-of-range verification timeout %s', timeoutMs => {
  const config = configuration();
  config.verification!.quality.timeoutMs = timeoutMs;
  expect(() => ownerConfig.parseConfig(config)).toThrow(/verification\.quality\.timeoutMs/);
});

it('accepts a 30-minute verification timeout', () => {
  const config = configuration();
  config.verification!.quality.timeoutMs = 1_800_000;
  expect(ownerConfig.parseConfig(config).verification?.quality.timeoutMs).toBe(1_800_000);
});

it('resolves schedule ownership and audience through renamed canonical actors without changing authority', () => {
  const config = configuration();
  renameRoles(config, { supervisor: 'observer', coordinator: 'planner' });
  config.context.entry = 'AGENTS.md';
  const before = structuredClone(config);
  const declarations = schedulePair('observer', ['planner'], 'changed');
  expect(resolveScheduleDeclarations(config, declarations)).toMatchObject({ wakeup: { owner: 'observer', audience: ['planner'] }, digest: { backend: 'i247' } });
  expect(config).toEqual(before);
});

it.each([
  ['owner', { owner: 'absent' }, 'scheduling.schedules.wakeup.owner'],
  ['audience', { audience: ['absent'] }, 'scheduling.schedules.wakeup.audience[0]'],
  ['context', { contents: { kind: 'context', reference: 'absent' } }, 'scheduling.schedules.wakeup.contents.reference'],
  ['payload', { backend: 'i247' }, 'scheduling.schedules.wakeup.contents'],
] as const)('reports owning schedule diagnostics for invalid %s', (_kind, change, path) => {
  const config = configuration();
  const wakeup = { owner: 'supervisor', audience: ['coordinator'], timing: { kind: 'interval', intervalSeconds: 60 },
    backend: 't3', contents: { kind: 'prompt', prompt: 'Read approved work.' }, ...change };
  let failure: unknown;
  try { resolveScheduleDeclarations(config, { wakeup }); } catch (error) { failure = error; }
  expect(failure).toBeInstanceOf(ConfigValidationError);
  expect((failure as ConfigValidationError).problems.some(problem => problem.path.startsWith(path))).toBe(true);
});


it('preserves the existing i247 owner destination without inventing a role or allowing a T3 notification recipient', () => {
  const config = configuration();
  const digest = { backend: 'i247', owner: 'coordinator', audience: ['owner'],
    timing: { kind: 'interval', intervalSeconds: 60 }, contents: { kind: 'sensors', sensors: ['capacity'], condition: 'changed' } };
  config.scheduling = schedulingSchema.parse({ command: ['t3'], threads: { owner: 'observed-owner-thread' }, schedules: { digest } });
  expect(ownerConfig.parseConfig(config).scheduling!.schedules.digest.audience).toEqual(['owner']);
  expect(Object.hasOwn(config.topology.actors, 'owner')).toBe(false);
  expect(() => resolveScheduleDeclarations(config, { wakeup: { ...digest, backend: 't3', contents: { kind: 'prompt', prompt: 'Observe.' } } })).toThrow('Unknown schedule audience role');
  delete config.notifications;
  delete config.scheduling.threads.owner;
  expect(() => resolveScheduleDeclarations(config, { digest })).toThrow('Unknown schedule audience role');
});

it('accepts periodic passes for configured role IDs and refuses unknown roles', () => {
  const config = configuration();
  config.roles['signal-reader'] = { ...config.roles.implementer };
  config.topology = { ...config.topology, actors: { ...config.topology.actors, 'signal-reader': { placement: 'standalone' } } };
  config.t3 = { environmentId: 'fixture', management: {
    ref: 'i247-management', params: { project: 'fixture' },
    periodicRoles: { 'signal-reader': { interval: '15m', prompt: 'Summarize the signals.' } },
  } };
  expect(ownerConfig.parseConfig(config).t3?.management?.periodicRoles).toEqual(config.t3.management!.periodicRoles);
  const settings = config.t3.management!.periodicRoles!['signal-reader'];
  settings.reportTo = 'absent';
  expect(() => ownerConfig.parseConfig(config)).toThrow('Unknown periodic report role');
  settings.reportTo = 'signal-reader';
  expect(() => ownerConfig.parseConfig(config)).toThrow('managed supervisor or coordinator thread');
  settings.reportTo = config.topology.entrypoint;
  expect(() => ownerConfig.parseConfig(config)).not.toThrow();
  config.t3.management!.periodicRoles = { absent: { interval: '24h' } };
  expect(() => ownerConfig.parseConfig(config)).toThrow('Unknown periodic management role');
});
