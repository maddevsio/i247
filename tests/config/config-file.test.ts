import { throwExternalFailure } from '../fixtures/input/external-failure.js';
import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { loadConfig } from '../../src/config/config-file.js';

vi.mock('node:fs', () => ({ readFileSync: vi.fn() }));

it.each([new Error('Unexpected read failure'), Object.assign(new Error('Disk failure'), { code: 'EIO' }), 'Unknown read failure'])('preserves unexpected config read failure %s', failure => {
  vi.mocked(readFileSync).mockImplementationOnce(() => throwExternalFailure(failure));
  expect(() => loadConfig('/config.yaml')).toThrow(failure);
});

it('names the missing config file and correction', () => {
  vi.mocked(readFileSync).mockImplementationOnce(() => { throw Object.assign(new Error('Missing file'), { code: 'ENOENT' }); });
  expect(() => loadConfig('/missing.yaml')).toThrow('Config file not found: /missing.yaml; set CONFIG to an existing configuration file');
});
