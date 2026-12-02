import { writeFileSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import { cliInput } from '../../src/cli/input.js';
import * as observation from '../../src/pr/observation.js';
import { startManagement } from '../../src/runtime/start-management.js';
import { declarativeStartupYaml, withStartupFixture } from '../fixtures/onboarding/startup.js';

const t3 = { environmentId: 'fixture', management: { ref: 'i247-management', params: { project: 'fixture' } } };
afterEach(() => vi.restoreAllMocks());

const notFound = Object.assign(new Error('label not found'), { stderr: 'gh: Not Found (HTTP 404)' });
const unavailable = /in-progress.name: Could not verify.*Restore GitHub read access/;

it.each([
  ['missing', notFound, [], /in-progress.name: Label.*missing.*i247 config labels/, 2],
  ['indeterminate after a 404', notFound, notFound, unavailable, 2],
  ['unavailable', new Error('network unavailable'), null, unavailable, 1],
  ['mismatched', { name: 'different-label' }, null, unavailable, 1],
] as const)('refuses start when the active-task label is %s', async (_kind, first, second, diagnostic, calls) => {
  await withStartupFixture(async ({ config, path }) => {
    const yaml = declarativeStartupYaml(config);
    yaml.set('t3', t3);
    writeFileSync(path, String(yaml));
    const read = vi.spyOn(observation, 'github').mockImplementation(endpoint => {
      const reply = endpoint.endsWith('?per_page=1') ? second : first;
      if (reply instanceof Error) throw reply;
      return reply;
    });
    await expect(startManagement(cliInput(['start', '--config', path], vi.fn()))).rejects.toThrow(diagnostic);
    expect(read).toHaveBeenCalledTimes(calls);
  });
});
