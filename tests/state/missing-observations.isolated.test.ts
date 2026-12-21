import { lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { observeMissingState } from '../../src/state/missing-observations.js';
import { stateInstallation } from '../fixtures/configuration/state-installation.js';

vi.mock('node:fs', { spy: true });

it('skips all recovery probes when the selected directory is rejected as the project root', () => {
  const { config } = stateInstallation();
  const root = config.root;
  config.state.directory = root;
  const siblings = [root + '.snapshot', root + '.recovery-original'];
  for (const sibling of siblings) {
    mkdirSync(sibling, { mode: 0o700 });
    writeFileSync(join(sibling, 'state.json'), '{"unowned":true}');
  }
  vi.clearAllMocks();
  const observed = observeMissingState(config, []);
  expect(observed.directory).toMatchObject({ path: root, status: 'could not verify' });
  expect(observed.paths.map(({ path, status }) => ({ path, status })))
    .toEqual([join(root, 'state.json'), ...siblings].map(path => ({ path, status: 'not checked' })));
  for (const probe of [vi.mocked(lstatSync), vi.mocked(readFileSync), vi.mocked(readdirSync)]) {
    expect(probe.mock.calls.some(([path]) => siblings.some(sibling => String(path).startsWith(sibling)))).toBe(false);
  }
});
