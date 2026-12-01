import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import * as os from 'node:os';
import { dirname, join } from 'node:path';
import { installWorkflows } from '../../src/runtime/install-workflows.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';

vi.mock('node:os', { spy: true });

it('installs the shipped T3 scenario and refuses to overwrite a different version', () => {
  const directory = temporaryDirectory('install-workflow-');
  try {
    const path = installWorkflows(process.cwd(), directory.path);
    expect(readFileSync(path)).toEqual(readFileSync('workflows/management.ts'));
    const priorScenarios = ['i247-management.9.ts', 'i247-management.17.ts', 'i247-management.18.ts', 'i247-management.19.ts', 'i247-management.20.ts', 'i247-management.21.ts', 'i247-management.22.ts', 'i247-management.23.ts', 'i247-management.24.ts', 'i247-management.25.ts', 'i247-management.26.ts', 'i247-management.27.ts', 'i247-management.28.ts', 'i247-management.29.ts', 'i247-management.30.ts', 'i247-management.31.ts', 'i247-management.32.ts', 'i247-management.33.ts', 'management-queue-v32.ts', 'task-implementation-v6/task.ts', 'management-role-pass-v29.ts', 'management-queue-v31.ts', 'management-queue-v30.ts', 'task-implementation-v5/task.ts', 'management-queue-v29.ts', 'task-implementation-v2/task.ts', 'task-implementation-v3/task.ts', 'management-queue.ts', 'i247-task-implementation.1.ts', 'v19/roles.ts', 'v20/roles.ts', 'coordinator-flow-v25.ts', 'i247-observe-host.6.ts', 'i247-observe-host.4.ts', 'i247-observe-host.5.ts', 'i247-retry-acceptance.1.ts'];
    for (const file of priorScenarios) {
      const installed = join(directory.path, 'workflows', file);
      mkdirSync(dirname(installed), { recursive: true });
      writeFileSync(installed, file);
    }
    expect(installWorkflows(process.cwd(), directory.path)).toBe(path);
    for (const file of priorScenarios) expect(readFileSync(join(directory.path, 'workflows', file), 'utf8')).toBe(file);
    for (const piece of ['v9/shared.ts', 'v12/task.ts', 'task-implementation-v7/task.ts', 'v17/notification.ts', 'management-observation.ts', 'coordinator-flow.ts', 'management-role-pass-v30.ts', 'management-delivery-v29.ts', 'management-queue-v34.ts']) {
      expect(readFileSync(join(directory.path, 'workflows', piece))).toEqual(readFileSync(join('workflows', piece)));
    }
    expect(readFileSync(join(directory.path, 'workflows', 'i247-observe-host.7.ts'))).toEqual(readFileSync('workflows/observe-host.ts'));
    expect(readFileSync(join(directory.path, 'workflows', 'i247-retry-acceptance.5.ts'))).toEqual(readFileSync('workflows/retry-acceptance.ts'));
    expect(readFileSync(join(directory.path, 'workflows', 'i247-recover-implementation.1.ts'))).toEqual(readFileSync('workflows/recover-implementation.ts'));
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
    expect(installWorkflows(process.cwd())).toBe(join(directory.path, 'workflows', 'i247-management.34.ts'));
    vi.stubEnv('T3CODE_HOME', undefined);
    expect(installWorkflows(process.cwd())).toBe(join(directory.path, '.t3', 'workflows', 'i247-management.34.ts'));
  } finally { vi.unstubAllEnvs(); home.mockRestore(); directory.remove(); }
});
