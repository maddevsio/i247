import { expect, it } from 'vitest';
import type { FactoryConfig } from '../../src/config/config.js';
import * as ownerConfig from '../../src/config/config.js';
import { configuration } from '../fixtures/config-fixture.js';


it.each([
  ['profile', (config: FactoryConfig) => { config.roles.implementer.profile = 'absent'; }],
  ['coordinator role', (config: FactoryConfig) => { config.topology.coordinator = 'absent'; }],
  ['observer role', (config: FactoryConfig) => { config.topology.observers = ['absent']; }],
] as const)('rejects a dangling %s reference', (label, mutate) => {
  const config = configuration();
  mutate(config);
  expect(() => ownerConfig.parseConfig(config)).toThrow(`Unknown ${label}`);
});


it('does not resolve inherited object properties as references', () => {
  const config = configuration();
  config.roles.implementer.profile = 'constructor';
  expect(() => ownerConfig.parseConfig(config)).toThrow('Unknown profile');
});


it.each([
  ['Permissions', (config: FactoryConfig) => { config.roles.observer.permissions.push('capacity.snapshot'); }],
  ['Observers', (config: FactoryConfig) => { config.topology.observers.push('observer'); }],
] as const)('rejects duplicate %s', (message, mutate) => {
  const config = configuration();
  mutate(config);
  expect(() => ownerConfig.parseConfig(config)).toThrow(message);
});


it.each(['github.decision', 'verification.run', 'work.submit', 'review.record', 'acceptance.record'] as const)('rejects specialist capability %s for a renamed coordinator', (capability) => {
  const config = configuration();
  config.roles.dispatcher = config.roles.coordinator;
  delete config.roles.coordinator;
  config.topology.coordinator = 'dispatcher';
  config.roles.dispatcher.permissions.push(capability);
  expect(() => ownerConfig.parseConfig(config)).toThrow('Coordinator cannot');
});


it.each(['check;touch', '--eval', '../outside', 'check other'])('rejects non-identifier verification target %s', target => {
  const config = configuration();
  config.projects.example.verification!.quality.target = target;
  expect(() => ownerConfig.parseConfig(config)).toThrow();
});


it.each([0, 1200001])('rejects unbounded verification timeout %s', timeoutMs => {
  const config = configuration();
  config.projects.example.verification!.quality.timeoutMs = timeoutMs;
  expect(() => ownerConfig.parseConfig(config)).toThrow();
});


it.each(['github.update', 'verification.run'] as const)('rejects unsupported observer capability %s', (capability) => {
  const config = configuration();
  config.roles.observer.permissions.push(capability);
  expect(() => ownerConfig.parseConfig(config)).toThrow('Observer supports capacity only');
});
