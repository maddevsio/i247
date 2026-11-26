import { readFileSync, writeFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import * as os from 'node:os';
import { join } from 'node:path';
import { installWorkflows } from '../../src/runtime/install-workflows.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';

vi.mock('node:os', { spy: true });

it('installs the shipped T3 scenario and refuses to overwrite a different version', () => {
  const directory = temporaryDirectory('install-workflow-');
  try {
    const path = installWorkflows(process.cwd(), directory.path);
    expect(readFileSync(path)).toEqual(readFileSync('workflows/management.ts'));
    const prior = join(directory.path, 'workflows', 'i247-management.9.ts');
    writeFileSync(prior, 'retained scenario');
    const previousCycle = join(directory.path, 'workflows', 'i247-management.17.ts');
    writeFileSync(previousCycle, 'retained continuous scenario');
    const previousObserver = join(directory.path, 'workflows', 'i247-observe-host.3.ts');
    writeFileSync(previousObserver, 'retained observer scenario');
    const priorRetry = join(directory.path, 'workflows', 'i247-retry-acceptance.1.ts');
    writeFileSync(priorRetry, 'retained acceptance scenario');
    expect(installWorkflows(process.cwd(), directory.path)).toBe(path);
    expect(readFileSync(prior, 'utf8')).toBe('retained scenario');
    expect(readFileSync(previousCycle, 'utf8')).toBe('retained continuous scenario');
    expect(readFileSync(previousObserver, 'utf8')).toBe('retained observer scenario');
    for (const piece of ['v9/shared.ts', 'v12/task.ts', 'v17/notification.ts']) {
      expect(readFileSync(join(directory.path, 'workflows', piece))).toEqual(readFileSync(join('workflows', piece)));
    }
    expect(readFileSync(join(directory.path, 'workflows', 'v18', 'roles.ts'))).toEqual(readFileSync('workflows/v18/roles.ts'));
    expect(readFileSync(join(directory.path, 'workflows', 'i247-observe-host.4.ts'))).toEqual(readFileSync('workflows/observe-host.ts'));
    expect(readFileSync(priorRetry, 'utf8')).toBe('retained acceptance scenario');
    expect(readFileSync(join(directory.path, 'workflows', 'i247-retry-acceptance.4.ts'))).toEqual(readFileSync('workflows/retry-acceptance.ts'));
    writeFileSync(path, 'existing version');
    expect(() => installWorkflows(process.cwd(), directory.path)).toThrow('Publish changes as a new workflow version');
    expect(readFileSync(path, 'utf8')).toBe('existing version');
  } finally { directory.remove(); }
});

it('selects the T3 data directory from the environment or the current home', () => {
  const directory = temporaryDirectory('workflow-home-');
  const home = vi.mocked(os.homedir).mockReturnValue(directory.path);
  try {
    vi.stubEnv('T3CODE_HOME', directory.path);
    expect(installWorkflows(process.cwd())).toBe(join(directory.path, 'workflows', 'i247-management.18.ts'));
    vi.stubEnv('T3CODE_HOME', undefined);
    expect(installWorkflows(process.cwd())).toBe(join(directory.path, '.t3', 'workflows', 'i247-management.18.ts'));
  } finally { vi.unstubAllEnvs(); home.mockRestore(); directory.remove(); }
});
