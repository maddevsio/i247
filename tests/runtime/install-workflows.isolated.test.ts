import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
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
    expect(readFileSync(path, 'utf8')).toBe("export { default } from './v44/management.ts';\n");
    expect(readFileSync(join(directory.path, 'workflows', 'v44/management.ts'))).toEqual(readFileSync('workflows/v44/management.ts'));
    const priorScenarios = ['i247-management.38.ts', 'management-queue-v38.ts', 'i247-management.9.ts', 'i247-management.17.ts', 'i247-management.18.ts', 'i247-management.19.ts', 'i247-management.20.ts', 'i247-management.21.ts', 'i247-management.22.ts', 'i247-management.23.ts', 'i247-management.24.ts', 'i247-management.25.ts', 'i247-management.26.ts', 'i247-management.27.ts', 'i247-management.28.ts', 'i247-management.29.ts', 'i247-management.30.ts', 'i247-management.31.ts', 'i247-management.32.ts', 'i247-management.33.ts', 'i247-management.34.ts', 'management-queue-v34.ts', 'management-queue-v32.ts', 'task-implementation-v6/task.ts', 'management-role-pass-v29.ts', 'management-queue-v31.ts', 'management-queue-v30.ts', 'task-implementation-v5/task.ts', 'management-queue-v29.ts', 'task-implementation-v2/task.ts', 'task-implementation-v3/task.ts', 'management-queue.ts', 'i247-task-implementation.1.ts', 'v19/roles.ts', 'v20/roles.ts', 'coordinator-flow-v25.ts', 'i247-observe-host.6.ts', 'i247-observe-host.4.ts', 'i247-observe-host.5.ts', 'i247-retry-acceptance.1.ts'];
    for (const file of priorScenarios) {
      const installed = join(directory.path, 'workflows', file);
      mkdirSync(dirname(installed), { recursive: true });
      writeFileSync(installed, file);
    }
    expect(installWorkflows(process.cwd(), directory.path)).toBe(path);
    for (const file of priorScenarios) expect(readFileSync(join(directory.path, 'workflows', file), 'utf8')).toBe(file);
    for (const piece of ['v44/management/queue.ts', 'v44/management/role-pass.ts', 'v44/management/delivery.ts', 'v44/management/observation.ts', 'v44/management/coordinator-flow.ts', 'v44/shared.ts', 'v44/notification.ts', 'v44/task-implementation/task.ts', 'v44/task-implementation/checkpoint.ts']) {
      expect(readFileSync(join(directory.path, 'workflows', piece))).toEqual(readFileSync(join('workflows', piece)));
    }
    expect(readFileSync(join(directory.path, 'workflows', 'v44/observe-host.ts'))).toEqual(readFileSync('workflows/v44/observe-host.ts'));
    expect(readFileSync(join(directory.path, 'workflows', 'v44/retry-acceptance.ts'))).toEqual(readFileSync('workflows/v44/retry-acceptance.ts'));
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
    expect(installWorkflows(process.cwd())).toBe(join(directory.path, 'workflows', 'i247-management.44.ts'));
    vi.stubEnv('T3CODE_HOME', undefined);
    expect(installWorkflows(process.cwd())).toBe(join(directory.path, '.t3', 'workflows', 'i247-management.44.ts'));
  } finally { vi.unstubAllEnvs(); home.mockRestore(); directory.remove(); }
});

it('records newly mounted files and entries without claiming other files in the same version', () => {
  const directory = temporaryDirectory('workflow-marker-');
  try {
    const workflows = join(directory.path, 'workflows');
    const marker = join(workflows, 'v44/.i247-install.json');
    mkdirSync(join(workflows, 'v44'), { recursive: true });
    writeFileSync(join(workflows, 'v44/foreign.ts'), 'foreign definition');
    writeFileSync(join(workflows, 'i247-management.42.ts'), 'unmarked rollback');
    const entry = installWorkflows(process.cwd(), directory.path);
    const saved = readFileSync(marker, 'utf8');
    const { files } = JSON.parse(saved) as { files: Record<string, string> };
    for (const file of ['i247-management.44.ts', 'i247-observe-host.44.ts', 'i247-retry-acceptance.44.ts', 'v44/management.ts']) {
      expect(files[file]).toBe(createHash('sha256').update(readFileSync(join(workflows, file))).digest('hex'));
    }
    expect(files).not.toHaveProperty('v44/foreign.ts');
    expect(installWorkflows(process.cwd(), directory.path)).toBe(entry);
    expect(readFileSync(marker, 'utf8')).toBe(saved);
    expect(readFileSync(join(workflows, 'v44/foreign.ts'), 'utf8')).toBe('foreign definition');
    expect(readFileSync(join(workflows, 'i247-management.42.ts'), 'utf8')).toBe('unmarked rollback');
    unlinkSync(marker);
    expect(installWorkflows(process.cwd(), directory.path)).toBe(entry);
    expect(existsSync(marker)).toBe(false);
  } finally { directory.remove(); }
});
