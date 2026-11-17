import { expect, it } from 'vitest';
import { parseConfig } from '../../src/config/config.js';
import { migrateLegacyConfig } from '../../src/config/legacy-config.js';
import { assertProject } from '../../src/config/project-identity.js';
import { configuration } from '../fixtures/config-fixture.js';

function legacy() {
  const config = configuration();
  const { version, roles, profiles, topology, policy, id, state, ...project } = config;
  return { version, roles, profiles, topology, policy, projects: { [id]: { ...project, policy } }, state };
}

it('imports exactly one legacy project, merges effective policy and removes the selector dictionary', () => {
  const source = legacy();
  source.projects.example.policy = { ...source.projects.example.policy, ciWaitInitialMs: 7 };
  const config = parseConfig(source);
  expect(config.id).toBe('example');
  expect(config.policy.ciWaitInitialMs).toBe(7);
  expect(config.ci).toEqual(source.projects.example.ci);
  expect(config).not.toHaveProperty('projects');
  expect(() => assertProject(config, 'other')).toThrow('mismatch');
  expect(() => assertProject(config, 'example')).not.toThrow();
});

it('refuses ambiguous or malformed legacy entries and top-level collisions with recovery actions', () => {
  const source = legacy();
  expect(() => migrateLegacyConfig({ ...source, projects: { ...source.projects, other: source.projects.example } })).toThrow('split/select');
  for (const projects of [null, [], {}, { only: null }, { only: [] }]) expect(() => migrateLegacyConfig({ ...source, projects })).toThrow();
  expect(() => migrateLegacyConfig({ ...source, root: '/another' })).toThrow('collision');
  expect(migrateLegacyConfig(undefined)).toBeUndefined();
  expect(migrateLegacyConfig(configuration())).toHaveProperty('id', 'example');
});

it('refuses duplicate identity and malformed legacy policy instead of silently replacing configured behavior', () => {
  const source = legacy();
  expect(() => migrateLegacyConfig({ ...source, id: 'other' })).toThrow('identity collision');
  expect(migrateLegacyConfig({ ...source, id: 'example' })).toHaveProperty('id', 'example');
  expect(() => migrateLegacyConfig({ ...source, projects: { example: { ...source.projects.example, id: 'different' } } })).toThrow('identity collision');
  for (const policy of [null, false, 0, [], 'invalid']) {
    expect(() => migrateLegacyConfig({ ...source, policy })).toThrow('legacy policy');
    expect(() => migrateLegacyConfig({ ...source, projects: { example: { ...source.projects.example, policy } } })).toThrow('legacy policy');
  }
});
