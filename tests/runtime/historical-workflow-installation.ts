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
    const latest = readFileSync(join(workflows, 'i247-management.37.ts'), 'utf8');
    expect(latest).toContain('version: 37');
    expect(latest).toContain("from './management-role-pass-v30.ts'");
    expect(latest).toContain("from './management-queue-v37.ts'");
    expect(readFileSync(join(workflows, 'management-role-pass-v30.ts'))).toEqual(readFileSync('workflows/management-role-pass-v30.ts'));
    expect(readFileSync(join(workflows, 'management-queue-v37.ts'))).toEqual(readFileSync('workflows/management-queue-v37.ts'));
  };
}

export function selectWorkflowInstallation(config: string, directory: string) {
  const selected = configuration();
  selected.state.directory = join(directory, 'workflow-state');
  selected.t3 = { environmentId: 'fixture', management: { ref: 'i247-management', params: { project: 'fixture' } } };
  writeFileSync(config, stringify(selected));
  return { selected, sqlite: join(selected.state.directory, 'workflow.sqlite') };
}
