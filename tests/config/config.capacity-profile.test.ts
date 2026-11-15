import { expect, it } from 'vitest';
import * as configApi from '../../src/config/config.js';
import { configuration } from '../fixtures/fixture.js';

it('accepts exact provider pool model IDs with optional effort without named profiles', () => {
  const config = configuration();
  const candidates = [{ provider: 'opencode' as const, model: 'opencode-go/deepseek-v4.1-flash' }, { provider: 'codex' as const, model: 'gpt-6.1-sol', effort: 'high' }];
  config.roles.implementer.candidates = candidates;
  expect(configApi.parseConfig(config).roles.implementer.candidates).toEqual(candidates);
  for (const change of [{ profile: 'default' }, { provider: 'invalid' }, { model: '' }, { effort: '' }]) {
    expect(() => configApi.parseConfig({ ...config, roles: { ...config.roles, implementer: { ...config.roles.implementer, candidates: [{ ...candidates[0], ...change }] } } })).toThrow();
  }
});
