import { renameRoles } from '../fixtures/role-capability-fixture.js';
import { expect, it } from 'vitest';
import type { FactoryConfig } from '../../src/config/config.js';
import * as ownerConfig from '../../src/config/config.js';
import { configuration } from '../fixtures/config-fixture.js';


it.each([
  ['profile', (config: FactoryConfig) => { config.roles.implementer.profile = 'absent'; }, 'Unknown profile'],
  ['configured role', (config: FactoryConfig) => { config.topology.actors = { ...config.topology.actors, absent: { placement: 'standalone' } }; }, 'Unknown configured role absent'],
] as const)('rejects a dangling %s reference', (_label, mutate, problem) => {
  const config = configuration();
  mutate(config);
  expect(() => ownerConfig.parseConfig(config)).toThrow(problem);
});


it('does not resolve inherited object properties as references', () => {
  const config = configuration();
  config.roles.implementer.profile = 'constructor';
  expect(() => ownerConfig.parseConfig(config)).toThrow('Unknown profile');
});


it('rejects duplicate permissions', () => {
  const config = configuration();
  config.roles.coordinator.permissions.push('capacity.snapshot');
  expect(() => ownerConfig.parseConfig(config)).toThrow('Permissions');
});


it.each(['github.decision', 'verification.run', 'work.submit', 'review.record', 'acceptance.record'] as const)('rejects specialist capability %s for a renamed coordinator', (capability) => {
  const config = configuration();
  renameRoles(config, { coordinator: 'dispatcher' });
  config.roles.dispatcher.permissions.push(capability);
  expect(() => ownerConfig.parseConfig(config)).toThrow('Coordinator cannot');
});


it.each(['check;touch', '--eval', '../outside', 'check other'])('rejects non-identifier verification target %s', target => {
  const config = configuration();
  config.verification!.quality.target = target;
  expect(() => ownerConfig.parseConfig(config)).toThrow();
});


it.each([0, 1200001])('rejects unbounded verification timeout %s', timeoutMs => {
  const config = configuration();
  config.verification!.quality.timeoutMs = timeoutMs;
  expect(() => ownerConfig.parseConfig(config)).toThrow();
});
