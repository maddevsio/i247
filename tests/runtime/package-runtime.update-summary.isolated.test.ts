import { expect, it, vi } from 'vitest';
import { rmSync } from 'node:fs';
import { cliInput } from '../../src/cli/input.js';
import { runCliPackageRuntime } from '../../src/cli/package-runtime.js';
import * as packages from '../../src/runtime/package-runtime.js';
import { stateInstallation } from '../fixtures/configuration/state-installation.js';
import { asymmetric } from '../fixtures/assertions/asymmetric.js';

vi.mock('../../src/runtime/package-runtime.js', { spy: true });

it('keeps activation success visible when the selected config becomes unavailable after the switch', () => {
  const { temp, file } = stateInstallation();
  const sha = 'a'.repeat(40), digest = 'b'.repeat(64);
  vi.mocked(packages.updatePackage).mockImplementationOnce((_root, _config, _pin, log) => {
    log('Package activated');
    rmSync(file);
    return { restartRequired: true, sha, version: '0.1.0' };
  });
  const audit = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  let output = '';
  try {
    runCliPackageRuntime(cliInput(['update', '--runtime', temp.path, '--config', file, '--format', 'json',
      '--artifact', 'controlled.tgz', '--sha', sha, '--digest', digest], text => { output += text; }, true));
    expect(JSON.parse(output)).toMatchObject({
      status: 'verified', sha,
      schedules: { before: { state: 'observed' }, after: { state: 'unavailable' },
        findings: [{ component: 'Schedules', state: 'unavailable' }] },
    });
    expect(audit.mock.calls.flat()).toEqual(asymmetric.arrayContaining([
      asymmetric.stringContaining('Package activated'), asymmetric.stringContaining('Post-update findings'),
    ]));
  } finally { audit.mockRestore(); }
});
