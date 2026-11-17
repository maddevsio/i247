import * as fs from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { stateInstallation } from '../../fixtures/configuration/state-installation.js';
import { acceptConfiguration, adoptionReport } from '../../../src/config/state/config-adoption.js';

vi.mock('node:fs', async original => {
  const actual = await original<typeof fs>();
  return { ...actual, mkdirSync: vi.fn(actual.mkdirSync) };
});

it('reports missing consumer facts honestly when a core disappears at the acceptance boundary', () => {
  const s = stateInstallation();
  expect(adoptionReport(s.config).stateStatus).toBe('missing');
  s.store.initialize();
  const original = vi.mocked(fs.mkdirSync).getMockImplementation()!;
  vi.mocked(fs.mkdirSync).mockImplementationOnce((...args) => {
    const result = original(...args); fs.rmSync(join(s.store.directory, 'state.json')); return result;
  });
  acceptConfiguration(s.config, 'cli');
  expect(adoptionReport(s.config)).toMatchObject({ stateStatus: 'missing', consumers: expect.arrayContaining([expect.objectContaining({ consumer: 'cli', accepted: null, status: 'unknown' })]) });
});
