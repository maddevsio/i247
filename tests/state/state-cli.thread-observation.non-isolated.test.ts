import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { stateInstallation } from '../fixtures/configuration/state-installation.js';
import { runCli } from '../../src/cli/cli.js';

it('classifies the owning observation area through real state status without creating or changing observations', async () => {
  const setup = stateInstallation(); setup.store.initialize();
  const directory = join(setup.store.directory, 'thread-observation'); mkdirSync(directory, { mode: 0o700 });
  writeFileSync(join(directory, 'latest.json'), JSON.stringify({ version: 1, project: setup.config.id,
    installation: setup.store.read()!.installation.id, expiresAt: 0, subjects: {} }), { mode: 0o600 });
  let output = '';
  await runCli(['state', 'status', '--config', setup.file, '--format', 'json'], text => { output += text; });
  expect(JSON.parse(output)).toHaveProperty('files', expect.arrayContaining([expect.objectContaining({
    path: 'thread-observation/latest.json', area: 'thread-observation', kind: 'thread-observation', eligible: true })]));
});
