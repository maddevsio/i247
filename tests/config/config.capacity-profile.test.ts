import { expect, it } from 'vitest';
import * as configApi from '../../src/config/config.js';
import { configuration } from '../fixtures/fixture.js';

it('retains ordered profile references and exact launch settings without changing the primary profile', () => {
  const config = configuration();
  const primary = config.roles.implementer.profile;
  const flash = { provider: 'opencode', model: 'opencode-go/deepseek-v4.1-flash' };
  const sol = { provider: 'codex', model: 'gpt-6.1-sol', effort: 'high', options: { serviceTier: 'priority' } };
  Object.assign(config.profiles, { flash, sol });
  const candidates = ['flash', 'sol'];
  config.roles.implementer.candidates = candidates;
  const parsed = configApi.parseConfig(config);
  expect(parsed.roles.implementer.candidates).toEqual(candidates);
  expect(candidates.map(id => parsed.profiles[id])).toEqual([flash, sol]);
  expect(Object.hasOwn(parsed.profiles.flash, 'effort')).toBe(false);
  expect(Object.hasOwn(parsed.profiles.flash, 'options')).toBe(false);
  expect(parsed.roles.implementer.profile).toBe(primary);
  expect(parsed.profiles[primary]).toEqual(config.profiles[primary]);
  expect(() => configApi.parseConfig({ ...config, roles: { ...config.roles, implementer: { ...config.roles.implementer, candidates: [flash] } } })).toThrow();
});
