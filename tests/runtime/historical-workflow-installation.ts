import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from 'vitest';
import { stringify } from 'yaml';
import { configuration } from '../fixtures/fixture.js';

export function seedHistoricalWorkflowInstallation(t3Home: string) {
  const workflows = join(t3Home, 'workflows');
  const historical = ['i247-management.32.ts', 'management-role-pass-v29.ts', 'i247-management.34.ts', 'management-queue-v34.ts',
    'i247-management.35.ts', 'management-queue-v35.ts'];
  mkdirSync(workflows, { recursive: true });
  for (const file of historical) writeFileSync(join(workflows, file), file);

  return () => {
    for (const file of historical) expect(readFileSync(join(workflows, file), 'utf8')).toBe(file);
    const latest = readFileSync(join(workflows, 'v40/management.ts'), 'utf8');
    expect(latest).toContain('version: 39');
    expect(latest).toContain("from './management/role-pass.ts'");
    expect(latest).toContain("from './management/queue.ts'");
    expect(readFileSync(join(workflows, 'v40/management/role-pass.ts'))).toEqual(readFileSync('workflows/v40/management/role-pass.ts'));
    expect(readFileSync(join(workflows, 'v40/management/queue.ts'))).toEqual(readFileSync('workflows/v40/management/queue.ts'));
  };
}

export function selectWorkflowInstallation(config: string, directory: string) {
  const selected = configuration();
  selected.state.directory = join(directory, 'workflow-state');
  selected.t3 = { environmentId: 'fixture', management: { ref: 'i247-management', params: { project: 'fixture' } } };
  writeFileSync(config, stringify(selected));
  return { selected, sqlite: join(selected.state.directory, 'workflow.sqlite') };
}
