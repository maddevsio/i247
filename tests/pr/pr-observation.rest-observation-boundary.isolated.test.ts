import { throwExternalFailure } from '../fixtures/input/external-failure.js';
import { execFileSync } from 'node:child_process';
import { expect, it, vi } from 'vitest';
import { github } from '../../src/pr/pr-observation.js';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn(), spawnSync: vi.fn() }));
it('refuses oversized REST observations and preserves other failures at the owning boundary', () => {
  const error = Object.assign(new Error('private oversized response'), { code: 'ENOBUFS' });
  vi.mocked(execFileSync).mockImplementation(() => { throw error; });
  expect(() => github('repos/example/fixture/issues')).toThrow('16 MiB request limit; observation incomplete');
  for (const failure of [new Error('ordinary'), Object.assign(new Error('other'), { code: 'EOTHER' }), 'failed']) {
    vi.mocked(execFileSync).mockImplementation(() => throwExternalFailure(failure));
    expect(() => github('repos/example/fixture/issues')).toThrow(failure as Error);
  }
});
