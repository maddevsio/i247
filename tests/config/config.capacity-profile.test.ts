import { expect, it } from 'vitest';
import * as configApi from '../../src/config/config.js';
import { configuration } from '../fixtures/fixture.js';

it('validates declared candidates without projecting or selecting a runtime', () => {
  const config = configuration();
  const candidate = { profile: 'default', provider: 'codex' as const, model: 'gpt-6.1-sol' };
  config.roles.implementer.candidates = [candidate];
  expect(configApi.parseConfig(config).roles.implementer.candidates).toEqual([candidate]);
  for (const change of [{ profile: 'missing' }, { provider: 'claude' }, { model: 'other' }]) {
    expect(() => configApi.parseConfig({ ...config, roles: { ...config.roles, implementer: { ...config.roles.implementer, candidates: [{ ...candidate, ...change }] } } })).toThrow();
  }
});
