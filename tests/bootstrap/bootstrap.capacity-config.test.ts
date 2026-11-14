import { config, directory, execute } from '../fixtures/capacity-command-fixture.js';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import * as bootstrapApi from '../../src/bootstrap/bootstrap.js';
import * as configApi from '../../src/config/config.js';

it('validates configured argv and relative source paths before command execution', () => {
  const configured = configApi.parseConfig({ ...config, capacitySource: { command: ['make', '-s', 'agent-capacity'], cwd: 'fleet', cacheFile: 'cache.json' } }, directory);
  expect(JSON.parse(bootstrapApi.startupContext(configured, 'coordinator', 'example')).capacity).toEqual({ source: 'command', quota: 'unknown', command: "i247 capacity --project 'example' --config 'config/i247.yaml' --role coordinator --session <actual-T3-thread-id>", routing: 'i247 capacity shows current advisory provider observations' });
  expect(execute.mock.calls.every(([command]) => command === 'git')).toBe(true);
  expect(configured.capacitySource).toMatchObject({ cwd: join(directory, 'fleet'), cacheFile: join(directory, 'cache.json') });
  for (const bad of [{ command: [] }, { cwd: ' ' }, { cacheFile: '' }, { unknown: true }]) {
    expect(() => configApi.parseConfig({ ...config, capacitySource: { ...config.capacitySource, ...bad } })).toThrow();
  }
});
