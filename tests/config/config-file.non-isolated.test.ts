import { join } from 'node:path';
import { throwExternalFailure } from '../fixtures/input/external-failure.js';
import { expect, it, onTestFinished } from 'vitest';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { loadConfig } from '../../src/config/config-file.js';
import { readTrackedConfig } from '../../src/config/tracked-config.js';

it.each([new Error('Unexpected read failure'), Object.assign(new Error('Disk failure'), { code: 'EIO' }), 'Unknown read failure'])('preserves unexpected config read failure %s', failure => {
  expect(() => readTrackedConfig('/config.yaml', () => throwExternalFailure(failure))).toThrow(failure);
});

it('names the missing config file and correction', () => {
  const directory = temporaryDirectory('missing-config-');
  onTestFinished(directory.remove);
  const missingPath = join(directory.path, 'missing.yaml');
  expect(() => loadConfig(missingPath)).toThrow(
    `Config file not found: ${missingPath}; set CONFIG to an existing configuration file`,
  );
});
