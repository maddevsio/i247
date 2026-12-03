import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from 'vitest';
import { stringify } from 'yaml';
import { configuration } from '../fixtures/fixture.js';

export function seedHistoricalWorkflowInstallation(t3Home: string) {
  const workflows = join(t3Home, 'workflows');
  const historical = ['i247-management.49.ts', 'v49/shared.ts', 'i247-management.48.ts', 'v48/shared.ts', 'i247-management.47.ts', 'v47/shared.ts', 'i247-management.46.ts', 'v46/shared.ts', 'i247-management.45.ts', 'v45/shared.ts', 'i247-management.44.ts', 'v44/shared.ts', 'i247-management.43.ts', 'v43/shared.ts', 'i247-management.42.ts', 'v42/management/queue.ts', 'i247-management.41.ts', 'v41/management/queue.ts', 'i247-management.40.ts', 'i247-observe-host.40.ts', 'i247-retry-acceptance.40.ts', 'v40/management/queue.ts', 'i247-management.32.ts', 'management-role-pass-v29.ts', 'i247-management.34.ts', 'management-queue-v34.ts',
    'i247-management.35.ts', 'management-queue-v35.ts'];
  for (const revision of ['v40', 'v41', 'v42', 'v43', 'v44', 'v45', 'v46', 'v47', 'v48', 'v49']) mkdirSync(join(workflows, revision, 'management'), { recursive: true });
  for (const file of historical) writeFileSync(join(workflows, file), file);

  return () => {
    for (const file of historical) expect(readFileSync(join(workflows, file), 'utf8')).toBe(file);
    const latest = readFileSync(join(workflows, 'v51/management.ts'), 'utf8');
    expect(latest).toContain('version: 51');
    expect(latest).toContain("from './management/role-pass.ts'");
    expect(latest).toContain("from './management/queue.ts'");
    expect(readFileSync(join(workflows, 'v51/management/role-pass.ts'))).toEqual(readFileSync('workflows/v51/management/role-pass.ts'));
    expect(readFileSync(join(workflows, 'v51/management/queue.ts'))).toEqual(readFileSync('workflows/v51/management/queue.ts'));
  };
}

export function selectWorkflowInstallation(config: string, directory: string) {
  const selected = configuration();
  selected.state.directory = join(directory, 'workflow-state');
  selected.t3 = { environmentId: 'fixture', management: { ref: 'i247-management', params: { project: 'fixture' } } };
  writeFileSync(config, stringify(selected));
  return { selected, sqlite: join(selected.state.directory, 'workflow.sqlite') };
}
